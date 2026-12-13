import bcrypt from 'bcryptjs';
import { assertLocalDatabase } from './localDbGuard';

// Local admin account for development. Its password is in this file, so the guard runs BEFORE Prisma
// is imported: on the live database this would hand the shop to anyone who has read the repository.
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
      create: { email, passwordHash, fullName: 'Petshop Admin', role: 'admin' },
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
