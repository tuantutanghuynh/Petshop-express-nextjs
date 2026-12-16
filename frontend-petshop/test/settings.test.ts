// [Giai đoạn 9 — Frontend Test: Cây danh mục, Mega Menu, Hero & Settings] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra các hàm đọc và lọc dữ liệu cấu hình trang chủ do chủ shop chỉnh sửa (`/admin/cau-hinh`).
 *
 * Mục tiêu kiểm thử:
 * Dù chủ shop có lưu dữ liệu lỗi, bỏ trống hay cấu hình sai định dạng trong trang quản trị,
 * trang bán hàng công khai vẫn phải an toàn: không hiển thị link hỏng/XSS, không dùng ảnh
 * thiếu HTTPS, và không hiện khuyến mãi ngoài khung thời gian hiệu lực (theo giờ Việt Nam).
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CATEGORY_CIRCLES,
  MAX_CATEGORY_CIRCLES,
  parseCategoryCircles,
} from '../lib/categoryCircles';
import {
  isWithinDates,
  parseAnnouncements,
  parseCategoryImages,
  zaloHref,
} from '../lib/settings';
import { parsePromo } from '../lib/storefront';

// Nhóm test kiểm tra hàm đọc danh sách dòng thông báo trên thanh đầu trang (announcement bar)
describe('parseAnnouncements', () => {
  // Đầu vào: chuỗi JSON gồm 5 phần tử trong đó có 1 chuỗi toàn khoảng trắng
  // Hành động: gọi parseAnnouncements
  // Kết quả: bỏ qua dòng rỗng và chỉ lấy tối đa 3 dòng thông báo hợp lệ đầu tiên
  it('reads up to three non-empty lines', () => {
    expect(
      parseAnnouncements(
        JSON.stringify(['Giảm 10% pate', ' ', 'Freeship nội thành', 'Thứ tư', 'Thứ năm']),
      ),
    ).toEqual(['Giảm 10% pate', 'Freeship nội thành', 'Thứ tư']);
  });

  // Đầu vào: dữ liệu chưa lưu, JSON sai cú pháp, mảng rỗng hoặc mảng không phải chuỗi
  // Hành động: gọi parseAnnouncements
  // Kết quả: trả về null để giao diện tự quay về thông báo mặc định
  it('returns null (use the defaults) when nothing usable was saved', () => {
    expect(parseAnnouncements(undefined)).toBeNull();
    expect(parseAnnouncements('not json')).toBeNull();
    expect(parseAnnouncements('[]')).toBeNull();
    expect(parseAnnouncements('[1, 2]')).toBeNull();
  });
});

// Nhóm test kiểm tra logic so sánh thời gian hiệu lực theo trọn ngày giờ Việt Nam (UTC+7)
describe('isWithinDates (Vietnam time, whole days)', () => {
  // Helper tạo đối tượng Date từ mốc ISO UTC cho ngắn gọn
  const at = (iso: string) => new Date(iso);

  // Đầu vào: khuyến mãi chạy từ 2026-10-20 đến hết 2026-10-31 cùng 4 mốc giờ ranh giới UTC
  // Hành động: kiểm tra tại 23:59 ngày 19, 00:00 ngày 20, 23:59 ngày 31 và 00:00 ngày 1 tháng sau (giờ VN)
  // Kết quả: chỉ có hiệu lực từ đúng 00:00 ngày bắt đầu đến hết 23:59 ngày kết thúc theo giờ VN
  it('is active from 00:00 of the start day to 23:59 of the end day, Vietnam time', () => {
    const promo = { startsAt: '2026-10-20', endsAt: '2026-10-31' };
    // 16:59 UTC ngày 19 = 23:59 giờ VN ngày 19 (chưa bắt đầu)
    expect(isWithinDates(promo, at('2026-10-19T16:59:00Z'))).toBe(false);
    // 17:00 UTC ngày 19 = 00:00 giờ VN ngày 20 (bắt đầu có hiệu lực)
    expect(isWithinDates(promo, at('2026-10-19T17:00:00Z'))).toBe(true);
    // 16:59 UTC ngày 31 = 23:59 giờ VN ngày 31 (vẫn còn hiệu lực)
    expect(isWithinDates(promo, at('2026-10-31T16:59:00Z'))).toBe(true);
    // 17:00 UTC ngày 31 = 00:00 giờ VN ngày 01/11 (đã hết hạn)
    expect(isWithinDates(promo, at('2026-10-31T17:00:00Z'))).toBe(false);
  });

  // Đầu vào: thiếu cả 2 ngày, chỉ có ngày kết thúc, hoặc ngày sai định dạng ('soon')
  // Hành động: gọi isWithinDates
  // Kết quả: coi ngày thiếu hoặc sai định dạng như không giới hạn nên vẫn trả về true
  it('treats a missing date as open-ended and a malformed one as no date', () => {
    expect(isWithinDates({}, at('2030-01-01T00:00:00Z'))).toBe(true);
    expect(isWithinDates({ endsAt: '2026-10-31' }, at('2026-01-01T00:00:00Z'))).toBe(true);
    expect(isWithinDates({ startsAt: 'soon' }, at('2026-01-01T00:00:00Z'))).toBe(true);
  });
});

