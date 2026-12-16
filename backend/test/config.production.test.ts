// [Giai đoạn 1 — Backend Test: Khung Express, Config, Logging & Rate Limit] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử hàm kiểm tra biến môi trường bắt buộc khi chạy production (`assertProductionConfig`).
 *
 * Mục đích:
 * - Ở production, hệ thống bắt buộc phải gửi được email đặt lại mật khẩu (nếu không, tính năng
 *   "quên mật khẩu" sẽ im lặng không hoạt động) và phải có đủ các biến nền tảng để tránh server
 *   khởi động thành công nhưng lỗi âm thầm khi phục vụ request.
 * - Khi thiếu biến, server phải dừng ngay lúc khởi động và báo rõ TÊN các biến bị thiếu, nhưng
 *   tuyệt đối không bao giờ in ra GIÁ TRỊ bí mật của các biến đã cấu hình.
 * - Ở ngoài môi trường production (như development), không bắt buộc các biến này.
 */
import { describe, expect, it } from 'vitest';
import { assertProductionConfig } from '../config/env';

// Bộ biến môi trường production đầy đủ và hợp lệ dùng làm mẫu chuẩn cho các kịch bản test.
const FULL = {
  NODE_ENV: 'production',
  PUBLIC_SITE_URL: 'https://shop.example',
  SMTP_HOST: 'smtp.example',
  SMTP_USER: 'shop@example.com',
  SMTP_PASS: 's3cr3t-value',
  MAIL_FROM: 'Siêu thị của chó mèo <shop@example.com>',
  DATABASE_URL: 'postgresql://u:p@db.example:6543/postgres',
  JWT_ACCESS_SECRET: 'jwt-secret-value-of-at-least-32-characters',
  INTERNAL_API_SECRET: 'internal-secret-value-of-at-least-32-characters',
  FRONTEND_URLS: 'https://shop.example',
  CLOUDINARY_CLOUD_NAME: 'shop',
  CLOUDINARY_API_KEY: '123',
  CLOUDINARY_API_SECRET: 'cloudinary-secret-value',
};

// Nhóm test hành vi cơ bản của assertProductionConfig (báo đủ tên biến, không lộ secret, chấp nhận cấu hình đủ và dev).
describe('assertProductionConfig', () => {
  // Đầu vào: NODE_ENV=production nhưng thiếu toàn bộ biến cấu hình
  // → gọi assertProductionConfig → ném lỗi liệt kê rõ từng biến bắt buộc bị thiếu.
  it('names every missing variable in production', () => {
    expect(() => assertProductionConfig({ NODE_ENV: 'production' })).toThrow(
      /PUBLIC_SITE_URL.*SMTP_HOST.*SMTP_USER.*SMTP_PASS.*MAIL_FROM/,
    );
  });

  // Đầu vào: cấu hình production đầy đủ nhưng xóa đi SMTP_HOST (vẫn giữ SMTP_PASS bí mật)
  // → gọi assertProductionConfig → báo lỗi tên biến thiếu (SMTP_HOST) và không làm rò rỉ giá trị SMTP_PASS.
  it('never prints the values of the variables that are set', () => {
    const { SMTP_HOST: _host, ...missingHost } = FULL;
    expect(() => assertProductionConfig(missingHost)).toThrow(/SMTP_HOST/);

    // Bắt trực tiếp đối tượng lỗi để kiểm tra chuỗi lỗi không chứa giá trị bí mật
    try {
      assertProductionConfig(missingHost);
    } catch (err) {
      expect(String(err)).not.toContain('s3cr3t-value');
    }
  });

  // Đầu vào: cấu hình production đầy đủ (FULL)
  // → gọi assertProductionConfig → không ném lỗi.
  it('accepts a complete production configuration', () => {
    expect(() => assertProductionConfig(FULL)).not.toThrow();
  });

  // Đầu vào: NODE_ENV=development và không có biến nào khác
  // → gọi assertProductionConfig → không ném lỗi vì không phải môi trường production.
  it('requires nothing outside production', () => {
    expect(() => assertProductionConfig({ NODE_ENV: 'development' })).not.toThrow();
  });
});

// Nhóm test các biến nếu thiếu sẽ khiến server vẫn khởi động được nhưng lỗi âm thầm ở từng request:
// - Thiếu INTERNAL_API_SECRET: mọi khách truy cập đi qua Next.js dùng chung MỘT bucket rate-limit (dính 429 chỉ sau vài phút).
// - Thiếu JWT_ACCESS_SECRET: mọi yêu cầu đăng nhập trả lỗi 500.
// - Thiếu FRONTEND_URLS: CORS chỉ cho phép localhost.
// - Thiếu Cloudinary: mọi yêu cầu tải ảnh lên trả lỗi 500.
describe('assertProductionConfig — settings that fail quietly', () => {
  // Đầu vào: cấu hình FULL nhưng lần lượt xóa từng biến quan trọng một
  // → gọi assertProductionConfig → từ chối khởi động và ném lỗi nhắc đúng tên biến bị thiếu.
  it.each([
    'DATABASE_URL',
    'JWT_ACCESS_SECRET',
    'INTERNAL_API_SECRET',
    'FRONTEND_URLS',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ])('refuses to start without %s', (name) => {
    const env: NodeJS.ProcessEnv = { ...FULL };
    delete env[name];
    expect(() => assertProductionConfig(env)).toThrow(new RegExp(name));
  });
});
