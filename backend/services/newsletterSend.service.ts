// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 5/7] Xem: docs/REBUILD_INDEX.md
// Xử lý gửi chiến dịch email bản tin theo định kỳ (spec 2026-11-10, ADR-025), chạy mỗi phút bởi
// workers/sendNewsletters.ts. Mỗi lượt tick thực hiện tuần tự: giải phóng lượt gửi bị kẹt, nhận
// chiến dịch đến lịch, gửi một lô trong hạn mức ngày, đóng chiến dịch đã xong và dọn bản ghi cũ.
//
// Mọi bước nhận việc đều dùng conditional UPDATE nguyên tử: chiến dịch chuyển SCHEDULED -> SENDING,
// từng lượt gửi chuyển PENDING -> SENDING (chỉ khi chiến dịch vẫn SENDING và người nhận còn
// CONFIRMED). Nhờ đó nhiều worker chạy song song không gửi trùng email, chiến dịch bị huỷ hoặc
// người dùng huỷ đăng ký sẽ dừng ngay ở lượt nhận tiếp theo. Cột `attempts` đánh số từng lần nhận
// để worker xử lý quá chậm không ghi đè lượt đã được nhả. Nếu crash giữa lúc gửi xong và lúc đánh
// dấu SENT, email có thể bị gửi lặp sau thời gian timeout (at-least-once) — chấp nhận để tránh mất.

import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { newsletterMail, siteUrl } from '../config/env';
import {
  DELIVERY_KEPT_DAYS,
  DELIVERY_MAX_ATTEMPTS,
  DELIVERY_STUCK_MINUTES,
} from '../constants/newsletter';
import { PRODUCT_STATUS } from '../constants/product';
import { isShuttingDown } from '../utils/lifecycle';
import { logger } from '../utils/logger';
import { sendNewsletterMessage } from './email.service';
import {
  renderCampaignEmail,
  type CampaignCard,
  type ShopContact,
} from './newsletterEmail.service';
import prisma from './prisma';

const MINUTE = 60_000;
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');

// Truyền mốc thời gian vào raw SQL dưới dạng chuỗi ISO đọc theo UTC để timezone của phiên DB
// không bao giờ làm lệch (các cột timestamp không kèm timezone và lưu UTC như Prisma mặc định).
const utc = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

export type SendLimits = {
  dailyLimit: number;
  batchSize: number;
};

export type TickResult = {
  claimed: number;
  sent: number;
  failed: number;
  finished: number;
};

export type FeaturedRef = {
  type: 'post' | 'product';
  id: string;
};

type Context = {
  subject: string;
  preheader: string | null;
  content: string;
  isAdvertising: boolean;
  cards: CampaignCard[];
};

// Trích xuất danh sách tham chiếu bài viết / sản phẩm nổi bật hợp lệ từ JSON của chiến dịch.
export function featuredRefs(value: Prisma.JsonValue): FeaturedRef[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((v) =>
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    (v.type === 'post' || v.type === 'product') &&
    typeof v.id === 'string'
      ? [{ type: v.type, id: v.id }]
      : [],
  );
}

// Tra cứu thẻ bài viết / sản phẩm ngay tại thời điểm gửi email: bài đã gỡ hoặc sản phẩm đã ẩn
// kể từ lúc tạo chiến dịch sẽ bị bỏ qua, giá luôn là giá mới nhất, giữ đúng thứ tự admin chọn.
export async function resolveCards(
  value: Prisma.JsonValue,
  now: Date,
): Promise<CampaignCard[]> {
  const refs = featuredRefs(value);
  const postIds = refs.filter((r) => r.type === 'post').map((r) => r.id);
  const productIds = refs.filter((r) => r.type === 'product').map((r) => r.id);

  const [posts, products] = await Promise.all([
    postIds.length
      ? prisma.blogPost.findMany({
          where: {
            id: { in: postIds },
            status: 'published',
            publishedAt: { lte: now },
          },
          select: {
            id: true,
            title: true,
            slug: true,
            excerpt: true,
            coverImageUrl: true,
          },
        })
      : [],
    productIds.length
      ? prisma.product.findMany({
          where: { id: { in: productIds }, status: PRODUCT_STATUS.ACTIVE },
          select: {
            id: true,
            name: true,
            slug: true,
            minPrice: true,
            images: {
              orderBy: { position: 'asc' },
              take: 1,
              select: { url: true },
            },
          },
        })
      : [],
  ]);

  const postById = new Map(posts.map((p) => [p.id, p]));
  const productById = new Map(products.map((p) => [p.id, p]));

  return refs.flatMap((r): CampaignCard[] => {
    if (r.type === 'post') {
      const p = postById.get(r.id);
      return p
        ? [
            {
              kind: 'post',
              title: p.title,
              url: `${siteUrl}/blog/${p.slug}`,
              imageUrl: p.coverImageUrl,
              summary: p.excerpt,
            },
          ]
        : [];
    }
    const p = productById.get(r.id);
    return p
      ? [
          {
            kind: 'product',
            title: p.name,
            url: `${siteUrl}/san-pham/${p.slug}`,
            imageUrl: p.images[0]?.url ?? null,
            price: p.minPrice,
          },
        ]
      : [];
  });
}

