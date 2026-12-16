// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho logic chuyển đổi và kiểm tra hợp lệ của form cấu hình `/admin/cau-hinh`.
 *
 * Kiểm tra vòng đời dữ liệu: cấu hình lưu trong DB -> state form (`settingsToForm`)
 * -> cấu hình để lưu lại (`formToSettings`).
 * Đảm bảo form giữ nguyên vẹn dữ liệu hợp lệ (round-trip), từ chối các giá trị không an toàn
 * mà trang công khai sẽ phải bỏ đi (link `javascript:`, ảnh không phải HTTPS, ngày kết thúc
 * trước ngày bắt đầu), và xoá sạch các ô khuyến mãi/banner khi bỏ trống.
 */
import { describe, expect, it } from 'vitest';
import { ADMIN_SETTING_KEYS, formToSettings, settingsToForm } from '../lib/adminSettings';

// Bộ dữ liệu cấu hình mẫu giả lập đang được lưu trong cơ sở dữ liệu.
const stored = {
  announcement_items: JSON.stringify(['Giảm 10% pate', 'Freeship nội thành']),
  homepage_hero_title: 'Lựa chọn tốt nhất',
  homepage_hero_cta_href: '/san-pham',
  homepage_promo_1: JSON.stringify({
    title: 'Pate -20%',
    href: '/danh-muc/pate',
    big: '-20%',
    enabled: true,
    startsAt: '2026-10-20',
    endsAt: '2026-10-31',
  }),
  homepage_category_images: JSON.stringify({
    pate: 'https://res.cloudinary.com/x/pate.jpg',
  }),
  shop_phone: '0901 234 567',
  shop_social_links: JSON.stringify(['https://facebook.com/shop']),
  bank_name: 'VCB',
};

// Nhóm test chuyển đổi qua lại giữa dữ liệu lưu trữ và dữ liệu form cấu hình chung.
describe('settingsToForm / formToSettings', () => {
  // Bối cảnh: Danh sách hằng số `ADMIN_SETTING_KEYS`
  // → Kiểm tra các key tiêu biểu của form cấu hình
  // → Mong đợi: Mọi key mà form cho phép chỉnh sửa đều có mặt trong `ADMIN_SETTING_KEYS`.
  it('lists every key the form edits', () => {
    for (const key of [
      'announcement_items',
      'homepage_hero_badge',
      'homepage_promo_5',
      'homepage_category_images',
      'shop_hours',
      'bank_holder',
    ]) {
      expect(ADMIN_SETTING_KEYS).toContain(key);
    }
  });

  // Bối cảnh: Dữ liệu `stored` hợp lệ đã lưu trong DB
  // → Chuyển sang form bằng `settingsToForm`, sau đó chuyển ngược lại bằng `formToSettings`
  // → Mong đợi: Không phát sinh lỗi validation; dữ liệu xuất ra khớp dữ liệu gốc;
  //   slot khuyến mãi rỗng (`homepage_promo_2`) được lưu là chuỗi rỗng `""` chứ không phải `{}`.
  it('round-trips stored settings', () => {
    // Bước 1: Chuyển cấu hình lưu trữ thành state cho form.
    const form = settingsToForm(stored);
    expect(form.announcements).toEqual(['Giảm 10% pate', 'Freeship nội thành', '']);
    expect(form.promos[0]).toMatchObject({
      title: 'Pate -20%',
      enabled: true,
      startsAt: '2026-10-20',
    });
    expect(form.promos[1]).toMatchObject({ title: '', enabled: true });
    expect(form.shop.socialLinks).toBe('https://facebook.com/shop');

    // Bước 2: Chuyển state form ngược lại thành cấu hình để gửi lên server.
    const { settings, errors } = formToSettings(form);
    expect(errors).toEqual({});
    expect(JSON.parse(settings.announcement_items)).toEqual([
      'Giảm 10% pate',
      'Freeship nội thành',
    ]);
    expect(JSON.parse(settings.homepage_promo_1)).toEqual({
      title: 'Pate -20%',
      href: '/danh-muc/pate',
      big: '-20%',
      enabled: true,
      startsAt: '2026-10-20',
      endsAt: '2026-10-31',
    });
    // Slot khuyến mãi bỏ trống phải được xoá thành chuỗi rỗng thay vì lưu object rỗng {}.
    expect(settings.homepage_promo_2).toBe('');
    expect(JSON.parse(settings.homepage_category_images)).toEqual({
      pate: 'https://res.cloudinary.com/x/pate.jpg',
    });
    expect(JSON.parse(settings.shop_social_links)).toEqual(['https://facebook.com/shop']);
    expect(settings.shop_phone).toBe('0901 234 567');
  });

  // Hero đơn trước đây đã chuyển thành danh sách slide (spec 2026-10-21); slide 1 được điền sẵn từ các key cũ.
  // Bối cảnh: Form chứa link XSS (`javascript:`), link protocol-relative (`//evil.example`),
  //   ảnh HTTP thường, ngày kết thúc < ngày bắt đầu, promo có tiêu đề nhưng thiếu link, và link MXH sai định dạng
  // → Gọi `formToSettings`
  // → Mong đợi: Trả về đầy đủ danh sách key lỗi cho từng trường vi phạm.
  it('refuses links, images and dates the storefront would have to drop', () => {
    const form = settingsToForm({});
    form.heroSlides[0].ctaHref = 'javascript:alert(1)';
    form.promos[0] = {
      ...form.promos[0],
      title: 'X',
      href: '//evil.example',
      image: 'http://x/y.jpg',
      startsAt: '2026-10-31',
      endsAt: '2026-10-01',
    };
    // Khuyến mãi đã nhập tiêu đề thì bắt buộc phải có đường dẫn (href).
    form.promos[1] = { ...form.promos[1], title: 'Y' };
    form.shop.socialLinks = 'https://facebook.com/a\nfacebook.com/b';

    const { errors } = formToSettings(form);
    expect(Object.keys(errors).sort()).toEqual([
      'heroSlides.0.ctaHref',
      'promos.0.endsAt',
      'promos.0.href',
      'promos.0.image',
      'promos.1.href',
      'shop.socialLinks',
    ]);
  });

  // Bối cảnh: Thông báo có dòng trống và khoảng trắng thừa; tiêu đề hero có khoảng trắng 2 đầu
  // → Gọi `formToSettings`
  // → Mong đợi: Loại bỏ dòng thông báo rỗng và cắt khoảng trắng (trim) ở các chuỗi văn bản.
  it('trims text and drops empty announcement lines', () => {
    const form = settingsToForm({});
    form.announcements = ['  Một  ', '', ' Hai'];
    form.heroSlides[0].title = '  Tiêu đề ';

    const { settings } = formToSettings(form);
    expect(JSON.parse(settings.announcement_items)).toEqual(['Một', 'Hai']);
    expect(JSON.parse(settings.homepage_hero_slides)[0].title).toBe('Tiêu đề');
  });
});

