// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test kiểm tra toàn bộ logic hỗ trợ cho màn hình quản trị sản phẩm (`/admin/san-pham`).
 *
 * File này bảo vệ các quy tắc cốt lõi phía frontend (đồng bộ với backend để báo lỗi ngay trên từng ô):
 * - Đọc/ghi bộ lọc danh sách sản phẩm trên URL và tạo đường dẫn API.
 * - Định dạng khoảng giá, tổng hợp tồn kho/đặt giữ chỗ và đọc số tiền VND người dùng gõ.
 * - Kiểm duyệt form sản phẩm + biến thể (giá gốc > giá bán, không trùng SKU, quy tắc tồn kho khi sửa).
 * - Tính phần thay đổi tối thiểu của biến thể (variantChanges), dựng cây danh mục, chuẩn hoá thuộc tính,
 *   ánh xạ key lỗi từ express-validator và tự xoá lỗi cũ ngay khi người dùng chỉnh sửa ô đó.
 */

import { describe, expect, it } from 'vitest';
import {
  attributeValues,
  categoryPathOptions,
  dropFixedErrors,
  normalizeErrorKeys,
  parseMoney,
  parseProductsQuery,
  priceRange,
  productsApiPath,
  productsHref,
  stockSummary,
  validateProductForm,
  variantChanges,
  type ProductFormValues,
  type VariantForm,
} from '../lib/adminProducts';
import type { AdminCategory } from '../lib/types';

// Hàm tạo dữ liệu mẫu cho 1 biến thể sản phẩm (VariantForm), có thể ghi đè trường cần test.
const v = (over: Partial<VariantForm> = {}): VariantForm => ({
  id: 'v1',
  label: 'Gói 1kg',
  sku: 'HAT-1',
  price: '120000',
  compareAtPrice: '',
  stock: '5',
  reserved: 0,
  ...over,
});

// Hàm tạo dữ liệu mẫu cho form sản phẩm hoàn chỉnh (mặc định có 1 biến thể mới chưa lưu id: null).
const form = (over: Partial<ProductFormValues> = {}): ProductFormValues => ({
  name: 'Hạt cho chó',
  slug: 'hat-cho-cho',
  brand: '',
  description: '',
  status: 'draft',
  categoryId: 'c1',
  attributes: {},
  variants: [v({ id: null })],
  ...over,
});

// Chuẩn hoá khoảng trắng không ngắt dòng (NBSP từ Intl.NumberFormat) thành dấu cách thường để so sánh chuỗi tiền tệ ổn định.
const plain = (s: string) => s.replace(/\s/g, ' ');

// Nhóm test kiểm tra đồng bộ bộ lọc danh sách sản phẩm giữa URL trình duyệt và query gửi lên API.
describe('products query', () => {
  // Bối cảnh: URL chứa đủ bộ lọc (trạng thái, danh mục, từ khoá có khoảng trắng, trang 2)
  // → gọi parseProductsQuery(), productsHref() và productsApiPath() →
  // Mong đợi: đọc đúng tham số, lược bỏ tham số mặc định khi tạo href, và ánh xạ sang tên query của backend.
  it('reads and writes the URL, leaving defaults out', () => {
    const q = parseProductsQuery(
      new URLSearchParams('trang-thai=draft&danh-muc=cho&q=%20pate%20&page=2'),
    );
    expect(q).toEqual({ status: 'draft', category: 'cho', q: 'pate', page: 2 });
    expect(productsHref({ ...q, page: 1 })).toBe(
      '/admin/san-pham?trang-thai=draft&danh-muc=cho&q=pate',
    );
    expect(productsHref({ status: null, category: null, q: '', page: 1 })).toBe('/admin/san-pham');
    expect(productsApiPath(q)).toBe(
      '/products/admin/list?status=draft&categorySlug=cho&search=pate&page=2&pageSize=20',
    );
  });

  // Bối cảnh: URL có trạng thái không tồn tại và số trang âm → gọi parseProductsQuery() →
  // Mong đợi: bỏ qua giá trị hỏng và trả về bộ lọc mặc định.
  it('falls back on unknown or broken values', () => {
    expect(parseProductsQuery(new URLSearchParams('trang-thai=xoa&page=-3'))).toEqual({
      status: null,
      category: null,
      q: '',
      page: 1,
    });
  });

  // Bối cảnh: từ khoá tìm kiếm chỉ có 1 ký tự ('a') → gọi productsApiPath() →
  // Mong đợi: không gửi tham số search lên backend vì API yêu cầu tối thiểu 2 ký tự.
  it('does not send a one-letter search (the API needs 2 characters)', () => {
    expect(productsApiPath({ status: null, category: null, q: 'a', page: 1 })).toBe(
      '/products/admin/list?page=1&pageSize=20',
    );
  });
});

