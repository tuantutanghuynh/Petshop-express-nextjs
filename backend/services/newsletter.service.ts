// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 2/7] Xem: docs/REBUILD_INDEX.md
// Quản lý đăng ký nhận bản tin (newsletter): đăng ký, xác nhận, hủy đăng ký, dọn dẹp và quản trị (spec 2026-11-07).
// Token được sinh ngẫu nhiên và chỉ lưu bản băm SHA-256 trong DB để lộ DB cũng không lộ link dùng được.
// Mọi thay đổi trạng thái đều dùng conditional UPDATE (đặt trạng thái mong đợi trong WHERE), không đọc-rồi-ghi,
// giúp chống race condition khi có nhiều yêu cầu hoặc nhiều lượt bấm link đồng thời.

import crypto from 'crypto';
import { Prisma, type NewsletterStatus } from '@prisma/client';
import prisma from './prisma';
import ApiError from '../utils/ApiError';
import { toCsv } from '../utils/csv';
import {
  CONFIRM_LINK_VALID_HOURS,
  NEWSLETTER_CONSENT_TEXT,
  PENDING_KEPT_DAYS,
  RESEND_AFTER_MINUTES,
} from '../constants/newsletter';

const MINUTE = 60 * 1000;
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');
const invalidToken = () => new ApiError(400, 'INVALID_TOKEN', 'Link không hợp lệ hoặc đã hết hạn');

export type SubscribeOutcome =
  | { send: false }
  | { send: true; confirmToken: string };

// Đăng ký nhận bản tin cho một địa chỉ email:
// - Email mới -> tạo dòng PENDING và gửi email xác nhận.
// - UNSUBSCRIBED hoặc PENDING đã quá thời gian chờ gửi lại -> cập nhật lại PENDING với token và thời điểm đồng ý mới.
// - CONFIRMED hoặc PENDING vẫn trong thời gian chờ -> không gửi gì (caller vẫn trả phản hồi giống nhau).
export async function subscribe(email: string, now = new Date()): Promise<SubscribeOutcome> {
  const confirmToken = newToken();
  const fresh = {
    status: 'PENDING' as const,
    confirmTokenHash: hash(confirmToken),
    confirmExpiresAt: new Date(now.getTime() + CONFIRM_LINK_VALID_HOURS * 60 * MINUTE),
    confirmSentAt: now,
    consentText: NEWSLETTER_CONSENT_TEXT,
    consentAt: now,
  };

  // Thử cập nhật trước nếu email đã từng hủy đăng ký hoặc đủ điều kiện gửi lại link xác nhận
  const { count } = await prisma.newsletterSubscriber.updateMany({
    where: {
      email,
      OR: [
        { status: 'UNSUBSCRIBED' },
        {
          status: 'PENDING',
          confirmSentAt: { lt: new Date(now.getTime() - RESEND_AFTER_MINUTES * MINUTE) },
        },
      ],
    },
    data: { ...fresh, unsubscribedAt: null },
  });

  if (count === 1) {
    return { send: true, confirmToken };
  }

  try {
    await prisma.newsletterSubscriber.create({ data: { email, ...fresh } });
    return { send: true, confirmToken };
  } catch (err) {
    // Email đã tồn tại (đã CONFIRMED, chưa hết thời gian chờ gửi lại, hoặc vừa được request đồng thời tạo) -> bỏ qua
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return { send: false };
    }
    throw err;
  }
}

// Xác nhận đăng ký bằng token dùng một lần: xóa token xác nhận ngay trong câu UPDATE xác nhận
// và cấp token hủy đăng ký mới (giá trị gốc chỉ xuất hiện trong email chào mừng mà caller gửi đi).
export async function confirm(
  token: string,
  now = new Date(),
): Promise<{ email: string; unsubscribeToken: string }> {
  const confirmTokenHash = hash(token);
  const row = await prisma.newsletterSubscriber.findUnique({
    where: { confirmTokenHash },
    select: { id: true, email: true },
  });

  if (!row) {
    throw invalidToken();
  }

  const unsubscribeToken = newToken();
  const { count } = await prisma.newsletterSubscriber.updateMany({
    where: {
      id: row.id,
      confirmTokenHash,
      status: 'PENDING',
      confirmExpiresAt: { gt: now },
    },
    data: {
      status: 'CONFIRMED',
      confirmedAt: now,
      confirmTokenHash: null,
      confirmExpiresAt: null,
      unsubscribeTokenHash: hash(unsubscribeToken),
    },
  });

  if (count !== 1) {
    throw invalidToken();
  }

  return { email: row.email, unsubscribeToken };
}

