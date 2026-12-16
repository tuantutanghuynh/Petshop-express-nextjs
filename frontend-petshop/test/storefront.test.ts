// [Giai đoạn 7 — Frontend Test: API Client, SEO, Markdown & Tiện ích lõi] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it, vi } from 'vitest';
import {
  discountPercent,
  formatVnd,
  imageSrc,
  parsePromo,
  parseSocialLinks,
  priceSummary,
  promoLines,
  variantOffer,
} from '../lib/storefront';
import type { ProductVariant } from '../lib/types';

// Bộ test kiểm tra các hàm helper thuần túy (pure helpers) phục vụ giao diện cửa hàng
// (trang chủ, danh sách sản phẩm và trang chi tiết sản phẩm).
// Các hàm này chuyển đổi dữ liệu thô từ API sang thông tin hiển thị cho người dùng,
// đồng thời đảm bảo nguyên tắc hiển thị trung thực: không tạo khuyến mãi ảo,
// tính tình trạng còn hàng từ tồn kho thực tế và lọc bỏ URL/ảnh không an toàn.

// Hàm tiện ích tạo nhanh một biến thể sản phẩm mặc định cho các test case,
// chỉ cần truyền các trường muốn ghi đè (over) cho từng kịch bản.
const variant = (over: Partial<ProductVariant>): ProductVariant => ({
  id: 'v',
  sku: 'S',
  price: 100000,
  compareAtPrice: null,
  stockQuantity: 5,
  reservedQuantity: 0,
  variantAttributes: {},
  imageUrl: null,
  ...over,
});

// Nhóm test định dạng số tiền sang chuẩn hiển thị tiền Việt Nam Đồng (VNĐ).
describe('formatVnd', () => {
  // Đầu vào: số nguyên 289000 -> gọi formatVnd -> kết quả mong đợi: '289.000 ₫'
  // (thay khoảng trắng không ngắt \u00a0 bằng dấu cách thường để so sánh ổn định).
  it('formats an integer amount as Vietnamese dong', () => {
    expect(formatVnd(289000).replace(/\s/g, ' ')).toBe('289.000 ₫');
  });
});

// Nhóm test tóm tắt giá đại diện cho sản phẩm từ danh sách biến thể:
// chọn giá thấp nhất, xác định có khoảng giá hay không, tính giảm giá và kiểm tra hết hàng.
describe('priceSummary', () => {
  // Đầu vào: 2 biến thể có mức giá khác nhau (249.000 và 399.000) -> gọi priceSummary
  // -> kỳ vọng lấy giá thấp nhất 249.000, bật hasRange: true ("từ ...") và isOutOfStock: false.
  it('uses the cheapest variant and says "from" when there are several prices', () => {
    const s = priceSummary([variant({ price: 249000 }), variant({ price: 399000 })]);
    expect(s).toMatchObject({ price: 249000, hasRange: true, isOutOfStock: false });
  });

  // Đầu vào: biến thể có compareAtPrice lớn hơn giá bán và biến thể có compareAtPrice bằng giá bán
  // -> gọi priceSummary -> chỉ hiển thị giá gốc và % giảm giá khi giá gốc thực sự cao hơn.
  it('shows a discount only when the compare-at price is really higher', () => {
    // Giá gốc 193.000 > giá bán 164.000 -> hiển thị giảm 15%.
    expect(
      priceSummary([variant({ price: 164000, compareAtPrice: 193000 })]),
    ).toMatchObject({ compareAtPrice: 193000, discountPercent: 15 });

    // Giá gốc bằng giá bán -> không phải khuyến mãi thật, trả về null cho cả hai trường.
    expect(
      priceSummary([variant({ price: 164000, compareAtPrice: 164000 })]),
    ).toMatchObject({ compareAtPrice: null, discountPercent: null });
  });

  // Đầu vào: biến thể bị giữ chỗ hết tồn kho và sản phẩm có 1 biến thể hết + 1 biến thể còn hàng
  // -> gọi priceSummary -> chỉ báo hết hàng khi không còn biến thể nào khả dụng để bán.
  it('is out of stock when nothing is left after reservations', () => {
    // Tồn kho 3 nhưng đã giữ chỗ hết 3 -> hết hàng.
    expect(
      priceSummary([variant({ stockQuantity: 3, reservedQuantity: 3 })])?.isOutOfStock,
    ).toBe(true);

    // Biến thể đầu hết hàng nhưng biến thể sau vẫn còn 2 -> sản phẩm vẫn còn hàng.
    expect(
      priceSummary([
        variant({ stockQuantity: 0 }),
        variant({ stockQuantity: 2, price: 200000 }),
      ])?.isOutOfStock,
    ).toBe(false);
  });

  // Đầu vào: mảng biến thể rỗng -> gọi priceSummary -> kỳ vọng trả về null.
  it('returns null for a product without variants', () => {
    expect(priceSummary([])).toBeNull();
  });
});