// Nhóm test kiểm tra hàm đọc banner khuyến mãi kết hợp công tắc bật/tắt và khung ngày hiệu lực
describe('parsePromo with on/off switch and dates', () => {
  // Dữ liệu khuyến mãi hợp lệ mẫu và mốc thời gian hiện tại (25/10/2026)
  const base = { title: 'Pate -20%', href: '/danh-muc/pate' };
  const now = new Date('2026-10-25T05:00:00Z');

  // Đầu vào: khuyến mãi có `enabled: false` so với `enabled: true`
  // Hành động: gọi parsePromo
  // Kết quả: trả về null khi tắt và trả về object khuyến mãi khi bật
  it('hides a switched-off promotion', () => {
    expect(parsePromo(JSON.stringify({ ...base, enabled: false }), now)).toBeNull();
    expect(parsePromo(JSON.stringify({ ...base, enabled: true }), now)).toMatchObject(base);
  });

  // Đầu vào: khuyến mãi chưa tới ngày mở, đã quá hạn, hoặc nằm đúng trong khung ngày
  // Hành động: gọi parsePromo tại thời điểm `now`
  // Kết quả: ẩn khuyến mãi (trả null) nếu ngoài khung ngày và hiển thị bình thường nếu đang trong hạn
  it('hides a promotion outside its dates', () => {
    expect(parsePromo(JSON.stringify({ ...base, startsAt: '2026-11-01' }), now)).toBeNull();
    expect(parsePromo(JSON.stringify({ ...base, endsAt: '2026-10-24' }), now)).toBeNull();
    expect(
      parsePromo(JSON.stringify({ ...base, startsAt: '2026-10-20', endsAt: '2026-10-31' }), now),
    ).toMatchObject(base);
  });
});

// Nhóm test kiểm tra hàm lọc bản đồ ảnh danh mục theo slug
describe('parseCategoryImages', () => {
  // Đầu vào: JSON trộn lẫn ảnh HTTPS hợp lệ, ảnh HTTP không an toàn và slug sai định dạng; cùng giá trị rỗng/mảng
  // Hành động: gọi parseCategoryImages
  // Kết quả: chỉ giữ lại mục có slug hợp lệ + ảnh HTTPS, trả về `{}` khi dữ liệu không hợp lệ
  it('keeps https images keyed by category slug', () => {
    expect(
      parseCategoryImages(
        JSON.stringify({
          pate: 'https://res.cloudinary.com/x/pate.jpg',
          meo: 'http://plain.example/x.jpg',
          'Bad Slug': 'https://a/b.jpg',
        }),
      ),
    ).toEqual({
      pate: 'https://res.cloudinary.com/x/pate.jpg',
    });
    expect(parseCategoryImages(undefined)).toEqual({});
    expect(parseCategoryImages('[1]')).toEqual({});
  });
});