// Lấy thông tin liên hệ cửa hàng từ bảng cấu hình để hiển thị ở chân email bản tin.
export async function shopContact(): Promise<ShopContact> {
  const rows = await prisma.siteSetting.findMany({
    where: { key: { in: ['shop_address', 'shop_phone', 'shop_email'] } },
    select: { key: true, value: true },
  });
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    address: s.shop_address || undefined,
    phone: s.shop_phone || undefined,
    email: s.shop_email || undefined,
  };
}

// Tạo header huỷ đăng ký theo RFC 8058 (yêu cầu cho bulk-sender của Gmail/Yahoo): chỉ bật chế độ
// one-click POST khi đã cấu hình PUBLIC_API_URL, còn liên kết trang cửa hàng luôn có sẵn.
export function listUnsubscribeHeaders(
  token: string,
  unsubscribeUrl: string,
): Record<string, string> {
  const api = newsletterMail.publicApiUrl;
  const urls = [
    api ? `<${api}/api/v1/newsletter/one-click?token=${token}>` : null,
    `<${unsubscribeUrl}>`,
  ].filter(Boolean);
  return {
    'List-Unsubscribe': urls.join(', '),
    ...(api && { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }),
  };
}

// Rút gọn lỗi gửi mail chỉ lấy mã SMTP hoặc mã lỗi mạng, tuyệt đối không lưu nội dung message
// vì mail server thường lặp lại địa chỉ email người nhận trong thông báo lỗi.
function failureOf(err: unknown): { reason: string; permanent: boolean } {
  const e = err as { responseCode?: unknown; code?: unknown };
  if (typeof e?.responseCode === 'number') {
    return {
      reason: `SMTP ${e.responseCode}`,
      permanent: e.responseCode >= 500,
    };
  }
  return {
    reason: typeof e?.code === 'string' ? e.code.slice(0, 40) : 'SEND_FAILED',
    permanent: false,
  };
}

// Giải phóng các lượt gửi bị kẹt ở trạng thái SENDING quá thời gian cho phép (ví dụ worker crash):
// đưa về PENDING để thử lại, hoặc đánh dấu FAILED nếu đã hết số lần thử tối đa.
async function releaseStuck(now: Date): Promise<void> {
  const stuck = await prisma.newsletterDelivery.findMany({
    where: {
      status: 'SENDING',
      claimedAt: { lt: new Date(now.getTime() - DELIVERY_STUCK_MINUTES * MINUTE) },
    },
    select: { id: true, campaignId: true, attempts: true },
  });

  for (const d of stuck) {
    const claim = { id: d.id, status: 'SENDING', attempts: d.attempts } as const;
    if (d.attempts < DELIVERY_MAX_ATTEMPTS) {
      await prisma.newsletterDelivery.updateMany({
        where: claim,
        data: { status: 'PENDING', claimedAt: null, error: 'INTERRUPTED' },
      });
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.newsletterDelivery.updateMany({
        where: claim,
        data: { status: 'FAILED', claimedAt: null, error: 'INTERRUPTED' },
      });
      if (count === 1) {
        await tx.newsletterCampaign.update({
          where: { id: d.campaignId },
          data: { failedCount: { increment: 1 } },
        });
      }
    });
  }
}