// Nhóm test các trang nội dung tĩnh (Giới thiệu, Chính sách viết bằng Markdown do chủ shop nhập).
// Trang để trống sẽ được lưu là `""` để trang công khai trả về 404 và ẩn khỏi footer.
describe('content pages in the settings form', () => {
  // Bối cảnh: Dữ liệu trang giới thiệu có nội dung, chính sách bảo mật để trống, chính sách giao hàng có khoảng trắng thừa
  // → Chuyển qua `settingsToForm`, chỉnh sửa rồi gọi `formToSettings`
  // → Mong đợi: Giữ nguyên nội dung đã trim, giữ chuỗi rỗng cho trang chưa viết, và tất cả key đều nằm trong `ADMIN_SETTING_KEYS`.
  it('round-trips the page texts, trimming them', () => {
    const form = settingsToForm({
      page_about: '# Về chúng tôi',
      'policy_bao-mat': '',
    });
    expect(form.pages.page_about).toBe('# Về chúng tôi');

    form.pages['policy_giao-hang-doi-tra'] = '  Giao trong 2–4 ngày.  ';

    const { settings } = formToSettings(form);
    expect(settings.page_about).toBe('# Về chúng tôi');
    expect(settings['policy_giao-hang-doi-tra']).toBe('Giao trong 2–4 ngày.');
    expect(settings['policy_bao-mat']).toBe('');

    for (const key of ['page_about', 'policy_giao-hang-doi-tra', 'policy_bao-mat'])
      expect(ADMIN_SETTING_KEYS).toContain(key);
  });
});