// Nhóm test kiểm tra hiển thị khoảng giá, thống kê tồn kho và phân tích số tiền nhập tay.
describe('price and stock', () => {
  // Bối cảnh: sản phẩm có nhiều mức giá khác nhau, cùng 1 mức giá, hoặc chưa có biến thể nào
  // → gọi priceRange() →
  // Mong đợi: hiển thị từ giá thấp nhất đến cao nhất, gộp thành 1 giá nếu bằng nhau, và '—' nếu danh sách rỗng.
  it('shows the cheapest and dearest variant', () => {
    expect(plain(priceRange([{ price: 590000 }, { price: 28000 }]))).toBe('28.000 ₫ – 590.000 ₫');
    expect(plain(priceRange([{ price: 28000 }, { price: 28000 }]))).toBe('28.000 ₫');
    expect(priceRange([])).toBe('—');
  });

  // Bối cảnh: sản phẩm có nhiều biến thể với tổng tồn (stockQuantity) và số đang giữ chỗ (reservedQuantity)
  // → gọi stockSummary() →
  // Mong đợi: cộng dồn stock, reserved và tính đúng số còn bán được (sellable = stock - reserved).
  it('adds up stock and what can still be sold', () => {
    expect(
      stockSummary([
        { stockQuantity: 30, reservedQuantity: 2 },
        { stockQuantity: 4, reservedQuantity: 0 },
      ]),
    ).toEqual({ stock: 34, reserved: 2, sellable: 32 });
  });

  // Bối cảnh: chuỗi tiền có dấu chấm phân cách nghìn, số 0 có khoảng trắng, chữ viết tắt '12.5k' và số vượt trần 2 tỷ
  // → gọi parseMoney() →
  // Mong đợi: đổi thành số nguyên với đầu vào hợp lệ và trả về null với chuỗi không phải số nguyên hợp lệ / vượt trần.
  it('reads money typed with or without dots', () => {
    expect(parseMoney('120.000')).toBe(120000);
    expect(parseMoney(' 0 ')).toBe(0);
    expect(parseMoney('12.5k')).toBeNull();
    expect(parseMoney('2000000001')).toBeNull();
  });
});

// Nhóm test kiểm tra hàm validateProductForm cho cả chế độ tạo mới ('create') và chỉnh sửa ('edit').
describe('validateProductForm', () => {
  // Bối cảnh: form sản phẩm mới có đủ dữ liệu hợp lệ → gọi validateProductForm(..., 'create') →
  // Mong đợi: không có lỗi nào (trả về {}).
  it('accepts a complete product', () => {
    expect(validateProductForm(form(), 'create')).toEqual({});
  });

  // Bối cảnh: nhiều trường bị sai đồng thời (tên rỗng, slug có dấu, thiếu danh mục, biến thể lỗi sku/giá/tồn kho)
  // → gọi validateProductForm(..., 'create') →
  // Mong đợi: gom đủ key lỗi tương ứng cho từng ô bị sai (bao gồm key có chỉ số variants.0.*).
  it('points at each wrong field', () => {
    const e = validateProductForm(
      form({
        name: ' ',
        slug: 'Có Dấu',
        categoryId: '',
        variants: [
          v({
            id: null,
            sku: '',
            price: 'abc',
            compareAtPrice: '1000',
            stock: '-1',
          }),
        ],
      }),
      'create',
    );
    expect(Object.keys(e).sort()).toEqual(
      ['categoryId', 'name', 'slug', 'variants.0.price', 'variants.0.sku', 'variants.0.stock'].sort(),
    );
  });

  // Bối cảnh: giá gốc (compareAtPrice) thấp hơn giá bán (100000 < 120000) so với lớn hơn giá bán (150.000 > 120000)
  // → gọi validateProductForm(..., 'create') →
  // Mong đợi: báo lỗi ở variants.0.compareAtPrice khi giá gốc <= giá bán, và hợp lệ khi lớn hơn.
  it('wants the old price above the selling price', () => {
    expect(
      validateProductForm(
        form({ variants: [v({ id: null, compareAtPrice: '100000' })] }),
        'create',
      )['variants.0.compareAtPrice'],
    ).toBeDefined();
    expect(
      validateProductForm(
        form({ variants: [v({ id: null, compareAtPrice: '150.000' })] }),
        'create',
      ),
    ).toEqual({});
  });

  // Bối cảnh: hai biến thể trong cùng một sản phẩm có chung mã SKU ('HAT-1') → gọi validateProductForm() →
  // Mong đợi: báo lỗi trùng SKU ngay trên dòng biến thể thứ hai (variants.1.sku).
  it('refuses two variants with the same SKU', () => {
    expect(
      validateProductForm(form({ variants: [v({ id: null }), v({ id: null })] }), 'create')[
        'variants.1.sku'
      ],
    ).toBeDefined();
  });

  // Bối cảnh: đang sửa sản phẩm ('edit') với biến thể đã lưu (có id) và ô stock để trống → gọi validateProductForm() →
  // Mong đợi: bỏ qua kiểm tra stock vì tồn kho của biến thể đã lưu là chỉ đọc (cập nhật qua luồng nhập/xuất kho riêng).
  it('does not check the stock of saved variants (read-only when editing)', () => {
    expect(validateProductForm(form({ variants: [v({ stock: '' })] }), 'edit')).toEqual({});
  });
});