// Chuyển chiến dịch đến hạn từ SCHEDULED -> SENDING và chụp danh sách người nhận CONFIRMED trong
// cùng một transaction: người đăng ký sau thời điểm này không nhận, người huỷ sau sẽ bị chặn khi claim.
async function claimDueCampaigns(now: Date): Promise<number> {
  const due = await prisma.newsletterCampaign.findMany({
    where: { status: 'SCHEDULED', scheduledAt: { lte: now } },
    orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });

  let claimed = 0;
  for (const { id } of due) {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.newsletterCampaign.updateMany({
        where: { id, status: 'SCHEDULED', scheduledAt: { lte: now } },
        data: { status: 'SENDING', startedAt: now },
      });
      // Worker khác đã nhận hoặc chiến dịch vừa bị huỷ trước đó.
      if (count !== 1) {
        return;
      }

      const recipients = await tx.newsletterSubscriber.findMany({
        where: { status: 'CONFIRMED' },
        select: { id: true, email: true },
      });
      await tx.newsletterDelivery.createMany({
        data: recipients.map((s) => ({
          campaignId: id,
          subscriberId: s.id,
          email: s.email,
          createdAt: now,
        })),
      });
      await tx.newsletterCampaign.update({
        where: { id },
        data: { recipientCount: recipients.length },
      });
      claimed += 1;
    });
  }
  return claimed;
}

// Xoá các lượt gửi đang PENDING của người đã huỷ đăng ký kể từ lúc chiến dịch bắt đầu, đồng thời
// giảm recipientCount để chiến dịch có thể hoàn tất. Chỉ chạy trên chiến dịch SENDING (giữ nguyên
// chiến dịch đã huỷ) và thực hiện trong một câu SQL để tổng số không bị lệch.
async function dropUnsubscribed(): Promise<void> {
  await prisma.$executeRaw`
    WITH dropped AS (
      DELETE FROM "NewsletterDelivery" AS d
      USING "NewsletterSubscriber" AS s, "NewsletterCampaign" AS c
      WHERE s."id" = d."subscriberId" AND d."status" = 'PENDING' AND s."status" <> 'CONFIRMED'
        AND c."id" = d."campaignId" AND c."status" = 'SENDING'
      RETURNING d."campaignId"
    ), counted AS (SELECT "campaignId", count(*)::int AS n FROM dropped GROUP BY 1)
    UPDATE "NewsletterCampaign" AS c SET "recipientCount" = c."recipientCount" - counted.n
    FROM counted WHERE c."id" = counted."campaignId"`;
}

// Tính số email còn được phép gửi trong 24 giờ gần nhất (tính cả các email đang SENDING).
async function remainingToday(now: Date, dailyLimit: number): Promise<number> {
  const sentToday = await prisma.newsletterDelivery.count({
    where: {
      OR: [
        { status: 'SENT', sentAt: { gt: new Date(now.getTime() - 24 * 60 * MINUTE) } },
        { status: 'SENDING' },
      ],
    },
  });
  return Math.max(0, dailyLimit - sentToday);
}

// Tải nội dung và danh sách thẻ nổi bật của chiến dịch để dùng lại cho nhiều người nhận cùng lô.
async function loadContext(campaignId: string, now: Date): Promise<Context | null> {
  const c = await prisma.newsletterCampaign.findUnique({
    where: { id: campaignId },
    select: {
      subject: true,
      preheader: true,
      content: true,
      isAdvertising: true,
      featured: true,
    },
  });
  if (!c) {
    return null;
  }
  return {
    subject: c.subject,
    preheader: c.preheader,
    content: c.content,
    isAdvertising: c.isAdvertising,
    cards: await resolveCards(c.featured, now),
  };
}

