// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 6/7] Xem: docs/REBUILD_INDEX.md
// Controller quản lý chiến dịch gửi bản tin (spec 2026-11-10) cho trang quản trị
// và endpoint huỷ đăng ký một chạm chuẩn RFC 8058. Toàn bộ đầu vào đã được validate ở route;
// các quy tắc nghiệp vụ nằm trong services/newsletterCampaign.service.ts.

import type { Request, Response } from 'express';
import type { NewsletterCampaignStatus } from '@prisma/client';
import { CAMPAIGN_MAX_PAGE_SIZE, CAMPAIGN_PAGE_SIZE } from '../constants/newsletter';
import * as campaigns from '../services/newsletterCampaign.service';
import type { CampaignInput } from '../services/newsletterCampaign.service';
import type { FeaturedRef } from '../services/newsletterSend.service';
import { unsubscribe } from '../services/newsletter.service';
import sendSuccess from '../utils/ApiResponse';
import asyncHandler from '../utils/asyncHandler';
import parsePagination from '../utils/pagination';

// Lấy ID chiến dịch từ tham số đường dẫn.
const id = (req: Request) => req.params.id as string;

// Trích xuất các trường hợp lệ từ request body để truyền xuống service tạo/cập nhật chiến dịch.
function input(body: Record<string, unknown>): Partial<CampaignInput> {
  return {
    ...(typeof body.subject === 'string' && { subject: body.subject }),
    ...(body.preheader !== undefined && {
      preheader:
        typeof body.preheader === 'string' && body.preheader.trim()
          ? body.preheader
          : null,
    }),
    ...(typeof body.content === 'string' && { content: body.content }),
    ...(typeof body.isAdvertising === 'boolean' && {
      isAdvertising: body.isAdvertising,
    }),
    ...(Array.isArray(body.featured) && {
      featured: (body.featured as FeaturedRef[]).map((f) => ({
        type: f.type,
        id: f.id,
      })),
    }),
  };
}

// Lấy danh sách chiến dịch bản tin có phân trang và lọc tùy chọn theo trạng thái.
export const list = asyncHandler(async (req: Request, res: Response) => {
  const { page, take, skip } = parsePagination(
    req.query,
    CAMPAIGN_PAGE_SIZE,
    CAMPAIGN_MAX_PAGE_SIZE,
  );
  const status =
    typeof req.query.status === 'string' && req.query.status !== ''
      ? (req.query.status as NewsletterCampaignStatus)
      : undefined;

  const { items, total } = await campaigns.listCampaigns({ status, take, skip });
  sendSuccess(res, items, { page, pageSize: take, total });
});

// Tạo chiến dịch bản tin mới và trả về mã 201.
export const create = asyncHandler(async (req: Request, res: Response) => {
  const data = input(req.body as Record<string, unknown>);
  sendSuccess(
    res,
    await campaigns.createCampaign({
      subject: data.subject ?? '',
      content: data.content ?? '',
      ...data,
    }),
    null,
    201,
  );
});

// Lấy chi tiết một chiến dịch bản tin theo ID.
export const get = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await campaigns.getCampaign(id(req)));
});

// Cập nhật nội dung và cấu hình của chiến dịch bản tin.
export const update = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(
    res,
    await campaigns.updateCampaign(id(req), input(req.body as Record<string, unknown>)),
  );
});

// Xoá chiến dịch bản tin.
export const remove = asyncHandler(async (req: Request, res: Response) => {
  await campaigns.deleteCampaign(id(req));
  sendSuccess(res, { message: 'Đã xoá bản tin' });
});

// Lên lịch gửi chiến dịch bản tin (hoặc gửi ngay nếu không truyền `scheduledAt`).
export const schedule = asyncHandler(async (req: Request, res: Response) => {
  const raw = (req.body as { scheduledAt?: unknown }).scheduledAt;
  sendSuccess(
    res,
    await campaigns.scheduleCampaign(
      id(req),
      typeof raw === 'string' && raw ? new Date(raw) : undefined,
    ),
  );
});

// Huỷ chiến dịch bản tin đang được lên lịch gửi.
export const cancel = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await campaigns.cancelCampaign(id(req)));
});

// Gửi bản tin thử nghiệm tới tài khoản admin hiện tại.
export const test = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await campaigns.sendTestCampaign(id(req), req.user?.id ?? ''));
});

// Huỷ đăng ký một chạm theo chuẩn RFC 8058: nhà cung cấp mail tự POST "List-Unsubscribe=One-Click"
// vào URL lấy từ header kèm token trên query string, không có giao diện trang web hay JavaScript.
export const oneClick = asyncHandler(async (req: Request, res: Response) => {
  await unsubscribe(req.query.token as string);
  sendSuccess(res, { unsubscribed: true });
});