// Nhóm test kiểm tra hàm tính diff cho các biến thể đã tồn tại để chỉ gửi phần thực sự thay đổi lên API PATCH.
describe('variantChanges', () => {
  // Bối cảnh: so sánh danh sách biến thể trước và sau khi sửa (đổi giá, giữ nguyên biến thể khác, thêm biến thể mới, đổi nhãn, xoá giá gốc)
  // → gọi variantChanges() →
  // Mong đợi: bỏ qua biến thể mới (id: null) và biến thể không đổi; chỉ trả về id cùng các field đã thay đổi (xoá giá gốc thành null).
  it('sends only the saved variants whose label or prices changed', () => {
    const before = [v(), v({ id: 'v2', sku: 'HAT-2' })];
    const after = [
      v({ price: '125.000' }),
      v({ id: 'v2', sku: 'HAT-2' }),
      v({ id: null, sku: 'NEW' }),
    ];
    expect(variantChanges(before, after)).toEqual([{ id: 'v1', body: { price: 125000 } }]);
    expect(variantChanges([v()], [v({ label: 'Gói 2kg' })])).toEqual([
      { id: 'v1', body: { label: 'Gói 2kg' } },
    ]);
    expect(
      variantChanges([v({ compareAtPrice: '150000' })], [v({ compareAtPrice: '' })]),
    ).toEqual([{ id: 'v1', body: { compareAtPrice: null } }]);
  });
});

// Nhóm test kiểm tra dựng danh sách lựa chọn danh mục theo cấu trúc cây cha → con.
describe('category picker', () => {
  // Hàm trợ giúp tạo nhanh một bản ghi AdminCategory với các bộ đếm mặc định bằng 0.
  const c = (id: string, slug: string, name: string, parentId: string | null): AdminCategory => ({
    id,
    slug,
    name,
    parentId,
    description: null,
    sortOrder: 0,
    _count: { products: 0, blogPosts: 0, galleryItems: 0, children: 0 },
  });

  // Bối cảnh: danh sách danh mục phẳng gồm nhánh 'petshop' nhiều cấp và nhánh khác ('gomsu')
  // → gọi categoryPathOptions(rows, 'petshop') →
  // Mong đợi: chỉ lấy các danh mục con thuộc 'petshop', sắp xếp cha trước con sau và nối tên bằng ' › '.
  it('labels every shop category with its full path, parents first', () => {
    const rows = [
      c('r', 'petshop', 'Shop', null),
      c('a', 'cho', 'Chó', 'r'),
      c('b', 'cho-thuc-an', 'Thức ăn', 'a'),
      c('d', 'hat', 'Hạt cho chó', 'b'),
      c('g', 'gomsu', 'Gốm', null),
    ];
    expect(categoryPathOptions(rows, 'petshop')).toEqual([
      { id: 'a', slug: 'cho', label: 'Chó' },
      { id: 'b', slug: 'cho-thuc-an', label: 'Chó › Thức ăn' },
      { id: 'd', slug: 'hat', label: 'Chó › Thức ăn › Hạt cho chó' },
    ]);
  });
});