// Nhóm test cấu hình Mega Menu (banner nổi bật và danh sách thương hiệu cho mục Chó / Mèo).
describe('mega menu settings', () => {
  // Bối cảnh: Danh sách `ADMIN_SETTING_KEYS`
  // → Kiểm tra key `mega_menu_cho` và `mega_menu_meo`
  // → Mong đợi: Cả 2 key đều có trong danh sách key form quản lý.
  it('is part of the keys the form edits', () => {
    expect(ADMIN_SETTING_KEYS).toEqual(
      expect.arrayContaining(['mega_menu_cho', 'mega_menu_meo']),
    );
  });

  // Bối cảnh: Cấu hình `mega_menu_cho` có 1 banner và 1 thương hiệu, `mega_menu_meo` chưa thiết lập
  // → Đổ vào form (`settingsToForm`) rồi chuyển ngược lại (`formToSettings`)
  // → Mong đợi: Form luôn hiển thị đủ 8 dòng nhập thương hiệu; khi lưu thì loại bỏ các dòng rỗng
  //   và giữ `mega_menu_meo` là `""`.
  it('round-trips banner and brands, dropping empty brand rows', () => {
    const banner = { image: 'https://a/b.jpg', title: 'T', href: '/danh-muc/cho' };
    const form = settingsToForm({
      mega_menu_cho: JSON.stringify({
        banner,
        brands: [{ name: 'A', logo: 'https://a/l.png' }],
      }),
    });
    expect(form.megaMenus.cho.brands).toHaveLength(8);

    const { settings, errors } = formToSettings(form);
    expect(errors).toEqual({});
    expect(JSON.parse(settings.mega_menu_cho)).toEqual({
      banner,
      brands: [{ name: 'A', logo: 'https://a/l.png' }],
    });
    expect(settings.mega_menu_meo).toBe('');
  });

  // Bối cảnh: Thương hiệu có logo nhưng thiếu tên, ảnh banner dùng HTTP thường, link banner dùng `javascript:`
  // → Gọi `formToSettings`
  // → Mong đợi: Báo lỗi tương ứng cho tên thương hiệu, ảnh banner và đường dẫn banner.
  it('flags a logo without a name, a non-https image and an unsafe link', () => {
    const form = settingsToForm({});
    form.megaMenus.cho.brands[0] = { name: '', logo: 'https://a/l.png' };
    form.megaMenus.cho.bannerImage = 'http://a/b.jpg';
    form.megaMenus.cho.bannerHref = 'javascript:alert(1)';

    const { errors } = formToSettings(form);
    expect(errors['megaMenus.cho.brands.0.name']).toBeTruthy();
    expect(errors['megaMenus.cho.bannerImage']).toBeTruthy();
    expect(errors['megaMenus.cho.bannerHref']).toBeTruthy();
  });

  // Bối cảnh: Đã nhập tiêu đề banner (`bannerTitle`) nhưng chưa nhập ảnh banner
  // → Gọi `formToSettings`
  // → Mong đợi: Yêu cầu bắt buộc nhập ảnh banner (`megaMenus.meo.bannerImage`).
  it('asks for an image when banner text is filled', () => {
    const form = settingsToForm({});
    form.megaMenus.meo.bannerTitle = 'Mèo yêu';

    expect(formToSettings(form).errors['megaMenus.meo.bannerImage']).toBeTruthy();
  });
});

// Nhóm test cấu hình các vòng tròn danh mục ("Tìm theo phân loại") trên trang chủ.
describe('category circles settings', () => {
  // Bối cảnh: Chưa lưu cấu hình `homepage_category_circles`
  // → Gọi `settingsToForm({})`
  // → Mong đợi: Key nằm trong `ADMIN_SETTING_KEYS`, form luôn có 8 dòng với các mục mặc định
  //   ở đầu (`Mèo`, `Chó`, ...) và các dòng còn lại để trống.
  it('edits the "Tìm theo phân loại" circles: 8 rows, defaults until saved', () => {
    expect(ADMIN_SETTING_KEYS).toContain('homepage_category_circles');
    const form = settingsToForm({});
    expect(form.circles).toHaveLength(8);
    expect(form.circles.slice(0, 2).map((c) => c.label)).toEqual(['Mèo', 'Chó']);
    expect(form.circles[6]).toEqual({ label: '', href: '', image: '' });
  });

  // Bối cảnh: Xoá trắng toàn bộ 8 dòng rồi chỉ điền dòng số 2 (Pate)
  // → Gọi `formToSettings`
  // → Mong đợi: Không có lỗi, mảng lưu lại chỉ chứa đúng 1 phần tử đã điền.
  it('saves filled rows in order and drops empty ones', () => {
    const form = settingsToForm({});
    form.circles = form.circles.map(() => ({ label: '', href: '', image: '' }));
    form.circles[1] = {
      label: 'Pate',
      href: '/danh-muc/pate-cho-meo',
      image: 'https://a/p.jpg',
    };

    const { settings, errors } = formToSettings(form);
    expect(errors).toEqual({});
    expect(JSON.parse(settings.homepage_category_circles)).toEqual([
      { label: 'Pate', href: '/danh-muc/pate-cho-meo', image: 'https://a/p.jpg' },
    ]);
  });

  // Bối cảnh: Dòng 0 thiếu tên nhưng có link; dòng 1 có link `javascript:` và ảnh HTTP không an toàn
  // → Gọi `formToSettings`
  // → Mong đợi: Báo lỗi đủ 3 trường: `circles.0.label`, `circles.1.href`, `circles.1.image`.
  it('asks for a name and a safe link, and an https image', () => {
    const form = settingsToForm({});
    form.circles[0] = { label: '', href: '/danh-muc/meo', image: '' };
    form.circles[1] = {
      label: 'Chó',
      href: 'javascript:alert(1)',
      image: 'http://a/b.jpg',
    };

    const { errors } = formToSettings(form);
    expect(errors['circles.0.label']).toBeTruthy();
    expect(errors['circles.1.href']).toBeTruthy();
    expect(errors['circles.1.image']).toBeTruthy();
  });
});

