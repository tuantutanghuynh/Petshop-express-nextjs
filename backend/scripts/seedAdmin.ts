// [Giai đoạn 2 — Backend: Xác thực (Auth), JWT, Refresh Rotation & Email | Bước 9/10] Xem: docs/REBUILD_INDEX.md
// Script tạo tài khoản admin cục bộ phục vụ phát triển ở môi trường local.

import bcrypt from 'bcryptjs';
import { assertLocalDatabase } from './localDbGuard';

// Mật khẩu nằm cứng trong file này nên bắt buộc kiểm tra assertLocalDatabase TRƯỚC khi
// import Prisma, tránh vô tình tạo tài khoản admin công khai trên database production.
async function main(): Promise<void> {
  await import('dotenv/config');
  assertLocalDatabase(process.env.DATABASE_URL);

  const { default: prisma } = await import('../services/prisma');

  try {
    const email = 'admin@miniecom.local';
    const passwordHash = await bcrypt.hash('admin123456', 10);
    const admin = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        passwordHash,
        fullName: 'Petshop Admin',
        role: 'admin',
      },
    });
    console.log('Admin sẵn sàng:', admin.email);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
