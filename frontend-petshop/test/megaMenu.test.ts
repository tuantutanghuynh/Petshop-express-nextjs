// [Giai đoạn 9 — Frontend Test: Cây danh mục, Mega Menu, Hero & Settings] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử đơn vị cho các hàm xử lý cấu hình Mega Menu (`parseMegaMenu`, `megaMenuKey`, `MAX_MENU_BRANDS`).
 *
 * Bối cảnh và mục đích:
 * - Banner và danh sách thương hiệu nổi bật của menu Chó / Mèo được quản trị viên cấu hình tại
 *   `/admin/cau-hinh` và lưu dưới dạng chuỗi JSON.
 * - Dù dữ liệu lưu trong database có bị thiếu, sai cú pháp JSON, hay chứa ảnh không dùng HTTPS /
 *   đường dẫn độc hại (`javascript:...`), hàm phân tích vẫn phải lọc bỏ phần nguy hiểm, giữ lại
 *   dữ liệu hợp lệ và không bao giờ làm vỡ giao diện thanh điều hướng.
 */
import { describe, expect, it } from 'vitest';
import { MAX_MENU_BRANDS, megaMenuKey, parseMegaMenu } from '../lib/megaMenu';

// Nhóm kiểm thử việc phân tích, chuẩn hóa và lọc dữ liệu an toàn cho cấu hình Mega Menu.
describe('parseMegaMenu', () => {
  // Đầu vào: chuỗi JSON hợp lệ gồm banner (ảnh HTTPS, tiêu đề, link nội bộ) và 2 thương hiệu
  // (một tên có khoảng trắng thừa đầu/cuối kèm logo, một thương hiệu không có logo).
  // Hành động: gọi `parseMegaMenu`.
  // Kết quả mong đợi: giữ nguyên banner, cắt khoảng trắng thừa ở tên thương hiệu và điền `logo: null` khi thiếu logo.
  it('reads a banner and brands', () => {
    const raw = JSON.stringify({
      banner: {
        image: 'https://res.cloudinary.com/x/b.jpg',
        title: 'Mua sắm cho cún',
        href: '/danh-muc/cho',
      },
      brands: [
        { name: ' Royal Canin ', logo: 'https://res.cloudinary.com/x/rc.png' },
        { name: 'Pedigree' },
      ],
    });

    expect(parseMegaMenu(raw)).toEqual({
      banner: {
        image: 'https://res.cloudinary.com/x/b.jpg',
        title: 'Mua sắm cho cún',
        href: '/danh-muc/cho',
      },
      brands: [
        { name: 'Royal Canin', logo: 'https://res.cloudinary.com/x/rc.png' },
        { name: 'Pedigree', logo: null },
      ],
    });
  });

  // Đầu vào: giá trị `undefined`, chuỗi JSON hỏng cú pháp (`'{oops'`), hoặc mảng JSON (`'[]'`) thay vì object.
  // Hành động: gọi `parseMegaMenu`.
  // Kết quả mong đợi: rơi về trạng thái mặc định an toàn `{ banner: null, brands: [] }`, không ném ngoại lệ.
  it('falls back to nothing for missing or malformed values', () => {
    expect(parseMegaMenu(undefined)).toEqual({ banner: null, brands: [] });
    expect(parseMegaMenu('{oops')).toEqual({ banner: null, brands: [] });
    expect(parseMegaMenu('[]')).toEqual({ banner: null, brands: [] });
  });

  // Đầu vào: JSON pha trộn các phần không an toàn/không hợp lệ:
  // - banner dùng ảnh `http://` không mã hóa → bị loại toàn bộ banner.
  // - thương hiệu tên rỗng hoặc dài quá 60 ký tự → bị bỏ qua.
  // - thương hiệu có tên hợp lệ (`'A'`) nhưng logo dùng `javascript:` → giữ thương hiệu, xóa logo về `null`.
  // - banner có ảnh HTTPS hợp lệ nhưng `href` dùng `javascript:` → giữ banner, xóa `href` về `null`.
  // Hành động: gọi `parseMegaMenu` cho cả hai trường hợp.
  // Kết quả mong đợi: chỉ loại bỏ phần không an toàn và giữ nguyên những dữ liệu hợp lệ còn lại.
  it('drops unsafe parts but keeps the rest', () => {
    const raw = JSON.stringify({
      banner: { image: 'http://insecure/b.jpg', href: '/x' },
      brands: [
        { name: '', logo: 'https://a/l.png' },
        { name: 'A', logo: 'javascript:alert(1)' },
        { name: 'x'.repeat(61) },
      ],
    });

    expect(parseMegaMenu(raw)).toEqual({
      banner: null,
      brands: [{ name: 'A', logo: null }],
    });

    const badHref = parseMegaMenu(
      JSON.stringify({
        banner: { image: 'https://a/b.jpg', href: 'javascript:alert(1)' },
      }),
    );
    expect(badHref.banner?.href).toBeNull();
  });

  // Đầu vào: danh sách chứa 12 thương hiệu (nhiều hơn giới hạn `MAX_MENU_BRANDS`).
  // Hành động: gọi `parseMegaMenu`.
  // Kết quả mong đợi: mảng `brands` trả về bị cắt gọn còn đúng `MAX_MENU_BRANDS` phần tử.
  it(`keeps at most ${MAX_MENU_BRANDS} brands`, () => {
    const raw = JSON.stringify({
      brands: Array.from({ length: 12 }, (_, i) => ({ name: `B${i}` })),
    });

    expect(parseMegaMenu(raw).brands).toHaveLength(MAX_MENU_BRANDS);
  });

  // Đầu vào: slug loài thú cưng `'cho'`.
  // Hành động: gọi `megaMenuKey('cho')`.
  // Kết quả mong đợi: trả về khóa cấu hình chuẩn `'mega_menu_cho'`.
  it('names the setting after the species slug', () => {
    expect(megaMenuKey('cho')).toBe('mega_menu_cho');
  });
});
