// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 4/7] Xem: docs/REBUILD_INDEX.md
// Xử lý nghiệp vụ quản trị chiến dịch bản tin (newsletter campaign): tạo, sửa, hẹn lịch, hủy và gửi thử
// (spec 2026-11-10, ADR-025). Việc gửi hàng loạt nằm ở newsletterSend.service.ts.
// Mọi thao tác đổi trạng thái đều dùng conditional UPDATE với tập trạng thái hợp lệ trong WHERE để
// tránh tranh chấp khi worker đã bắt đầu gửi bản tin (request đến sau sẽ không cập nhật được và nhận 409).

import { Prisma, type NewsletterCampaignStatus } from '@prisma/client';
import { isProduction, siteUrl } from '../config/env';
import { PRODUCT_STATUS } from '../constants/product';
import ApiError from '../utils/ApiError';
import { logger } from '../utils/logger';
import { isNewsletterMailConfigured, sendNewsletterMessage } from './email.service';
import { renderCampaignEmail } from './newsletterEmail.service';
import {
  featuredRefs,
  resolveCards,
  shopContact,
  type FeaturedRef,
} from './newsletterSend.service';
import prisma from './prisma';

export type CampaignInput = {
  subject: string;
  preheader?: string | null;
  content: string;
  isAdvertising?: boolean;
  featured?: FeaturedRef[];
};

export type FeaturedItem = FeaturedRef & {
  title: string | null;
  available: boolean;
};

const EDITABLE: NewsletterCampaignStatus[] = ['DRAFT', 'SCHEDULED'];

const LIST_ROW = {
  id: true,
  subject: true,
  status: true,
  isAdvertising: true,
  scheduledAt: true,
  startedAt: true,
  finishedAt: true,
  recipientCount: true,
  sentCount: true,
  failedCount: true,
  unsubscribeCount: true,
  createdAt: true,
  updatedAt: true,
} as const;

const FULL_ROW = {
  ...LIST_ROW,
  preheader: true,
  content: true,
  featured: true,
} as const;

type FullRow = Prisma.NewsletterCampaignGetPayload<{ select: typeof FULL_ROW }>;

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bản tin');
const locked = () =>
  new ApiError(409, 'CAMPAIGN_LOCKED', 'Bản tin đã bắt đầu gửi hoặc đã xong, không đổi được nữa');

// Khi câu ghi có điều kiện không khớp bản ghi nào: phân biệt giữa không tồn tại (404)
// và chiến dịch đang ở trạng thái không cho phép sửa đổi (409).
async function lockedOrMissing(id: string): Promise<never> {
  const exists = await prisma.newsletterCampaign.findUnique({
    where: { id },
    select: { id: true },
  });

  throw exists ? locked() : notFound();
}

// Ở môi trường production bắt buộc phải cấu hình Brevo SMTP trước khi lên lịch hoặc gửi thử.
// Môi trường dev và test sẽ in log / capture email thay thế (xem email.service.ts).
export function assertNewsletterReady(
  production = isProduction,
  configured = isNewsletterMailConfigured(),
): void {
  if (production && !configured) {
    throw new ApiError(
      409,
      'NEWSLETTER_NOT_CONFIGURED',
      'Chưa cấu hình gửi bản tin (Brevo SMTP) trên server.',
    );
  }
}

// Kiểm tra các bài viết và sản phẩm nổi bật đính kèm đều còn tồn tại khi lưu
// (chấp nhận mọi trạng thái vì bài nháp có thể được xuất bản trước giờ gửi; lúc gửi sẽ tự lọc mục công khai).
async function assertFeaturedExist(featured: FeaturedRef[]): Promise<void> {
  const ids = (type: FeaturedRef['type']) =>
    featured.filter((f) => f.type === type).map((f) => f.id);

  const [posts, products] = await Promise.all([
    prisma.blogPost.count({ where: { id: { in: ids('post') } } }),
    prisma.product.count({ where: { id: { in: ids('product') } } }),
  ]);

  if (posts !== ids('post').length || products !== ids('product').length) {
    throw new ApiError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ', [
      {
        type: 'field',
        path: 'featured',
        location: 'body',
        msg: 'Có bài viết hoặc sản phẩm không còn tồn tại',
      },
    ]);
  }
}