// Nhóm test đọc và kiểm tra tính hợp lệ của cấu hình banner khuyến mãi (JSON từ admin).
describe('parsePromo', () => {
  // Đầu vào: chuỗi JSON hợp lệ đầy đủ các trường banner -> gọi parsePromo
  // -> kỳ vọng parse ra đúng object cấu hình banner.
  it('reads an admin-configured banner', () => {
    const raw = JSON.stringify({
      title: 'Đồ chơi',
      subtitle: 'Vui chơi',
      href: '/blog',
      cta: 'Mua ngay',
      big: '-50%',
      image: 'https://res.cloudinary.com/x/a.jpg',
    });
    expect(parsePromo(raw)).toEqual({
      title: 'Đồ chơi',
      subtitle: 'Vui chơi',
      href: '/blog',
      cta: 'Mua ngay',
      big: '-50%',
      image: 'https://res.cloudinary.com/x/a.jpg',
    });
  });

  // Đầu vào: cấu hình thiếu (undefined), JSON hỏng, hoặc thiếu title / href bắt buộc
  // -> gọi parsePromo -> kỳ vọng trả về null để ẩn banner thay vì hiển thị lỗi.
  it('hides the banner when the setting is missing, broken or has no title / link', () => {
    expect(parsePromo(undefined)).toBeNull();
    expect(parsePromo('{not json')).toBeNull();
    expect(parsePromo(JSON.stringify({ title: 'X' }))).toBeNull();
    expect(parsePromo(JSON.stringify({ href: '/blog' }))).toBeNull();
  });

  // Đầu vào: banner chứa đường dẫn nguy hiểm (javascript: hoặc //domain ngoài)
  // -> gọi parsePromo -> kỳ vọng từ chối và trả về null để tránh XSS / chuyển hướng độc hại.
  it('refuses links that could run script', () => {
    expect(
      parsePromo(JSON.stringify({ title: 'X', href: 'javascript:alert(1)' })),
    ).toBeNull();
    expect(
      parsePromo(JSON.stringify({ title: 'X', href: '//evil.example' })),
    ).toBeNull();
  });
});

// Nhóm test tách dòng nội dung chữ lớn trên banner khuyến mãi do admin nhập.
describe('promoLines', () => {
  // Đầu vào: chuỗi có ngắt dòng \n hoặc \r\n -> gọi promoLines
  // -> kỳ vọng tách thành mảng 2 dòng tương ứng.
  it('splits the text the admin typed on two lines', () => {
    expect(promoLines('MUA 1\nTẶNG 1')).toEqual(['MUA 1', 'TẶNG 1']);
    expect(promoLines('Đồ chơi\r\ncho cún!')).toEqual(['Đồ chơi', 'cho cún!']);
  });

  // Đầu vào: chuỗi 1 dòng không có ký tự xuống dòng -> gọi promoLines -> giữ nguyên mảng 1 phần tử.
  it('keeps a single line as it is', () => {
    expect(promoLines('-50%')).toEqual(['-50%']);
  });

  // Đầu vào: chuỗi có khoảng trắng thừa, dòng trống và từ 3 dòng trở lên -> gọi promoLines
  // -> kỳ vọng bỏ dòng trống, cắt khoảng trắng và gộp phần dư vào dòng thứ 2.
  it('drops blank lines and keeps the extra ones on the second line', () => {
    expect(promoLines('  MUA 1 \n\n TẶNG 1 \n kèm quà ')).toEqual([
      'MUA 1',
      'TẶNG 1 kèm quà',
    ]);
  });
});

// Nhóm test phân tích danh sách liên kết mạng xã hội từ cấu hình (JSON hoặc văn bản nhiều dòng).
describe('parseSocialLinks', () => {
  // Đầu vào: mảng JSON trộn lẫn URL hợp lệ/không an toàn, văn bản nhiều dòng, hoặc undefined
  // -> gọi parseSocialLinks -> chỉ giữ lại các URL dùng giao thức https:// hợp lệ.
  it('keeps only https URLs, from a JSON array or one URL per line', () => {
    // Dạng JSON array: loại bỏ javascript: và http://, chỉ giữ https://.
    expect(
      parseSocialLinks('["https://facebook.com/a","javascript:x","http://zalo.me/1"]'),
    ).toEqual(['https://facebook.com/a']);

    // Dạng mỗi dòng một URL: tự cắt khoảng trắng hai đầu và giữ các link https://.
    expect(
      parseSocialLinks('https://facebook.com/a\n https://instagram.com/b '),
    ).toEqual(['https://facebook.com/a', 'https://instagram.com/b']);

    // Khi không có cấu hình -> trả về mảng rỗng.
    expect(parseSocialLinks(undefined)).toEqual([]);
  });
});