// Nhóm test cấu hình slider banner chính trên trang chủ (`homepage_hero_slides`).
describe('hero slides settings', () => {
  // Bối cảnh: DB chỉ mới có các key hero cũ (`homepage_hero_title`, `homepage_hero_image`)
  // → Gọi `settingsToForm`
  // → Mong đợi: Tự động điền sẵn slide 1 từ các key cũ để tương thích ngược, kèm CTA mặc định.
  it('prefills slide 1 from the old hero keys until slides are saved', () => {
    const form = settingsToForm({
      homepage_hero_title: 'Cũ',
      homepage_hero_image: 'https://res.cloudinary.com/x/h.jpg',
    });

    expect(form.heroSlides).toHaveLength(1);
    expect(form.heroSlides[0]).toMatchObject({
      enabled: true,
      title: 'Cũ',
      ctaLabel: 'Mua ngay',
      ctaHref: '/san-pham',
      image: 'https://res.cloudinary.com/x/h.jpg',
    });
    expect(ADMIN_SETTING_KEYS).toContain('homepage_hero_slides');
  });

  // Bối cảnh: DB đã lưu danh sách slide gồm slide đang tắt (`enabled: false`) và slide có lịch chạy
  // → Chuyển qua `settingsToForm` rồi `formToSettings`
  // → Mong đợi: Giữ nguyên toàn bộ slide (kể cả slide tắt và slide có ngày bắt đầu/kết thúc) để admin tiếp tục sửa.
  it('round-trips saved slides, keeping disabled and dated ones for editing', () => {
    const saved = [
      { enabled: false, title: 'Tắt', ctaLabel: 'Xem', ctaHref: '/a' },
      { enabled: true, title: 'Hai', startsAt: '2026-11-01', endsAt: '2026-11-30' },
    ];
    const form = settingsToForm({ homepage_hero_slides: JSON.stringify(saved) });
    expect(form.heroSlides.map((s) => s.title)).toEqual(['Tắt', 'Hai']);

    const { settings, errors } = formToSettings(form);
    expect(errors).toEqual({});
    expect(JSON.parse(settings.homepage_hero_slides)).toEqual(saved);
  });

  // Bối cảnh: Slide 0 rỗng hoàn toàn; slide 1 thiếu tiêu đề, có nút CTA2 nhưng thiếu link,
  //   ảnh dùng HTTP thường, và ngày kết thúc sớm hơn ngày bắt đầu
  // → Gọi `formToSettings`
  // → Mong đợi: Bỏ qua slide rỗng (không báo lỗi cho slide 0) và báo chính xác 4 lỗi ở slide 1.
  it('drops empty slides and flags a missing title, a button without link, a bad image and reversed dates', () => {
    const form = settingsToForm({ homepage_hero_slides: '[]' });
    expect(form.heroSlides).toEqual([]);

    const blank = {
      enabled: true,
      badge: '',
      title: '',
      accent: '',
      subtitle: '',
      ctaLabel: '',
      ctaHref: '',
      cta2Label: '',
      cta2Href: '',
      image: '',
      startsAt: '',
      endsAt: '',
    };
    form.heroSlides = [
      blank,
      {
        ...blank,
        subtitle: 'x',
        cta2Label: 'Tư vấn',
        image: 'http://a/b.jpg',
        startsAt: '2026-11-02',
        endsAt: '2026-11-01',
      },
    ];

    const { settings, errors } = formToSettings(form);
    expect(Object.keys(errors).sort()).toEqual([
      'heroSlides.1.cta2Href',
      'heroSlides.1.endsAt',
      'heroSlides.1.image',
      'heroSlides.1.title',
    ]);
    expect(settings.homepage_hero_slides).toBeDefined();
  });
});