function toJson(featured: FeaturedRef[]): Prisma.InputJsonValue {
  return featured.map((f) => ({ type: f.type, id: f.id }));
}

// Bổ sung tên và trạng thái khả dụng hiện tại cho từng mục nổi bật để hiển thị trên form chỉnh sửa.
async function featuredItems(value: Prisma.JsonValue, now: Date): Promise<FeaturedItem[]> {
  const refs = featuredRefs(value);
  const ids = (type: FeaturedRef['type']) =>
    refs.filter((r) => r.type === type).map((r) => r.id);

  const [posts, products] = await Promise.all([
    prisma.blogPost.findMany({
      where: { id: { in: ids('post') } },
      select: { id: true, title: true, status: true, publishedAt: true },
    }),
    prisma.product.findMany({
      where: { id: { in: ids('product') } },
      select: { id: true, name: true, status: true },
    }),
  ]);

  const postById = new Map(posts.map((p) => [p.id, p]));
  const productById = new Map(products.map((p) => [p.id, p]));

  return refs.map((r) => {
    if (r.type === 'post') {
      const p = postById.get(r.id);
      return {
        ...r,
        title: p?.title ?? null,
        available: Boolean(p && p.status === 'published' && p.publishedAt && p.publishedAt <= now),
      };
    }

    const p = productById.get(r.id);
    return {
      ...r,
      title: p?.name ?? null,
      available: p?.status === PRODUCT_STATUS.ACTIVE,
    };
  });
}

// Lấy thông tin chi tiết đầy đủ của một chiến dịch kèm danh sách mục nổi bật đã giải nghĩa.
async function full(
  id: string,
  now = new Date(),
): Promise<Omit<FullRow, 'featured'> & { featured: FeaturedRef[]; featuredItems: FeaturedItem[] }> {
  const row = await prisma.newsletterCampaign.findUnique({
    where: { id },
    select: FULL_ROW,
  });

  if (!row) {
    throw notFound();
  }

  return {
    ...row,
    featured: featuredRefs(row.featured),
    featuredItems: await featuredItems(row.featured, now),
  };
}

// Tạo chiến dịch bản tin mới ở trạng thái nháp.
export async function createCampaign(input: CampaignInput) {
  const featured = input.featured ?? [];
  await assertFeaturedExist(featured);

  const row = await prisma.newsletterCampaign.create({
    data: {
      subject: input.subject,
      preheader: input.preheader ?? null,
      content: input.content,
      isAdvertising: input.isAdvertising ?? true,
      featured: toJson(featured),
    },
    select: { id: true },
  });

  return full(row.id);
}

// Lấy danh sách chiến dịch bản tin có lọc theo trạng thái và phân trang.
export async function listCampaigns(q: {
  status?: NewsletterCampaignStatus;
  take: number;
  skip: number;
}) {
  const where: Prisma.NewsletterCampaignWhereInput = q.status ? { status: q.status } : {};

  const [items, total] = await Promise.all([
    prisma.newsletterCampaign.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: q.skip,
      take: q.take,
      select: LIST_ROW,
    }),
    prisma.newsletterCampaign.count({ where }),
  ]);

  return { items, total };
}

// Lấy chi tiết một chiến dịch bản tin theo id.
export const getCampaign = (id: string) => full(id);

// Cập nhật nội dung chiến dịch khi còn ở trạng thái cho phép chỉnh sửa (DRAFT hoặc SCHEDULED).
export async function updateCampaign(id: string, patch: Partial<CampaignInput>) {
  if (patch.featured) {
    await assertFeaturedExist(patch.featured);
  }

  const { count } = await prisma.newsletterCampaign.updateMany({
    where: { id, status: { in: EDITABLE } },
    data: {
      ...(patch.subject !== undefined && { subject: patch.subject }),
      ...(patch.preheader !== undefined && { preheader: patch.preheader }),
      ...(patch.content !== undefined && { content: patch.content }),
      ...(patch.isAdvertising !== undefined && { isAdvertising: patch.isAdvertising }),
      ...(patch.featured !== undefined && { featured: toJson(patch.featured) }),
    },
  });

  if (count === 0) {
    await lockedOrMissing(id);
  }

  return full(id);
}