// Nhóm test chuẩn hóa URL ảnh trước khi đưa vào component next/image
// nhằm hỗ trợ cả ảnh Cloudinary lẫn ảnh cũ trong /uploads, đồng thời chặn host chưa cấu hình.
describe('imageSrc', () => {
  // Đầu vào: URL Cloudinary hợp lệ và đường dẫn tương đối /uploads/a.jpg
  // -> mock biến môi trường NEXT_PUBLIC_BACKEND_ORIGIN -> gọi imageSrc
  // -> kỳ vọng giữ nguyên URL Cloudinary và nối domain backend cho /uploads/a.jpg.
  it('keeps Cloudinary URLs and resolves legacy /uploads paths against the backend', () => {
    // Giả lập biến môi trường origin backend để kiểm tra việc ghép đường dẫn ảnh cũ.
    vi.stubEnv('NEXT_PUBLIC_BACKEND_ORIGIN', 'http://localhost:4000');

    expect(imageSrc('https://res.cloudinary.com/demo/image/upload/a.jpg')).toBe(
      'https://res.cloudinary.com/demo/image/upload/a.jpg',
    );
    expect(imageSrc('/uploads/a.jpg')).toBe('http://localhost:4000/uploads/a.jpg');

    // Khôi phục lại biến môi trường sau test để không ảnh hưởng các test khác.
    vi.unstubAllEnvs();
  });

  // Đầu vào: host lạ chưa khai báo trong next.config, Cloudinary dùng http://, null hoặc chuỗi rỗng
  // -> gọi imageSrc -> kỳ vọng trả về null thay vì để next/image ném lỗi làm sập trang.
  it('drops hosts next/image is not configured for, instead of crashing the page', () => {
    expect(imageSrc('https://evil.example/a.jpg')).toBeNull();
    expect(imageSrc('http://res.cloudinary.com/a.jpg')).toBeNull();
    expect(imageSrc(null)).toBeNull();
    expect(imageSrc('')).toBeNull();
  });
});

// Nhóm test tính phần trăm giảm giá thực tế cho từng biến thể trên trang chi tiết sản phẩm
// (chỉ tính giảm giá thật, không làm tròn ra 0% gây hiểu nhầm).
describe('discountPercent', () => {
  // Đầu vào: giá bán thấp hơn giá gốc -> gọi discountPercent -> làm tròn đúng % tiết kiệm (15%).
  it('rounds the saving against a higher compare-at price', () => {
    expect(discountPercent(119000, 140000)).toBe(15);
    expect(discountPercent(164000, 193000)).toBe(15);
  });

  // Đầu vào: không có giá gốc, giá gốc bằng giá bán, hoặc giá gốc thấp hơn giá bán
  // -> gọi discountPercent -> kỳ vọng trả về null vì không có giảm giá thật.
  it('is null without a real discount', () => {
    expect(discountPercent(100000, null)).toBeNull();
    expect(discountPercent(100000, 100000)).toBeNull();
    expect(discountPercent(100000, 90000)).toBeNull();
  });

  // Đầu vào: chênh lệch quá nhỏ (99.900 so với 100.000, làm tròn thành 0%)
  // -> gọi discountPercent -> kỳ vọng trả về null thay vì hiển thị "-0%".
  it('never says 0% for a tiny saving', () => {
    expect(discountPercent(99900, 100000)).toBeNull();
  });
});

// Nhóm test tổng hợp trạng thái ưu đãi và tồn kho của từng biến thể sản phẩm:
// số lượng khả dụng thực tế, cảnh báo "chỉ còn N" khi số lượng ít (<= 5) và % giảm giá.
describe('variantOffer', () => {
  // Đầu vào: tồn kho 10, đã giữ chỗ 7 -> gọi variantOffer
  // -> kỳ vọng còn 3 sản phẩm bán được, inStock: true và bật cảnh báo lowStock: 3.
  it('counts what is free to sell (stock minus reservations)', () => {
    expect(variantOffer(variant({ stockQuantity: 10, reservedQuantity: 7 }))).toEqual({
      available: 3,
      inStock: true,
      discountPercent: null,
      lowStock: 3,
    });
  });

  // Đầu vào: tồn kho khả dụng bằng 5 và bằng 6 -> gọi variantOffer
  // -> chỉ hiện cảnh báo "chỉ còn" (lowStock) khi số lượng còn từ 5 trở xuống.
  it('says "chỉ còn" only at 5 or fewer', () => {
    expect(variantOffer(variant({ stockQuantity: 5 })).lowStock).toBe(5);
    expect(variantOffer(variant({ stockQuantity: 6 })).lowStock).toBeNull();
  });

  // Đầu vào: tồn kho bị giữ chỗ hết hoặc số giữ chỗ vượt tồn kho -> gọi variantOffer
  // -> kỳ vọng available là 0 (không âm), inStock: false và không hiển thị cảnh báo lowStock.
  it('is out of stock when everything is reserved, without a low-stock note', () => {
    expect(
      variantOffer(variant({ stockQuantity: 2, reservedQuantity: 2 })),
    ).toMatchObject({ available: 0, inStock: false, lowStock: null });

    // Đảm bảo trường hợp giữ chỗ lớn hơn tồn kho cũng được kẹp về 0 thay vì số âm.
    expect(
      variantOffer(variant({ stockQuantity: 1, reservedQuantity: 3 })).available,
    ).toBe(0);
  });

  // Đầu vào: biến thể có giá bán 119.000 và giá gốc 140.000 -> gọi variantOffer
  // -> kỳ vọng đính kèm đúng discountPercent là 15.
  it('carries the discount of the variant', () => {
    expect(
      variantOffer(variant({ price: 119000, compareAtPrice: 140000 })).discountPercent,
    ).toBe(15);
  });
});
