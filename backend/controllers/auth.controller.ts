// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 7/10] Xem: docs/REBUILD_INDEX.md
// Controller xử lý xác thực tài khoản: đăng ký, đăng nhập, làm mới token,
// lấy thông tin người dùng hiện tại, đặt lại mật khẩu và đăng xuất.

import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { siteUrl } from '../config/env';
import { sendPasswordReset } from '../services/email.service';
import prisma from '../services/prisma';
import { signAccessToken } from '../services/jwt.service';
import {
  issueRefreshToken,
  lockUser,
  rotateRefreshToken,
  revokeRefreshToken,
} from '../services/token.service';
import asyncHandler from '../utils/asyncHandler';
import ApiError from '../utils/ApiError';
import { sendSuccess } from '../utils/ApiResponse';
import { logger } from '../utils/logger';

// Cost băm mật khẩu dùng chung. Khi email không tồn tại vẫn so sánh với một hash giả có cùng
// cost để thời gian phản hồi tương đương nhau, tránh lộ tài khoản qua timing attack.
const BCRYPT_COST = 10;
const NO_USER_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_COST);

// Đăng ký tài khoản khách hàng mới và cấp luôn cặp access/refresh token.
export const register = asyncHandler(async (req: Request, res: Response) => {
  const { email, password, fullName } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new ApiError(409, 'EMAIL_TAKEN', 'Email này đã được đăng ký');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

  // Tạo user và cấp refresh token trong cùng một transaction để tránh trường hợp tạo user xong
  // nhưng lỗi phiên đăng nhập khiến người dùng thử lại bị báo trùng email.
  const { user, refreshToken } = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email,
        passwordHash,
        fullName,
        role: 'customer',
      },
    });
    return {
      user: created,
      refreshToken: await issueRefreshToken(created.id, tx),
    };
  });

  const accessToken = signAccessToken({ sub: user.id, role: user.role });

  sendSuccess(
    res,
    {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      },
      accessToken,
      refreshToken,
    },
    null,
    201,
  );
});

// Đăng nhập bằng email và mật khẩu, trả về thông tin cơ bản cùng cặp token.
export const login = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  // Luôn chạy bcrypt.compare (dùng NO_USER_HASH nếu không có user) để chống dò email theo độ trễ.
  const match = await bcrypt.compare(password, user?.passwordHash ?? NO_USER_HASH);

  if (!user || !match) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
  }

  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  const refreshToken = await issueRefreshToken(user.id);

  sendSuccess(res, {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    },
    accessToken,
    refreshToken,
  });
});

// Xoay vòng refresh token hợp lệ để cấp cặp access token và refresh token mới.
export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  if (!refreshToken) {
    throw new ApiError(401, 'NO_REFRESH_TOKEN', 'Refresh token không được cung cấp');
  }

  const rotated = await rotateRefreshToken(refreshToken);
  if (!rotated) {
    throw new ApiError(
      401,
      'INVALID_REFRESH_TOKEN',
      'Refresh token không hợp lệ, bị thu hồi hoặc hết hạn',
    );
  }

  const user = await prisma.user.findUnique({ where: { id: rotated.userId } });
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');
  }

  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  sendSuccess(res, { accessToken, refreshToken: rotated.rawToken });
});

// Lấy thông tin tài khoản hiện đang đăng nhập từ token đã xác thực.
export const me = asyncHandler(async (req: Request, res: Response) => {
  // Middleware authenticate gán req.user = { id, role } chứ không giữ nguyên payload JWT, nên phải
  // đọc .id. Nếu đọc .sub sẽ luôn ra undefined khiến Prisma báo lỗi 500 với mọi token.
  if (!req.user) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa đăng nhập');
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');
  }

  sendSuccess(res, {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
  });
});

// Trả về cùng một thông báo cho mọi email (đã đăng ký hay chưa) để tránh bị dò tài khoản tồn tại.
const RESET_REQUESTED_MESSAGE = 'Nếu email tồn tại, link reset sẽ được gửi.';

// Tiếp nhận yêu cầu quên mật khẩu, tạo token reset mới và gửi email chứa đường dẫn đặt lại.
export const requestPasswordReset = asyncHandler(async (req: Request, res: Response) => {
  const { email } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    return sendSuccess(res, { message: RESET_REQUESTED_MESSAGE });
  }

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  // Khóa dòng user rồi thay thế token cũ bằng token mới trong 1 transaction: mỗi tài khoản luôn
  // chỉ có duy nhất một link reset mới nhất còn hiệu lực, kể cả khi bấm gửi nhiều lần cùng lúc.
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
  });

  // Gửi email bất đồng bộ không await để tránh độ trễ SMTP làm lộ email đã đăng ký qua timing.
  // Khi lỗi chỉ log tên lỗi, tuyệt đối không log resetLink vì đường dẫn này tương đương mật khẩu.
  const resetLink = `${siteUrl}/dat-lai-mat-khau?token=${token}&email=${encodeURIComponent(email)}`;
  void sendPasswordReset(email, resetLink).catch((err: unknown) => {
    logger.error(
      { errorName: err instanceof Error ? err.name : 'unknown error' },
      'password reset email failed',
    );
  });

  sendSuccess(res, { message: RESET_REQUESTED_MESSAGE });
});

// Xác thực token reset và cập nhật mật khẩu mới cho người dùng.
export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const { email, token, newPassword } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const resetToken = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });

  // Trả chung một mã lỗi khi email không tồn tại hoặc token sai để không làm lộ email đã đăng ký
  // (trường hợp hết hạn bên dưới chỉ xảy ra với token thật nên không lộ thông tin).
  if (!user || !resetToken || resetToken.userId !== user.id) {
    throw new ApiError(400, 'INVALID_TOKEN', 'Token reset không hợp lệ');
  }
  if (new Date() > resetToken.expiresAt) {
    throw new ApiError(400, 'EXPIRED_TOKEN', 'Token reset đã hết hạn');
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);

  // Tiêu thụ token (dùng 1 lần) và đổi mật khẩu trong cùng 1 transaction để chống race condition
  // khi nhiều request gửi cùng link song song: chỉ request xóa được đúng 1 dòng token mới hợp lệ.
  // Phải khóa user trước (giống thứ tự trong requestPasswordReset) để tránh deadlock giữa hai luồng.
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);

    const { count } = await tx.passwordResetToken.deleteMany({
      where: { id: resetToken.id },
    });
    if (count !== 1) {
      throw new ApiError(400, 'INVALID_TOKEN', 'Token reset không hợp lệ');
    }

    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    // Thu hồi toàn bộ refresh token cũ để buộc mọi thiết bị khác phải đăng nhập lại bằng mật khẩu mới
    // (hữu ích khi chủ tài khoản lấy lại quyền kiểm soát tài khoản bị chiếm đoạt).
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

  sendSuccess(res, { message: 'Mật khẩu đã được đặt lại thành công' });
});

// Đăng xuất phiên hiện tại bằng cách thu hồi refresh token nếu được cung cấp.
export const logout = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;

  // Bỏ qua nếu không phải chuỗi token hợp lệ để đảm bảo thao tác đăng xuất luôn thành công.
  if (typeof refreshToken === 'string' && refreshToken) {
    await revokeRefreshToken(refreshToken);
  }

  sendSuccess(res, { message: 'Đăng xuất thành công' });
});

export default {
  register,
  login,
  refresh,
  logout,
  me,
  requestPasswordReset,
  resetPassword,
};