// Xóa chiến dịch bản tin; chỉ cho phép xóa bản nháp (DRAFT) để giữ lịch sử và báo cáo các bản đã gửi.
export async function deleteCampaign(id: string): Promise<void> {
  const { count } = await prisma.newsletterCampaign.deleteMany({
    where: { id, status: 'DRAFT' },
  });

  if (count === 0) {
    await lockedOrMissing(id);
  }
}

// Lên lịch gửi chiến dịch; nếu không truyền thời gian thì gửi ngay ở lượt chạy tiếp theo của worker.
// Khung giờ hợp lệ đã được kiểm tra ở tầng route trước đó.
export async function scheduleCampaign(
  id: string,
  scheduledAt: Date | undefined,
  now = new Date(),
) {
  assertNewsletterReady();

  const { count } = await prisma.newsletterCampaign.updateMany({
    where: { id, status: { in: EDITABLE } },
    data: { status: 'SCHEDULED', scheduledAt: scheduledAt ?? now },
  });

  if (count === 0) {
    await lockedOrMissing(id);
  }

  return full(id);
}

// Hủy chiến dịch: nếu chưa bắt đầu (SCHEDULED) thì trả về DRAFT để sửa/hẹn lại; nếu đang gửi (SENDING)
// thì chuyển sang CANCELLED để worker ngừng nhận thêm email mới. Chạy trong cùng transaction để chỉ một nhánh áp dụng.
export async function cancelCampaign(id: string, now = new Date()) {
  const changed = await prisma.$transaction(async (tx) => {
    const unscheduled = await tx.newsletterCampaign.updateMany({
      where: { id, status: 'SCHEDULED' },
      data: { status: 'DRAFT', scheduledAt: null },
    });

    if (unscheduled.count === 1) {
      return true;
    }

    const stopped = await tx.newsletterCampaign.updateMany({
      where: { id, status: 'SENDING' },
      data: { status: 'CANCELLED', finishedAt: now },
    });

    return stopped.count === 1;
  });

  if (!changed) {
    await lockedOrMissing(id);
  }

  return full(id);
}

// Gửi email thử thật tới riêng admin đang đăng nhập với tiền tố "[Thử]".
// Link hủy đăng ký chỉ trỏ về trang chung (không kèm token) để email thử không làm hủy đăng ký của ai.
export async function sendTestCampaign(
  id: string,
  adminUserId: string,
  now = new Date(),
): Promise<{ to: string }> {
  assertNewsletterReady();

  const [campaign, admin] = await Promise.all([
    prisma.newsletterCampaign.findUnique({
      where: { id },
      select: {
        subject: true,
        preheader: true,
        content: true,
        isAdvertising: true,
        featured: true,
      },
    }),
    prisma.user.findUnique({
      where: { id: adminUserId },
      select: { email: true },
    }),
  ]);

  if (!campaign) {
    throw notFound();
  }

  if (!admin) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Phiên đăng nhập không hợp lệ');
  }

  const message = renderCampaignEmail({
    subject: campaign.subject,
    preheader: campaign.preheader,
    content: campaign.content,
    isAdvertising: campaign.isAdvertising,
    cards: await resolveCards(campaign.featured, now),
    shop: await shopContact(),
    siteUrl,
    unsubscribeUrl: `${siteUrl}/huy-dang-ky`,
    isTest: true,
  });

  try {
    await sendNewsletterMessage({ to: admin.email, ...message });
  } catch (err) {
    const e = err as { responseCode?: unknown; code?: unknown };
    logger.warn(
      { campaignId: id, responseCode: e?.responseCode, code: e?.code },
      '[newsletter] Gửi thử thất bại',
    );
    throw new ApiError(
      500,
      'MAIL_FAILED',
      'Chưa gửi được email thử. Kiểm tra cấu hình gửi bản tin (Brevo SMTP).',
    );
  }

  return { to: admin.email };
}