// Nhóm test kiểm tra chuẩn hoá các thuộc tính động (attributes) theo định nghĩa kiểu dữ liệu của danh mục.
describe('attributeValues', () => {
  // Bối cảnh: giá trị form gồm số viết dấu phẩy ('1,5'), chuỗi có khoảng trắng hai đầu và trường để trống
  // → gọi attributeValues() →
  // Mong đợi: loại bỏ trường trống, trim chuỗi text và chuyển trường kiểu 'number' sang kiểu số JavaScript (1.5).
  it('drops empty fields and stores numbers as numbers', () => {
    const defs = [
      { attributeKey: 'weight', attributeType: 'number' },
      { attributeKey: 'origin', attributeType: 'text' },
      { attributeKey: 'flavor', attributeType: 'text' },
    ];
    expect(
      attributeValues({ weight: '1,5', origin: ' Thái Lan ', flavor: '' }, defs),
    ).toEqual({
      weight: 1.5,
      origin: 'Thái Lan',
    });
  });
});

// Nhóm test kiểm tra chuyển đổi tên field lỗi từ express-validator sang định dạng key mà form frontend đang dùng.
describe('normalizeErrorKeys', () => {
  // Bối cảnh: backend trả về key mảng kiểu 'variants[0].sku' → gọi normalizeErrorKeys() →
  // Mong đợi: đổi thành dạng dấu chấm 'variants.0.sku' và giữ nguyên các field đơn như 'name'.
  it('maps express-validator array paths onto the form field names', () => {
    expect(normalizeErrorKeys({ 'variants[0].sku': 'SKU từ 1 đến 64 ký tự', name: 'x' })).toEqual({
      'variants.0.sku': 'SKU từ 1 đến 64 ký tự',
      name: 'x',
    });
  });

  // Bối cảnh: backend báo lỗi ở field 'stockQuantity' → gọi normalizeErrorKeys() →
  // Mong đợi: ánh xạ sang tên field 'stock' tương ứng trên form frontend.
  it('puts a stock error under the field the form calls "stock"', () => {
    expect(
      normalizeErrorKeys({ 'variants[2].stockQuantity': 'Tồn đầu không hợp lệ' }),
    ).toEqual({
      'variants.2.stock': 'Tồn đầu không hợp lệ',
    });
  });
});

// Nhóm test kiểm tra cơ chế tự động xoá thông báo lỗi cũ khi người dùng sửa trường hoặc xoá dòng biến thể.
describe('dropFixedErrors', () => {
  // Bối cảnh: đang có lỗi ở 4 ô; người dùng sửa 'name' và 'variants.1.price' → gọi dropFixedErrors() →
  // Mong đợi: xoá lỗi ở 2 ô vừa sửa, vẫn giữ lại lỗi của các ô chưa đụng tới ('slug', 'variants.0.sku').
  it('forgets the error of a field once it is edited, keeps the others', () => {
    const errors = { name: 'x', slug: 'x', 'variants.0.sku': 'x', 'variants.1.price': 'x' };
    const before = form({ variants: [v({ id: null }), v({ id: null, sku: 'B' })] });
    const after = {
      ...before,
      name: 'Tên mới',
      variants: [before.variants[0], { ...before.variants[1], price: '1' }],
    };
    expect(dropFixedErrors(errors, before, after)).toEqual({
      slug: 'x',
      'variants.0.sku': 'x',
    });
  });

  // Bối cảnh: có 3 dòng biến thể (A, B, C) với lỗi ở dòng 1 và dòng 2; người dùng xoá dòng ở giữa (B)
  // → gọi dropFixedErrors() →
  // Mong đợi: xoá lỗi của dòng B đã bị xoá và tự đánh lại chỉ số lỗi của dòng C từ variants.2.* thành variants.1.*.
  it('drops the errors of a removed variant row and renumbers the rows below it', () => {
    const before = form({
      variants: [
        v({ id: null, sku: 'A' }),
        v({ id: null, sku: 'B' }),
        v({ id: null, sku: 'C' }),
      ],
    });
    const after = { ...before, variants: [before.variants[0], before.variants[2]] };
    expect(
      dropFixedErrors({ 'variants.1.sku': 'x', 'variants.2.price': 'y' }, before, after),
    ).toEqual({
      'variants.1.price': 'y',
    });
  });
});