// Nhóm test kiểm tra các vòng tròn "Tìm theo phân loại" trên trang chủ (cấu hình tại /admin/cau-hinh).
// Khi chủ shop chưa lưu danh sách mới, hệ thống hiển thị 6 vòng tròn mặc định theo wireframe
// (Mèo, Chó, Thức ăn, Pate, Phụ kiện, Sức khoẻ) và kế thừa ảnh cũ đã tải lên cho từng danh mục.
describe('parseCategoryCircles', () => {
  // Đầu vào: chưa có danh sách vòng tròn đã lưu (`undefined`), có ảnh cũ của danh mục `cho`
  // Hành động: gọi parseCategoryCircles
  // Kết quả: trả về đủ 6 vòng tròn mặc định, giữ ảnh cũ của Chó, để null với Mèo và mọi link đều bắt đầu bằng `/danh-muc/`
  it('shows the six wireframe circles until a list is saved', () => {
    const circles = parseCategoryCircles(undefined, {
      cho: 'https://res.cloudinary.com/x/cho.jpg',
    });
    expect(circles.map((c) => c.label)).toEqual([
      'Mèo',
      'Chó',
      'Thức ăn',
      'Pate',
      'Phụ kiện',
      'Sức khoẻ',
    ]);
    expect(circles.find((c) => c.label === 'Chó')).toEqual({
      label: 'Chó',
      href: '/danh-muc/cho',
      image: 'https://res.cloudinary.com/x/cho.jpg',
    });
    expect(circles.find((c) => c.label === 'Mèo')?.image).toBeNull();
    expect(DEFAULT_CATEGORY_CIRCLES.every((c) => c.href.startsWith('/danh-muc/'))).toBe(true);
  });

  // Đầu vào: JSON chứa xen kẽ dòng hợp lệ, dòng thiếu link, link javascript:, nhãn rỗng/quá 40 ký tự và ảnh HTTP
  // Hành động: gọi parseCategoryCircles
  // Kết quả: cắt khoảng trắng nhãn hợp lệ, loại bỏ các dòng hỏng và chuyển ảnh HTTP về `null`
  it('reads a saved list and drops unusable rows', () => {
    const raw = JSON.stringify([
      { label: ' Pate ', href: '/danh-muc/pate-cho-meo', image: 'https://res.cloudinary.com/x/p.jpg' },
      { label: 'No link' },
      { label: 'Bad', href: 'javascript:alert(1)' },
      { label: '', href: '/x' },
      { label: 'x'.repeat(41), href: '/x' },
      { label: 'Http image', href: '/x', image: 'http://a/b.jpg' },
    ]);
    expect(parseCategoryCircles(raw, {})).toEqual([
      { label: 'Pate', href: '/danh-muc/pate-cho-meo', image: 'https://res.cloudinary.com/x/p.jpg' },
      { label: 'Http image', href: '/x', image: null },
    ]);
  });

  // Đầu vào: danh sách 12 vòng tròn (vượt giới hạn), mảng rỗng `[]` và JSON lỗi cú pháp
  // Hành động: gọi parseCategoryCircles
  // Kết quả: cắt còn tối đa MAX_CATEGORY_CIRCLES và quay về 6 vòng tròn mặc định khi dữ liệu rỗng/hỏng
  it(`keeps at most ${MAX_CATEGORY_CIRCLES} and falls back to the defaults when nothing usable is saved`, () => {
    const many = JSON.stringify(
      Array.from({ length: 12 }, (_, i) => ({ label: `C${i}`, href: `/c${i}` })),
    );
    expect(parseCategoryCircles(many, {})).toHaveLength(MAX_CATEGORY_CIRCLES);
    expect(parseCategoryCircles('[]', {})).toHaveLength(6);
    expect(parseCategoryCircles('{oops', {})).toHaveLength(6);
  });
});

// Nhóm test kiểm tra hàm chuẩn hoá đường dẫn liên hệ Zalo từ số điện thoại hoặc link sẵn có
describe('zaloHref', () => {
  // Đầu vào: số điện thoại có khoảng trắng và một liên kết Zalo HTTPS hợp lệ
  // Hành động: gọi zaloHref
  // Kết quả: chuyển số điện thoại thành `https://zalo.me/<số>` và giữ nguyên link HTTPS
  it('turns a phone number into a zalo.me link and keeps an https link', () => {
    expect(zaloHref('0901 234 567')).toBe('https://zalo.me/0901234567');
    expect(zaloHref('https://zalo.me/g/abcdef')).toBe('https://zalo.me/g/abcdef');
  });

  // Đầu vào: giá trị rỗng, chữ thường không phải số điện thoại, hoặc link HTTP không an toàn
  // Hành động: gọi zaloHref
  // Kết quả: trả về null để ẩn nút Zalo thay vì hiển thị liên kết hỏng
  it('ignores anything else', () => {
    expect(zaloHref(undefined)).toBeNull();
    expect(zaloHref('zalo shop')).toBeNull();
    expect(zaloHref('http://zalo.me/1')).toBeNull();
  });
});
