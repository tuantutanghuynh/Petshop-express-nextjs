// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 6/7] Xem: docs/REBUILD_INDEX.md
// Controller xử lý đăng ký, xác nhận, huỷ đăng ký nhận bản tin (newsletter - spec 2026-11-07)
// và quản lý danh sách người đăng ký phía admin.

import type { Request, Response } from 'express';
import type { NewsletterStatus } from '@prisma/client';
import { siteUrl } from '../config/env';
import {
  ADMIN_MAX_PAGE_SIZE,
  ADMIN_PAGE_SIZE,
  SUBSCRIBE_MESSAGE,
} from '../constants/newsletter';
import { sendNewsletterConfirm, sendNewsletterWelcome } from '../services/email.service';
import * as newsletter from '../services/newsletter.service';
import asyncHandler from '../utils/asyncHandler';
import { logger } from '../utils/logger';
import parsePagination from '../utils/pagination';
import sendSuccess from '../utils/ApiResponse';

// Ghi log lỗi gửi email chỉ theo tên lỗi để không làm lộ token trong link xác nhận/huỷ đăng ký.
// Email luôn được gửi bất đồng bộ không chờ SMTP để tránh lộ trạng thái đăng ký qua thời gian phản hồi.
const logMailFailure = (what: string) => (err: unknown) => {
  logger.error(
    { errorName: err instanceof Error ? err.name : 'unknown error' },
    `${what} email failed`,
  );
};

// Tiếp nhận đăng ký nhận bản tin và gửi email xác nhận ở nền nếu địa chỉ cần xác thực.
export const subscribe = asyncHandler(async (req: Request, res: Response) => {
  const email = req.body.email as string;
  const outcome = await newsletter.subscribe(email);

  if (outcome.send) {
    void sendNewsletterConfirm(
      email,
      `${siteUrl}/xac-nhan-dang-ky?token=${outcome.confirmToken}`,
    ).catch(logMailFailure('newsletter confirm'));
  }

  sendSuccess(res, { message: SUBSCRIBE_MESSAGE });
});

// Xác nhận đăng ký nhận bản tin từ token và gửi email chào mừng kèm liên kết huỷ đăng ký ở nền.
export const confirm = asyncHandler(async (req: Request, res: Response) => {
  const { email, unsubscribeToken } = await newsletter.confirm(req.body.token as string);

  void sendNewsletterWelcome(
    email,
    `${siteUrl}/huy-dang-ky?token=${unsubscribeToken}`,
  ).catch(logMailFailure('newsletter welcome'));

  sendSuccess(res, { confirmed: true });
});

// Huỷ đăng ký nhận bản tin bằng token cá nhân của người dùng.
export const unsubscribe = asyncHandler(async (req: Request, res: Response) => {
  await newsletter.unsubscribe(req.body.token as string);
  sendSuccess(res, { unsubscribed: true });
});

// Lấy danh sách người đăng ký cho admin có phân trang, lọc theo trạng thái và tìm kiếm từ khoá.
// Giá trị `status` đã được kiểm tra khớp enum ở tầng route.
export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, take, skip } = parsePagination(
    req.query,
    ADMIN_PAGE_SIZE,
    ADMIN_MAX_PAGE_SIZE,
  );
  const status =
    typeof req.query.status === 'string' && req.query.status !== ''
      ? (req.query.status as NewsletterStatus)
      : undefined;
  const q =
    typeof req.query.q === 'string' && req.query.q.trim() !== ''
      ? req.query.q.trim()
      : undefined;

  const { items, total } = await newsletter.listSubscribers({ status, q, take, skip });
  sendSuccess(res, items, { page, pageSize: take, total });
});

// Xuất danh sách người đăng ký đã xác nhận để tải về dưới dạng CSV.
export const exportCsv = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, await newsletter.exportConfirmed());
});

// Xoá một người đăng ký khỏi hệ thống (chức năng quản trị).
export const remove = asyncHandler(async (req: Request, res: Response) => {
  await newsletter.deleteSubscriber(req.params.id as string);
  sendSuccess(res, { message: 'Đã xoá người đăng ký' });
});
