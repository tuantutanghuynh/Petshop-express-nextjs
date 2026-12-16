// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử các hàm đọc và xây dựng tham số URL cho trang danh sách sản phẩm (`lib/catalogParams.ts`).
 * Mỗi trạng thái lọc, sắp xếp, tìm kiếm và phân trang phải có duy nhất một URL chuẩn:
 * bỏ qua các giá trị mặc định (trang 1, sắp xếp mới nhất) và từ chối giá trị lạ (trả về null để trang trả 404).
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SORT,
  listHref,
  parseBrandParam,
  parseCategoryParam,
  parseSearchQuery,
  parseSortParam,
} from '../lib/catalogParams';

// Nhóm test kiểm tra hàm phân tích tham số sắp xếp (`sort`) trên URL
describe('parseSortParam', () => {
  // Đầu vào: không có tham số sort hoặc giá trị nằm trong danh sách cho phép ('price', '-price')
  // -> gọi parseSortParam -> trả về kiểu sắp xếp mặc định (mới nhất trước) hoặc đúng giá trị hợp lệ
  it('accepts the backend whitelist and defaults to newest first', () => {
    expect(parseSortParam(undefined)).toBe(DEFAULT_SORT);
    expect(parseSortParam('price')).toBe('price');
    expect(parseSortParam('-price')).toBe('-price');
  });

  // Đầu vào: giá trị rỗng, tên trường không hỗ trợ, chuỗi nghi ngờ injection hoặc mảng tham số trùng lặp
  // -> gọi parseSortParam -> trả về null để trang trả lỗi 404 thay vì hiển thị trùng lặp trang mặc định
  it('rejects anything else (the page answers 404)', () => {
    for (const bad of ['', 'name', '-createdAt', 'price;drop'])
      expect(parseSortParam(bad)).toBeNull();
    expect(parseSortParam(['price', '-price'])).toBeNull();
  });
});

// Nhóm test kiểm tra hàm ghép đường dẫn URL cho danh sách sản phẩm và trang tìm kiếm
describe('listHref', () => {
  // Đầu vào: đường dẫn gốc kèm các tổ hợp page, sort, từ khóa q
  // -> gọi listHref -> bỏ các giá trị mặc định (page=1, sort=DEFAULT_SORT) và mã hóa query string chuẩn
  it('omits defaults so each list state has one URL', () => {
    expect(listHref('/danh-muc/pate', {})).toBe('/danh-muc/pate');
    expect(listHref('/danh-muc/pate', { page: 1, sort: DEFAULT_SORT })).toBe(
      '/danh-muc/pate',
    );
    expect(listHref('/danh-muc/pate', { page: 2, sort: 'price' })).toBe(
      '/danh-muc/pate?sort=price&page=2',
    );
    expect(listHref('/tim-kiem', { q: 'pate mèo', page: 3 })).toBe(
      '/tim-kiem?q=pate+m%C3%A8o&page=3',
    );
  });
});

// Nhóm test kiểm tra hàm chuẩn hóa từ khóa tìm kiếm (`q`)
describe('parseSearchQuery', () => {
  // Đầu vào: từ khóa hợp lệ có khoảng trắng dư ở hai đầu
  // -> gọi parseSearchQuery -> cắt bỏ khoảng trắng thừa và giữ nguyên nội dung tìm kiếm
  it('keeps a usable search term and trims it', () => {
    expect(parseSearchQuery('  pate meo ')).toBe('pate meo');
  });

  // Đầu vào: từ khóa thiếu, rỗng, chỉ có khoảng trắng, quá ngắn (1 ký tự), quá dài (>100 ký tự) hoặc dạng mảng
  // -> gọi parseSearchQuery -> trả về null vì backend không chấp nhận các truy vấn này
  it('returns null when there is nothing the backend would accept', () => {
    for (const bad of [undefined, '', ' ', 'a', 'x'.repeat(101)])
      expect(parseSearchQuery(bad)).toBeNull();
    expect(parseSearchQuery(['a', 'b'])).toBeNull();
  });
});

// Nhóm test kiểm tra tính năng tìm kiếm trong một danh mục cụ thể (`/tim-kiem?q=…&danh-muc=<slug>`)
describe('search within a category', () => {
  // Đầu vào: tham số tìm kiếm có hoặc không có slug danh mục
  // -> gọi listHref -> giữ tham số `danh-muc` trong URL khi có chọn danh mục và bỏ qua khi để rỗng
  it('keeps the category in the URL', () => {
    expect(
      listHref('/tim-kiem', { q: 'pate', category: 'meo', page: 2 }),
    ).toBe('/tim-kiem?q=pate&danh-muc=meo&page=2');
    expect(listHref('/tim-kiem', { q: 'pate', category: '' })).toBe(
      '/tim-kiem?q=pate',
    );
  });

  // Đầu vào: không chọn danh mục (undefined/''), slug hợp lệ, chuỗi path traversal ('../admin') và mảng
  // -> gọi parseCategoryParam -> trả về undefined nếu tìm tất cả, giữ slug hợp lệ và trả về null với dữ liệu độc hại
  it('accepts a plain slug, treats "all" (empty) as no category, and refuses anything else', () => {
    expect(parseCategoryParam(undefined)).toBeUndefined();
    expect(parseCategoryParam('')).toBeUndefined();
    expect(parseCategoryParam('thuc-an-hat')).toBe('thuc-an-hat');
    expect(parseCategoryParam('../admin')).toBeNull();
    expect(parseCategoryParam(['a', 'b'])).toBeNull();
  });
});

// Nhóm test kiểm tra tham số lọc theo thương hiệu (`thuong-hieu`)
describe('brand filter param', () => {
  // Đầu vào: đường dẫn danh mục kèm bộ lọc thương hiệu, sắp xếp và số trang
  // -> gọi listHref -> ghi tham số `thuong-hieu` đúng thứ tự cùng với `sort` và `page`
  it('writes the brand as thuong-hieu and keeps it with sort and page', () => {
    expect(
      listHref('/danh-muc/cho', {
        brand: 'Royal Canin',
        sort: 'price',
        page: 2,
      }),
    ).toBe('/danh-muc/cho?thuong-hieu=Royal+Canin&sort=price&page=2');
  });

  // Đầu vào: không lọc thương hiệu (undefined/''), tên thương hiệu có khoảng trắng dư, mảng, chuỗi toàn dấu cách và chuỗi quá 100 ký tự
  // -> gọi parseBrandParam -> trả về undefined nếu không lọc, trim tên hợp lệ và trả về null với giá trị rác
  it('parses a usable brand and refuses junk', () => {
    expect(parseBrandParam(undefined)).toBeUndefined();
    expect(parseBrandParam('')).toBeUndefined();
    expect(parseBrandParam('  Royal Canin ')).toBe('Royal Canin');
    expect(parseBrandParam(['a', 'b'])).toBeNull();
    expect(parseBrandParam('   ')).toBeNull();
    expect(parseBrandParam('x'.repeat(101))).toBeNull();
  });
});
