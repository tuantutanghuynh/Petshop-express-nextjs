// [Giai đoạn 9 — Frontend Test: Cây danh mục, Mega Menu, Hero & Settings] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import {
  HERO_SLIDES_KEY,
  MAX_HERO_SLIDES,
  legacyHero,
  nextIndex,
  parseHeroSlides,
} from '../lib/heroSlides';

/**
 * Kiểm thử logic phân tích và điều hướng các slide banner trang chủ (Hero Slides - spec 2026-10-21).
 * Các slide được chỉnh sửa tại `/admin/cau-hinh` và lưu dưới dạng chuỗi JSON trong cấu hình hệ thống.
 * Dù dữ liệu lưu trữ bị lỗi, trống hay sai định dạng, trang chủ luôn phải hiển thị ít nhất
 * một slide an toàn và vẫn tương thích ngược với cấu hình hero đơn cũ cho tới khi chủ shop lưu danh sách mới.
 */

// Mốc thời gian cố định dùng để kiểm tra điều kiện lịch chạy (startsAt / endsAt) của từng slide
const now = new Date('2026-10-21T05:00:00Z');

// Hàm tiện ích đóng gói mảng slide thành object cấu hình có key HERO_SLIDES_KEY dạng chuỗi JSON
const slides = (list: unknown[]) => ({ [HERO_SLIDES_KEY]: JSON.stringify(list) });

