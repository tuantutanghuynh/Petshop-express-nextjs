// [Giai đoạn 6A — Backend: CMS Settings, Blog & Gallery | Bước 1/3] Xem: docs/REBUILD_INDEX.md
// Controller đọc và cập nhật cấu hình chung của website (SiteSetting).

import type { Request, Response } from 'express';
import prisma from '../services/prisma';
import asyncHandler from '../utils/asyncHandler';
import ApiError from '../utils/ApiError';
import { sendSuccess } from '../utils/ApiResponse';

// Lấy danh sách cấu hình theo khóa; đây là endpoint công khai để frontend tải giao diện trang chủ.
export const getSettings = asyncHandler(async (req: Request, res: Response) => {
  const rawKeys = req.query.keys as string | undefined;
  const keys = rawKeys ? rawKeys.split(',') : [];

  const where = keys.length > 0 ? { key: { in: keys } } : {};
  const settings = await prisma.siteSetting.findMany({ where });

  // Chuyển mảng bản ghi thành object `{ key: value }` để frontend tra cứu trực tiếp.
  const configMap = settings.reduce(
    (acc: Record<string, string>, curr: { key: string; value: string }) => {
      acc[curr.key] = curr.value;
      return acc;
    },
    {}
  );

  sendSuccess(res, configMap);
});

// Admin cập nhật hoặc tạo mới một hay nhiều cấu hình cùng lúc trong một transaction.
export const updateSettings = asyncHandler(async (req: Request, res: Response) => {
  // Định dạng kỳ vọng: { "homepage_hero_image": "url...", "homepage_quote": "..." }
  const { settings } = req.body;

  // Cấu hình được lưu dưới dạng chuỗi: chỉ nhận kiểu nguyên thủy (string/number/boolean)
  // để tránh object hoặc null bị ép thành "[object Object]" / "null" ghi đè cấu hình đang dùng.
  const isValue = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v);
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    !Object.values(settings).every(isValue)
  ) {
    // Ném ApiError để giữ đúng envelope chuẩn `{ data, meta, error }` mà frontend đọc (`json.error?.message`).
    throw new ApiError(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ');
  }

  const upsertPromises = Object.entries(settings).map(([key, value]) => {
    return prisma.siteSetting.upsert({
      where: { key },
      update: { value: String(value) },
      create: { key, value: String(value) },
    });
  });

  await prisma.$transaction(upsertPromises);

  sendSuccess(res, { message: 'Cập nhật cấu hình thành công' });
});

export default { getSettings, updateSettings };
