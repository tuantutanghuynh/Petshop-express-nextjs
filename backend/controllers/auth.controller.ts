import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { siteUrl } from '../config/env';
import { sendPasswordReset } from '../services/email.service';
import prisma from '../services/prisma';
import { signAccessToken } from '../services/jwt.service';
import { issueRefreshToken, lockUser, rotateRefreshToken, revokeRefreshToken } from '../services/token.service';
import asyncHandler from '../utils/asyncHandler';
import ApiError from '../utils/ApiError';
import { sendSuccess } from '../utils/ApiResponse';
import { logger } from '../utils/logger';

// The cost of every stored hash. An unknown address is compared against a throwaway hash of the same
// cost, so the login takes as long as for a known one and timing does not tell them apart.
const BCRYPT_COST = 10;
const NO_USER_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_COST);

export const register = asyncHandler(async (req: Request, res: Response) => {
  const { email, password, fullName } = req.body;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new ApiError(409, 'EMAIL_TAKEN', 'Email này đã được đăng ký');
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  // Account and session together: an account left behind by a failed sign-up would answer "email
  // already registered" when the visitor tries again.
  const { user, refreshToken } = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({ data: { email, passwordHash, fullName, role: 'customer' } });
    return { user: created, refreshToken: await issueRefreshToken(created.id, tx) };
  });
  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  sendSuccess(res, {
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
    accessToken,
    refreshToken,
  }, null, 201);
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  const match = await bcrypt.compare(password, user?.passwordHash ?? NO_USER_HASH);
  if (!user || !match) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  const refreshToken = await issueRefreshToken(user.id);
  sendSuccess(res, {
    user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
    accessToken,
    refreshToken,
  });
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  if (!refreshToken) throw new ApiError(401, 'NO_REFRESH_TOKEN', 'Refresh token không được cung cấp');

  const rotated = await rotateRefreshToken(refreshToken);
  if (!rotated) {
    throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token không hợp lệ, bị thu hồi hoặc hết hạn');
  }

  const user = await prisma.user.findUnique({ where: { id: rotated.userId } });
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');

  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  sendSuccess(res, { accessToken, refreshToken: rotated.rawToken });
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  // authenticate gán req.user = { id, role } chứ không giữ nguyên payload JWT, nên phải đọc
  // .id. Đọc .sub thì luôn nhận undefined và Prisma ném lỗi -> endpoint 500 với mọi token.
  if (!req.user) throw new ApiError(401, 'UNAUTHENTICATED', 'Chưa đăng nhập');
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');
  sendSuccess(res, { id: user.id, email: user.email, fullName: user.fullName, role: user.role });
});

// One answer for every email, registered or not. Answering "check the logs" for known emails and
// something else for unknown ones let anyone test which addresses have an account here.
const RESET_REQUESTED_MESSAGE = 'Nếu email tồn tại, link reset sẽ được gửi.';

export const requestPasswordReset = asyncHandler(async (req: Request, res: Response) => {
  const { email } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    return sendSuccess(res, { message: RESET_REQUESTED_MESSAGE });
  }
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  // Replaced as one step: an account has one working link, the newest, also when the button was
  // pressed several times at once.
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
  // Sent without waiting: if the answer waited for SMTP, a known address would answer measurably
  // slower than an unknown one, and timing alone would reveal who has an account. A failure is
  // logged by error name only — the link is password-equivalent and must not reach the logs.
  const resetLink = `${siteUrl}/dat-lai-mat-khau?token=${token}&email=${encodeURIComponent(email)}`;
  void sendPasswordReset(email, resetLink).catch((err: unknown) => {
    logger.error({ errorName: err instanceof Error ? err.name : 'unknown error' }, 'password reset email failed');
  });
  sendSuccess(res, { message: RESET_REQUESTED_MESSAGE });
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const { email, token, newPassword } = req.body;
  const user = await prisma.user.findUnique({ where: { email } });
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const resetToken = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  // One answer for an unknown address and for a wrong token, or this endpoint would tell which
  // addresses have an account. ("Expired" below needs a real token, so it reveals nothing.)
  if (!user || !resetToken || resetToken.userId !== user.id) {
    throw new ApiError(400, 'INVALID_TOKEN', 'Token reset không hợp lệ');
  }
  if (new Date() > resetToken.expiresAt) {
    throw new ApiError(400, 'EXPIRED_TOKEN', 'Token reset đã hết hạn');
  }
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);

  // Spend the token and change the password in one transaction, and only if THIS request is the
  // one that deleted the token. The lookup above is a snapshot: five concurrent submits of the same
  // link all found the token, all changed the password, and all but one then crashed with a 500 on
  // `delete` because the row was already gone. A token is single-use, so losing the race is the
  // same as presenting an already-used token.
  // The user is locked first, like in requestPasswordReset: taking the token first deadlocked with it.
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    const { count } = await tx.passwordResetToken.deleteMany({ where: { id: resetToken.id } });
    if (count !== 1) throw new ApiError(400, 'INVALID_TOKEN', 'Token reset không hợp lệ');
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    // A reset is often how an owner takes back a stolen account: every refresh token issued before
    // it stops working, so all other devices must sign in again with the new password.
    await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  });

  sendSuccess(res, { message: 'Mật khẩu đã được đặt lại thành công' });
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  // Anything that is not a token is ignored: logging out must always succeed.
  if (typeof refreshToken === 'string' && refreshToken) {
    await revokeRefreshToken(refreshToken);
  }
  sendSuccess(res, { message: 'Đăng xuất thành công' });
});

export default { register, login, refresh, logout, me, requestPasswordReset, resetPassword };