// Hủy đăng ký nhận bản tin (idempotent: bấm lại nhiều lần vẫn hợp lệ).
// Hỗ trợ 2 loại token: token trong email chào mừng (lưu ở subscriber) và token riêng theo từng
// email chiến dịch (lưu ở delivery, spec 2026-11-10).
export async function unsubscribe(token: string, now = new Date()): Promise<void> {
  const tokenHash = hash(token);
  const row = await prisma.newsletterSubscriber.findUnique({
    where: { unsubscribeTokenHash: tokenHash },
    select: { id: true },
  });

  if (row) {
    await prisma.newsletterSubscriber.updateMany({
      where: { id: row.id, status: 'CONFIRMED' },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: now },
    });
    return;
  }

  const delivery = await prisma.newsletterDelivery.findUnique({
    where: { unsubscribeTokenHash: tokenHash },
    select: { id: true, campaignId: true, subscriberId: true, createdAt: true },
  });

  if (!delivery) {
    throw invalidToken();
  }

  // Chỉ hủy nếu lượt đăng ký được xác nhận trước khi email chiến dịch này được xếp hàng gửi,
  // tránh link trong email cũ vô tình hủy lượt đăng ký lại sau này. Mỗi người chỉ tăng unsubscribeCount 1 lần.
  await prisma.$transaction(async (tx) => {
    const left = await tx.newsletterSubscriber.updateMany({
      where: {
        id: delivery.subscriberId,
        status: 'CONFIRMED',
        confirmedAt: { lte: delivery.createdAt },
      },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: now },
    });

    if (left.count !== 1) {
      return;
    }

    const marked = await tx.newsletterDelivery.updateMany({
      where: { id: delivery.id, unsubscribedAt: null },
      data: { unsubscribedAt: now },
    });

    if (marked.count === 1) {
      await tx.newsletterCampaign.update({
        where: { id: delivery.campaignId },
        data: { unsubscribeCount: { increment: 1 } },
      });
    }
  });
}

// Xóa các bản ghi PENDING quá hạn giữ lại.
// Dùng consentAt thay vì createdAt vì người đăng ký lại vẫn giữ createdAt cũ và cần được tính đủ 7 ngày mới.
export async function purgePending(now = new Date()): Promise<number> {
  const { count } = await prisma.newsletterSubscriber.deleteMany({
    where: {
      status: 'PENDING',
      consentAt: { lt: new Date(now.getTime() - PENDING_KEPT_DAYS * 24 * 60 * MINUTE) },
    },
  });

  return count;
}

const ROW = {
  id: true,
  email: true,
  status: true,
  consentAt: true,
  confirmedAt: true,
  unsubscribedAt: true,
  createdAt: true,
} as const;

export type SubscriberRow = Prisma.NewsletterSubscriberGetPayload<{ select: typeof ROW }>;

// Lấy danh sách người đăng ký có lọc theo trạng thái, từ khóa email và phân trang cho trang quản trị.
export async function listSubscribers(q: {
  status?: NewsletterStatus;
  q?: string;
  take: number;
  skip: number;
}): Promise<{ items: SubscriberRow[]; total: number }> {
  const where: Prisma.NewsletterSubscriberWhereInput = {
    ...(q.status && { status: q.status }),
    ...(q.q && { email: { contains: q.q.toLowerCase() } }), // email trong DB luôn được lưu dạng chữ thường
  };

  const [items, total] = await Promise.all([
    prisma.newsletterSubscriber.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: q.skip,
      take: q.take,
      select: ROW,
    }),
    prisma.newsletterSubscriber.count({ where }),
  ]);

  return { items, total };
}

// Xuất danh sách CSV những người đã xác nhận (CONFIRMED) để nhập vào dịch vụ gửi email.
export async function exportConfirmed(now = new Date()): Promise<{ filename: string; csv: string }> {
  const rows = await prisma.newsletterSubscriber.findMany({
    where: { status: 'CONFIRMED' },
    orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
    select: { email: true, confirmedAt: true, consentAt: true },
  });

  const csv = toCsv(
    ['email', 'confirmedAt', 'consentAt'],
    rows.map((r) => [r.email, r.confirmedAt?.toISOString() ?? '', r.consentAt.toISOString()]),
  );

  return { filename: `newsletter-${now.toISOString().slice(0, 10)}.csv`, csv };
}

// Xóa hẳn bản ghi người đăng ký (phục vụ yêu cầu xóa dữ liệu cá nhân của khách hàng).
export async function deleteSubscriber(id: string): Promise<void> {
  const { count } = await prisma.newsletterSubscriber.deleteMany({ where: { id } });

  if (count === 0) {
    throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy người đăng ký');
  }
}
