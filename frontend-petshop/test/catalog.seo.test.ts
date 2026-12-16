// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các chức năng SEO và phân trang của khu vực danh mục & sản phẩm:
 * - Sinh dữ liệu có cấu trúc JSON-LD (Product, AggregateOffer, Rating/Review, BreadcrumbList).
 * - Phân tích tham số phân trang `?page=N` và tính tổng số trang.
 * - Xây dựng danh sách URL cho sitemap và tạo breadcrumb danh mục.
 * Mục tiêu là đảm bảo dữ liệu SEO phản ánh đúng thông tin hiển thị thật trên trang và không sinh URL trùng lặp.
 */
import { describe, expect, it } from 'vitest';
import { categoryCrumbs } from '../lib/seo/categoryCrumbs';
import { pageCount, parsePageParam } from '../lib/pagination';
import { breadcrumbJsonLd, productJsonLd } from '../lib/seo/structuredData';
import { buildSitemap } from '../lib/seo/sitemap';
import type { Product, ProductVariant } from '../lib/types';

// Tên miền gốc dùng chung cho các test sinh URL tuyệt đối trong JSON-LD và sitemap
const BASE = 'https://example.vn';

// Hàm trợ giúp tạo dữ liệu mẫu cho một biến thể sản phẩm, cho phép ghi đè từng trường cần kiểm tra
const variant = (over: Partial<ProductVariant>): ProductVariant => ({
  id: 'v',
  sku: 'SKU-1',
  price: 100000,
  compareAtPrice: null,
  stockQuantity: 5,
  reservedQuantity: 0,
  variantAttributes: { label: 'Mặc định' },
  imageUrl: null,
  ...over,
});

// Hàm trợ giúp tạo dữ liệu mẫu cho một sản phẩm đầy đủ thông tin cơ bản
const product = (over: Partial<Product>): Product => ({
  id: 'p',
  name: 'Pate mèo vị cá ngừ',
  slug: 'pate-meo-ca-ngu',
  description: '**Pate** dạng mịn cho mèo.',
  brand: null,
  status: 'active',
  updatedAt: '2026-10-18T00:00:00.000Z',
  attributes: {},
  category: {
    id: 'c',
    parentId: 'root',
    name: 'Pate',
    slug: 'pate',
    description: null,
  },
  images: [],
  variants: [variant({})],
  ...over,
});