// Gửi một lô email chờ gửi trong giới hạn batchSize và hạn mức ngày còn lại.
async function sendBatch(
  now: Date,
  limits: SendLimits,
): Promise<{ sent: number; failed: number }> {
  const budget = Math.min(limits.batchSize, await remainingToday(now, limits.dailyLimit));
  if (budget === 0) {
    return { sent: 0, failed: 0 };
  }

  const batch = await prisma.newsletterDelivery.findMany({
    where: { status: 'PENDING', campaign: { status: 'SENDING' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: budget,
    select: { id: true, campaignId: true, email: true },
  });
  if (batch.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const shop = await shopContact();
  const contexts = new Map<string, Context | null>();
  let sent = 0;
  let failed = 0;

  for (const d of batch) {
    // Dừng nhận thêm khi server đang tắt/deploy; phần còn lại sẽ gửi tiếp sau khi khởi động lại.
    if (isShuttingDown()) {
      break;
    }

    const token = newToken();
    // Chỉ claim khi chiến dịch vẫn SENDING và người nhận vẫn CONFIRMED (dừng chiến dịch hoặc
    // huỷ đăng ký đều có hiệu lực ngay tại đây).
    const [claim] = await prisma.$queryRaw<{ attempts: number }[]>`
      UPDATE "NewsletterDelivery" AS d
      SET "status" = 'SENDING', "claimedAt" = ${utc(now)}, "attempts" = d."attempts" + 1, "unsubscribeTokenHash" = ${hash(token)}
      FROM "NewsletterCampaign" AS c, "NewsletterSubscriber" AS s
      WHERE d."id" = ${d.id} AND d."status" = 'PENDING' AND c."id" = d."campaignId" AND c."status" = 'SENDING'
        AND s."id" = d."subscriberId" AND s."status" = 'CONFIRMED'
      RETURNING d."attempts"`;
    if (!claim) {
      continue;
    }

    const mine = { id: d.id, status: 'SENDING', attempts: claim.attempts } as const;

    if (!contexts.has(d.campaignId)) {
      contexts.set(d.campaignId, await loadContext(d.campaignId, now));
    }
    const ctx = contexts.get(d.campaignId);
    if (!ctx) {
      continue;
    }

    const unsubscribeUrl = `${siteUrl}/huy-dang-ky?token=${token}`;
    const message = renderCampaignEmail({ ...ctx, shop, siteUrl, unsubscribeUrl });

    try {
      await sendNewsletterMessage({
        to: d.email,
        ...message,
        headers: listUnsubscribeHeaders(token, unsubscribeUrl),
      });
    } catch (err) {
      const { reason, permanent } = failureOf(err);
      const giveUp = permanent || claim.attempts >= DELIVERY_MAX_ATTEMPTS;
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.newsletterDelivery.updateMany({
          where: mine,
          data: {
            status: giveUp ? 'FAILED' : 'PENDING',
            claimedAt: null,
            error: reason,
          },
        });
        if (count === 1 && giveUp) {
          await tx.newsletterCampaign.update({
            where: { id: d.campaignId },
            data: { failedCount: { increment: 1 } },
          });
        }
      });
      if (giveUp) {
        failed += 1;
      }
      logger.warn(
        { campaignId: d.campaignId, deliveryId: d.id, reason, giveUp },
        '[newsletter] Gửi thất bại',
      );
      continue;
    }

    // Đánh dấu đã gửi và tăng bộ đếm sentCount trong cùng transaction.
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.newsletterDelivery.updateMany({
        where: mine,
        data: { status: 'SENT', sentAt: now, claimedAt: null, error: null },
      });
      if (count === 1) {
        await tx.newsletterCampaign.update({
          where: { id: d.campaignId },
          data: { sentCount: { increment: 1 } },
        });
      }
    });
    sent += 1;
  }

  return { sent, failed };
}

// Chuyển sang trạng thái SENT cho các chiến dịch đang SENDING không còn lượt gửi PENDING/SENDING nào.
async function finishCampaigns(now: Date): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "NewsletterCampaign" AS c
    SET "status" = 'SENT', "finishedAt" = ${utc(now)}, "updatedAt" = ${utc(now)}
    WHERE c."status" = 'SENDING'
      AND NOT EXISTS (SELECT 1 FROM "NewsletterDelivery" AS d WHERE d."campaignId" = c."id" AND d."status" IN ('PENDING', 'SENDING'))`;
}

// Xoá bản ghi chi tiết người nhận của các chiến dịch đã kết thúc quá hạn lưu giữ (chỉ cần giữ tạm
// để tra cứu khiếu nại/bounce; số liệu báo cáo đã lưu trên bảng chiến dịch).
async function purgeOldDeliveries(now: Date): Promise<void> {
  await prisma.newsletterDelivery.deleteMany({
    where: {
      campaign: {
        finishedAt: {
          lt: new Date(now.getTime() - DELIVERY_KEPT_DAYS * 24 * 60 * MINUTE),
        },
      },
    },
  });
}

// Chạy trọn vẹn một chu kỳ (tick) xử lý bản tin: gỡ kẹt, nhận chiến dịch, loại người huỷ đăng ký,
// gửi lô email, đóng chiến dịch hoàn tất và dọn dữ liệu cũ.
export async function runNewsletterTick(
  now = new Date(),
  limits: SendLimits = newsletterMail,
): Promise<TickResult> {
  await releaseStuck(now);
  const claimed = await claimDueCampaigns(now);
  await dropUnsubscribed();
  const { sent, failed } = await sendBatch(now, limits);
  const finished = await finishCampaigns(now);
  await purgeOldDeliveries(now);
  return { claimed, sent, failed, finished };
}