// Nhóm kịch bản kiểm thử đọc, lọc và chuẩn hóa danh sách hero slides từ cấu hình
describe('parseHeroSlides', () => {
  // Bối cảnh: Chủ shop chưa lưu danh sách slide mới (hoặc lưu chuỗi rỗng), chỉ có tiêu đề hero cũ.
  // Hành động: Gọi parseHeroSlides với cấu hình chỉ có homepage_hero_title và cấu hình HERO_SLIDES_KEY rỗng.
  // Kết quả: Giữ nguyên hoạt động của hero đơn cũ kèm nút mặc định "Mua ngay" -> "/san-pham",
  //          hoặc dùng tiêu đề mặc định của legacyHero nếu chuỗi rỗng.
  it('uses the old single hero until a slide list is saved', () => {
    const out = parseHeroSlides({ homepage_hero_title: 'Cũ' }, now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      title: 'Cũ',
      ctaLabel: 'Mua ngay',
      ctaHref: '/san-pham',
    });
    expect(parseHeroSlides({ [HERO_SLIDES_KEY]: '' }, now)[0].title).toBe(
      legacyHero({}).title,
    );
  });

  // Bối cảnh: Có 2 slide đã lưu: slide 1 đầy đủ nút chính, nút phụ và ảnh Cloudinary hợp lệ;
  //           slide 2 chứa link độc hại `javascript:alert(1)` ở nút chính và nút phụ bị thiếu link.
  // Hành động: Gọi parseHeroSlides với danh sách 2 slide này.
  // Kết quả: Giữ đúng thứ tự; slide 1 giữ nguyên toàn bộ trường hợp lệ;
  //          slide 2 tự động rơi về nút chính an toàn mặc định ("Mua ngay" -> "/san-pham") và bỏ nút phụ thiếu link.
  it('reads saved slides in order, with safe defaults for the main button', () => {
    const out = parseHeroSlides(
      slides([
        {
          title: 'Một',
          accent: 'nhấn',
          ctaLabel: 'Xem',
          ctaHref: '/danh-muc/cho',
          cta2Label: 'Tư vấn',
          cta2Href: '/tu-van-bao-gia',
          image: 'https://res.cloudinary.com/x/a.jpg',
        },
        {
          title: 'Hai',
          ctaLabel: 'Xem',
          ctaHref: 'javascript:alert(1)',
          cta2Label: 'Thiếu link',
        },
      ]),
      now,
    );

    expect(out.map((s) => s.title)).toEqual(['Một', 'Hai']);
    expect(out[0]).toMatchObject({
      ctaLabel: 'Xem',
      ctaHref: '/danh-muc/cho',
      cta2: { label: 'Tư vấn', href: '/tu-van-bao-gia' },
      image: 'https://res.cloudinary.com/x/a.jpg',
    });
    expect(out[1]).toMatchObject({
      ctaLabel: 'Mua ngay',
      ctaHref: '/san-pham',
      cta2: null,
      image: null,
      badge: '',
    });
  });

  // Bối cảnh: Danh sách chứa slide bị tắt (enabled: false), slide trống tiêu đề, slide chưa tới ngày chạy,
  //           slide đã hết hạn và 1 slide đang trong khung ngày chạy (2026-10-21).
  // Hành động: Gọi parseHeroSlides tại mốc thời gian `now` (2026-10-21).
  // Kết quả: Loại bỏ toàn bộ slide không hợp lệ, chỉ giữ lại duy nhất slide "Đang chạy".
  it('hides disabled, untitled and out-of-date slides', () => {
    const out = parseHeroSlides(
      slides([
        { title: 'Tắt', enabled: false },
        { title: '' },
        { title: 'Chưa tới', startsAt: '2026-11-01' },
        { title: 'Hết hạn', endsAt: '2026-10-20' },
        { title: 'Đang chạy', startsAt: '2026-10-21', endsAt: '2026-10-21' },
      ]),
      now,
    );
    expect(out.map((s) => s.title)).toEqual(['Đang chạy']);
  });

  // Bối cảnh: Tất cả slide đã lưu đều bị tắt, hoặc chuỗi JSON trong cấu hình bị lỗi cú pháp ("{oops").
  // Hành động: Gọi parseHeroSlides cho cả 2 trường hợp.
  // Kết quả: Rơi về danh sách gồm 1 slide mặc định từ legacyHero({}) để trang chủ không bị trống.
  it('falls back to the default hero when nothing saved is visible', () => {
    expect(parseHeroSlides(slides([{ title: 'Tắt', enabled: false }]), now)).toEqual([
      legacyHero({}),
    ]);
    expect(parseHeroSlides({ [HERO_SLIDES_KEY]: '{oops' }, now)).toEqual([
      legacyHero({}),
    ]);
  });

  // Bối cảnh: Cấu hình có tới 9 slide (vượt mức tối đa MAX_HERO_SLIDES) và phụ đề dài 300 ký tự.
  // Hành động: Gọi parseHeroSlides với danh sách quá dài này.
  // Kết quả: Chỉ giữ lại tối đa MAX_HERO_SLIDES slide và cắt ngắn subtitle xuống còn 240 ký tự.
  it(`keeps at most ${MAX_HERO_SLIDES} slides and cuts over-long text`, () => {
    const out = parseHeroSlides(
      slides(
        Array.from({ length: 9 }, (_, i) => ({
          title: `S${i}`,
          subtitle: 'x'.repeat(300),
        })),
      ),
      now,
    );
    expect(out).toHaveLength(MAX_HERO_SLIDES);
    expect(out[0].subtitle).toHaveLength(240);
  });

  // Bối cảnh: Slide trỏ ảnh đến tên miền ngoài không nằm trong danh sách được phép của next/image.
  // Hành động: Gọi parseHeroSlides với ảnh từ "https://evil.example/a.jpg".
  // Kết quả: Loại bỏ đường dẫn ảnh không an toàn (trả về null) để tránh lỗi runtime trên next/image.
  it('drops images from hosts next/image cannot load', () => {
    expect(
      parseHeroSlides(
        slides([{ title: 'A', image: 'https://evil.example/a.jpg' }]),
        now,
      )[0].image,
    ).toBeNull();
  });
});

// Nhóm kịch bản kiểm thử tính chỉ số slide kế tiếp/trước đó khi bấm chuyển slide
describe('nextIndex', () => {
  // Bối cảnh: Carousel có 3 slide (chỉ số 0, 1, 2).
  // Hành động: Tiến 1 bước từ 0 -> 1, tiến 1 bước từ cuối (2) -> quay vòng về 0, lùi 1 bước từ đầu (0) -> quay vòng về 2.
  // Kết quả: Chỉ số quay vòng chính xác ở cả hai chiều tiến và lùi.
  it('wraps around both ways', () => {
    expect(nextIndex(0, 3, 1)).toBe(1);
    expect(nextIndex(2, 3, 1)).toBe(0);
    expect(nextIndex(0, 3, -1)).toBe(2);
  });
});