// Nhóm test kiểm tra hàm tạo schema JSON-LD cho trang chi tiết sản phẩm
describe('productJsonLd', () => {
  // Đầu vào: sản phẩm có 1 biến thể duy nhất, còn hàng và mô tả có định dạng markdown
  // -> gọi productJsonLd -> trả về schema Product kèm Offer giá VND dạng số, trạng thái InStock và mô tả đã bỏ markdown
  it('describes a single-variant product with an Offer in VND', () => {
    const ld = productJsonLd(BASE, product({}));

    expect(ld).toMatchObject({
      '@type': 'Product',
      name: 'Pate mèo vị cá ngừ',
      sku: 'SKU-1',
      offers: {
        '@type': 'Offer',
        price: 100000,
        priceCurrency: 'VND',
        availability: 'https://schema.org/InStock',
        url: `${BASE}/san-pham/pate-meo-ca-ngu`,
      },
    });
    expect(ld.description).toBe('Pate dạng mịn cho mèo.');
  });

  // Đầu vào: sản phẩm có nhiều biến thể với mức giá khác nhau (18.000 và 28.000)
  // -> gọi productJsonLd -> dùng AggregateOffer thể hiện khoảng giá thấp nhất/cao nhất và không gắn trường sku đơn lẻ
  it('uses an AggregateOffer with the real price range for several variants', () => {
    const ld = productJsonLd(
      BASE,
      product({
        variants: [
          variant({ sku: 'A', price: 18000 }),
          variant({ sku: 'B', price: 28000 }),
        ],
      }),
    );

    expect(ld.offers).toMatchObject({
      '@type': 'AggregateOffer',
      lowPrice: 18000,
      highPrice: 28000,
      offerCount: 2,
      priceCurrency: 'VND',
    });
    expect(ld).not.toHaveProperty('sku');
  });

  // Đầu vào: biến thể có tồn kho bằng đúng số lượng đang bị giữ chỗ (stockQuantity === reservedQuantity)
  // -> gọi productJsonLd -> đánh dấu trạng thái hết hàng (OutOfStock)
  it('is OutOfStock when every unit is sold or held', () => {
    const ld = productJsonLd(
      BASE,
      product({
        variants: [variant({ stockQuantity: 2, reservedQuantity: 2 })],
      }),
    );

    expect(ld.offers).toMatchObject({
      availability: 'https://schema.org/OutOfStock',
    });
  });

  // Đầu vào: sản phẩm không có đánh giá và không có thương hiệu (brand: null), sau đó thử thêm brand: 'Acme'
  // -> gọi productJsonLd -> tuyệt đối không tự bịa rating/review, chỉ xuất trường brand khi sản phẩm thực sự có thương hiệu
  it('never invents a rating, and leaves brand out when there is none', () => {
    const ld = productJsonLd(BASE, product({}));

    expect(ld).not.toHaveProperty('aggregateRating');
    expect(ld).not.toHaveProperty('review');
    expect(ld).not.toHaveProperty('brand');
    expect(productJsonLd(BASE, product({ brand: 'Acme' })).brand).toEqual({
      '@type': 'Brand',
      name: 'Acme',
    });
  });

  // Đầu vào: sản phẩm đã có 2 đánh giá được duyệt (tổng điểm 9 -> trung bình 4.5) kèm danh sách chi tiết đánh giá
  // -> gọi productJsonLd -> xuất đầy đủ aggregateRating và mảng review khớp với nội dung hiển thị trên trang (theo ADR-027)
  it('adds the rating and the reviews shown on the page once approved reviews exist (ADR-027)', () => {
    // Chuẩn bị danh sách đánh giá đã duyệt hiển thị trên trang sản phẩm
    const reviews = [
      {
        id: 'r1',
        rating: 5,
        content: 'Mèo rất thích.',
        images: [],
        authorName: 'Tú',
        adminReply: null,
        adminReplyAt: null,
        createdAt: '2026-11-02T03:00:00.000Z',
        updatedAt: '2026-11-02T03:00:00.000Z',
      },
      {
        id: 'r2',
        rating: 4,
        content: 'Giao nhanh.',
        images: [],
        authorName: 'Mai',
        adminReply: null,
        adminReplyAt: null,
        createdAt: '2026-11-01T03:00:00.000Z',
        updatedAt: '2026-11-01T03:00:00.000Z',
      },
    ];

    // Sinh JSON-LD từ sản phẩm có bộ đếm đánh giá và danh sách review
    const ld = productJsonLd(
      BASE,
      product({ reviewCount: 2, ratingSum: 9 }),
      reviews,
    );

    // Kiểm tra điểm trung bình và từng mục đánh giá trong schema
    expect(ld.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.5,
      reviewCount: 2,
      bestRating: 5,
      worstRating: 1,
    });
    expect(ld.review).toEqual([
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Tú' },
        datePublished: '2026-11-02',
        reviewBody: 'Mèo rất thích.',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 5,
          bestRating: 5,
          worstRating: 1,
        },
      },
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Mai' },
        datePublished: '2026-11-01',
        reviewBody: 'Giao nhanh.',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 4,
          bestRating: 5,
          worstRating: 1,
        },
      },
    ]);
  });

  // Đầu vào: sản phẩm có bộ đếm đánh giá bằng 0 dù có truyền kèm mảng reviews rỗng
  // -> gọi productJsonLd -> không xuất trường aggregateRating và review
  it('has no rating while the counters are zero, even with a list passed', () => {
    const ld = productJsonLd(BASE, product({ reviewCount: 0, ratingSum: 0 }), []);

    expect(ld).not.toHaveProperty('aggregateRating');
    expect(ld).not.toHaveProperty('review');
  });

  // Đầu vào: sản phẩm có 1 ảnh từ Cloudinary hợp lệ và 1 ảnh từ domain lạ không được cấp phép
  // -> gọi productJsonLd -> chỉ giữ lại URL ảnh mà next/image được phép phục vụ
  it('lists only images next/image can serve', () => {
    const ld = productJsonLd(
      BASE,
      product({
        images: [
          {
            id: '1',
            url: 'https://res.cloudinary.com/x/a.jpg',
            altText: null,
            position: 0,
          },
          {
            id: '2',
            url: 'https://evil.example/b.jpg',
            altText: null,
            position: 1,
          },
        ],
      }),
    );

    expect(ld.image).toEqual(['https://res.cloudinary.com/x/a.jpg']);
  });
});

// Nhóm test kiểm tra hàm tạo schema JSON-LD cho thanh điều hướng phân cấp (BreadcrumbList)
describe('breadcrumbJsonLd', () => {
  // Đầu vào: chuỗi 3 bước điều hướng (Trang chủ -> Pate -> Pate mèo) trong đó bước cuối không có path
  // -> gọi breadcrumbJsonLd -> đánh số position từ 1 đến 3 và chỉ gắn URL `item` cho các bước trước trang hiện tại
  it('numbers the trail and links every step except the current page', () => {
    expect(
      breadcrumbJsonLd(BASE, [
        { name: 'Trang chủ', path: '/' },
        { name: 'Pate', path: '/danh-muc/pate' },
        { name: 'Pate mèo' },
      ]),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Trang chủ', item: `${BASE}/` },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Pate',
          item: `${BASE}/danh-muc/pate`,
        },
        { '@type': 'ListItem', position: 3, name: 'Pate mèo' },
      ],
    });
  });
});

