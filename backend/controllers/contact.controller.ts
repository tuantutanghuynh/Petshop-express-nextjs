// [Giai đoạn 6B — Backend: Liên hệ & Tư vấn Báo giá (Leads) | Bước 2/3] Xem: docs/REBUILD_INDEX.md
// Controller xử lý form liên hệ công khai và hộp thư liên hệ trong trang quản trị.
// Đây là điểm duy nhất khách ẩn danh ghi trực tiếp vào DB nên có lớp chống spam (honeypot)
// bổ sung bên cạnh rate limiter gắn ở file route.

import type { Request, Response } from 'express';
import prisma from '../services/prisma';
import ApiError from '../utils/ApiError';
import asyncHandler from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { parsePagination } from '../utils/pagination';

// Tiếp nhận tin nhắn từ form liên hệ công khai và lưu vào DB cho hộp thư admin (không gửi email).
// Định dạng email, kiểu dữ liệu và độ dài đã được kiểm tra ở route (utils/publicForm.ts);
// controller kiểm tra trường honeypot và các trường bắt buộc.
export const submitContact = asyncHandler(async (req: Request, res: Response) => {
  const { name, email, phone, subject, message, website_url } = req.body;

  // Kiểm tra honeypot: `website_url` bị ẩn bằng CSS với người thật, nên nếu có dữ liệu thì là bot.
  // Trả về 200 OK giả và lặng lẽ bỏ qua để bot không biết bị chặn mà tìm cách vượt qua.
  if (website_url) {
    return sendSuccess(res, { message: 'Tin nhắn đã được gửi.' }, null, 200);
  }

  if (!name || !email || !message) {
    throw new ApiError(400, 'MISSING_FIELDS', 'Vui lòng điền họ tên, email và nội dung.');
  }

  await prisma.contactMessage.create({
    data: { name, email, phone, subject, message },
  });

  sendSuccess(res, { message: 'Tin nhắn đã được gửi.' }, null, 201);
});

// Lấy danh sách tin nhắn liên hệ cho admin (mới nhất trước, kèm thông tin phân trang `meta`).
// Lưu ý: bảng contact không gắn danh mục nên các storefront sẽ dùng chung hộp thư nếu bật nhiều shop.
export const adminList = asyncHandler(async (req: Request, res: Response) => {
  const { isRead } = req.query;
  const { page, take, skip } = parsePagination(req.query, 20, 100);

  // Query string luôn là chuỗi nên so sánh với `'true'`; để rỗng nghĩa là xem tất cả
  const where: { isRead?: boolean } = {};
  if (isRead !== undefined && isRead !== '') {
    where.isRead = isRead === 'true';
  }

  const [items, total] = await Promise.all([
    prisma.contactMessage.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take,
    }),
    prisma.contactMessage.count({ where }),
  ]);

  sendSuccess(res, items, { page, pageSize: take, total });
});

// Đánh dấu một tin nhắn là đã đọc (chỉ chuyển một chiều từ false sang true để làm mờ mục đã xem).
// Kiểm tra tồn tại trước khi update để trả về 404 gọn gàng thay vì lỗi Prisma khi không tìm thấy ID.
export const markAsRead = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const existing = await prisma.contactMessage.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn');
  }

  const updated = await prisma.contactMessage.update({
    where: { id },
    data: { isRead: true },
  });

  sendSuccess(res, updated);
});

// Xoá vĩnh viễn một tin nhắn liên hệ (dùng để dọn spam lọt qua honeypot, không có xoá mềm hay hoàn tác).
// Kiểm tra tồn tại trước để trả 404 nếu ID không còn trong DB.
export const remove = asyncHandler(async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const existing = await prisma.contactMessage.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'MESSAGE_NOT_FOUND', 'Không tìm thấy tin nhắn');
  }

  await prisma.contactMessage.delete({ where: { id } });
  sendSuccess(res, { message: 'Đã xoá tin nhắn' });
});

export default { submitContact, adminList, markAsRead, remove };
