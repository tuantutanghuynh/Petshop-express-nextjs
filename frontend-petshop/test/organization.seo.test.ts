// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho dữ liệu cấu trúc SEO Organization (JSON-LD) và tài nguyên logo thương hiệu.
 *
 * Mục đích:
 * - Đảm bảo schema `Organization` trên trang chủ sinh đúng tên thương hiệu, URL và đường dẫn
 *   logo thật theo bộ nhận diện thương hiệu (brand guide v1.0).
 * - Đảm bảo các trường tùy chọn (`sameAs`, `contactPoint`) chỉ xuất hiện khi đã cấu hình.
 * - Đảm bảo mọi file logo khai báo trong `BRAND_LOGO` đều thực sự tồn tại trong thư mục `public/`
 *   để tránh lỗi ảnh vỡ hoặc liên kết logo hỏng trên công cụ tìm kiếm.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND_LOGO } from '../lib/brand';
import { organizationJsonLd } from '../lib/seo/structuredData';

// Domain gốc giả lập dùng làm cơ sở sinh các đường dẫn tuyệt đối trong JSON-LD
const BASE = 'https://example.vn';

// Nhóm kiểm thử hàm sinh dữ liệu cấu trúc Organization JSON-LD cho SEO trang chủ
describe('organizationJsonLd', () => {
  // Đầu vào: domain gốc cùng danh sách mạng xã hội rỗng và số điện thoại rỗng
  // Hành động: gọi `organizationJsonLd`
  // Kết quả mong đợi: trả về object schema.org đầy đủ thông tin thương hiệu, logo icon trỏ đúng domain
  // và không sinh thừa trường `sameAs` hay `contactPoint`
  it('names the brand and points to the icon logo on the configured domain', () => {
    expect(organizationJsonLd(BASE, { socialLinks: [], phone: '' })).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': `${BASE}/#organization`,
      name: 'Woofle & Meowcaron',
      alternateName: 'Siêu thị của chó mèo',
      url: BASE,
      logo: `${BASE}/brand/logo-icon-512.png`,
      description: expect.any(String),
    });
  });

  // Đầu vào: có cấu hình đường dẫn mạng xã hội và số điện thoại liên hệ
  // Hành động: gọi `organizationJsonLd`
  // Kết quả mong đợi: bổ sung thêm trường `sameAs` và `contactPoint` (loại `customer service`)
  it('adds sameAs and a contact point only when they exist', () => {
    const ld = organizationJsonLd(BASE, {
      socialLinks: ['https://facebook.com/x'],
      phone: '0900000000',
    });
    expect(ld.sameAs).toEqual(['https://facebook.com/x']);
    expect(ld.contactPoint).toMatchObject({
      telephone: '0900000000',
      contactType: 'customer service',
    });
  });
});

// Nhóm kiểm thử tính tồn tại vật lý của các tệp logo thương hiệu trong thư mục `public/`
describe('brand files', () => {
  // Đầu vào: từng cặp (tên khóa, đường dẫn tương đối) trong hằng số `BRAND_LOGO`
  // Hành động: kiểm tra file có tồn tại trên ổ đĩa tại `public/<path>` bằng `existsSync`
  // Kết quả mong đợi: tất cả các file logo đều tồn tại (`true`)
  it.each(Object.entries(BRAND_LOGO))('%s exists in public/', (_name, path) => {
    expect(existsSync(join(__dirname, '..', 'public', path))).toBe(true);
  });
});