// Nhóm test kiểm tra hàm phân tích tham số phân trang `?page=N` trên URL
describe('parsePageParam', () => {
  // Đầu vào: tham số page bị bỏ trống (undefined) hoặc chuỗi số nguyên dương ('1', '3')
  // -> gọi parsePageParam -> trả về trang 1 mặc định hoặc số trang tương ứng
  it('reads page 1 from a missing parameter and N from "N"', () => {
    expect(parsePageParam(undefined)).toBe(1);
    expect(parsePageParam('1')).toBe(1);
    expect(parsePageParam('3')).toBe(3);
  });

  // Đầu vào: các giá trị sai định dạng (0, số âm, chữ, số thập phân, số 0 đứng đầu, khoảng trắng, ký hiệu khoa học, số quá lớn, mảng)
  // -> gọi parsePageParam -> trả về null để trang danh mục phản hồi 404 thay vì tạo bản sao trang 1
  it('rejects anything that is not a plain positive integer (the page answers 404)', () => {
    for (const raw of [
      '0',
      '-1',
      'abc',
      '1.5',
      '02',
      '',
      ' 2',
      '1e2',
      '99999999999',
    ])
      expect(parsePageParam(raw)).toBeNull();
    expect(parsePageParam(['2', '3'])).toBeNull();
  });
});

// Nhóm test kiểm tra hàm tính tổng số trang từ tổng số phần tử và kích thước mỗi trang
describe('pageCount', () => {
  // Đầu vào: tổng số sản phẩm là 0, đúng 1 trang (24) và dư sang trang 2 (25) với pageSize = 24
  // -> gọi pageCount -> luôn có ít nhất 1 trang ngay cả khi danh sách trống
  it('always has at least one page', () => {
    expect(pageCount(0, 24)).toBe(1);
    expect(pageCount(24, 24)).toBe(1);
    expect(pageCount(25, 24)).toBe(2);
  });
});

// Nhóm test kiểm tra hàm xây dựng danh sách URL cho sitemap của website
describe('sitemap with the catalogue', () => {
  // Đầu vào: danh sách sản phẩm có ngày updatedAt và danh sách danh mục không có ngày cập nhật
  // -> gọi buildSitemap -> sản phẩm có lastModified thật, danh mục không tự bịa ngày, và không chứa URL phân trang `?page=`
  it('adds products with their real updatedAt and categories without an invented date', () => {
    const entries = buildSitemap(BASE, [], {
      products: [
        { slug: 'pate-meo-ca-ngu', updatedAt: '2026-10-18T00:00:00.000Z' },
      ],
      categories: [{ slug: 'pate' }],
    });

    expect(entries).toContainEqual({
      url: `${BASE}/san-pham/pate-meo-ca-ngu`,
      lastModified: '2026-10-18T00:00:00.000Z',
    });
    expect(entries).toContainEqual({ url: `${BASE}/danh-muc/pate` });
    expect(entries.some((e) => e.url.includes('page='))).toBe(false);
  });

  // Đầu vào: chỉ trang `/gioi-thieu` có nội dung được truyền vào danh sách pages
  // -> gọi buildSitemap -> đưa `/gioi-thieu` vào sitemap, bỏ qua trang chính sách chưa có nội dung và tuyệt đối không đưa form báo giá
  it('lists owner-written pages only when they have text, and never the quote form', () => {
    const urls = buildSitemap(BASE, [], {
      products: [],
      categories: [],
      pages: ['/gioi-thieu'],
    }).map((e) => e.url);

    expect(urls).toContain(`${BASE}/gioi-thieu`);
    expect(urls).not.toContain(`${BASE}/chinh-sach/bao-mat`);
    expect(urls.some((u) => u.includes('tu-van-bao-gia'))).toBe(false);
  });
});

// Nhóm test kiểm tra hàm tạo dữ liệu breadcrumb từ chuỗi danh mục cha -> con
describe('categoryCrumbs', () => {
  // Chuỗi danh mục mẫu gồm 3 cấp: Chó -> Thức ăn -> Hạt cho chó
  const trail = [
    { name: 'Chó', slug: 'cho' },
    { name: 'Thức ăn', slug: 'cho-thuc-an' },
    { name: 'Hạt cho chó', slug: 'hat-cho-cho' },
  ];

  // Đầu vào: chuỗi danh mục (đang đứng ở trang danh mục cuối cùng)
  // -> gọi categoryCrumbs -> gắn link cho Trang chủ và các danh mục cha, riêng danh mục hiện tại không có path
  it('links every ancestor and leaves the current category unlinked', () => {
    expect(categoryCrumbs(trail)).toEqual([
      { name: 'Trang chủ', path: '/' },
      { name: 'Chó', path: '/danh-muc/cho' },
      { name: 'Thức ăn', path: '/danh-muc/cho-thuc-an' },
      { name: 'Hạt cho chó' },
    ]);
  });

  // Đầu vào: chuỗi danh mục kèm tên sản phẩm hiện tại ('Hạt X 2kg')
  // -> gọi categoryCrumbs -> toàn bộ danh mục trong chuỗi đều có link, chỉ tên sản phẩm ở cuối là không có link
  it('links the whole trail when a product is the current page', () => {
    const crumbs = categoryCrumbs(trail, 'Hạt X 2kg');

    expect(crumbs.at(-2)).toEqual({
      name: 'Hạt cho chó',
      path: '/danh-muc/hat-cho-cho',
    });
    expect(crumbs.at(-1)).toEqual({ name: 'Hạt X 2kg' });
  });
});
