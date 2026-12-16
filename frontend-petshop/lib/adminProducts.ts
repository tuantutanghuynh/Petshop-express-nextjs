// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Quy tắc xử lý, kiểm tra hợp lệ và đồng bộ URL/API cho các màn hình quản lý sản phẩm
// tại /admin/san-pham (đối chiếu với test/adminProducts.test.ts và routes/product.route.ts).

import { buildAdminTree, type AdminNode } from './adminCategories';
import type { FieldErrors } from './forms';
import { formatVnd } from './storefront';
import type { AdminCategory } from './types';
import { TEMPLATE_HINT, hasTemplateHints } from './productTemplates';

// Danh sách trạng thái sản phẩm hiển thị trên giao diện quản trị.
export const PRODUCT_STATUSES = [
  { key: 'active', label: 'Đang bán' },
  { key: 'draft', label: 'Nháp' },
  { key: 'archived', label: 'Lưu trữ' },
] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number]['key'];

export type ProductsQuery = {
  status: ProductStatus | null;
  category: string | null;
  q: string;
  page: number;
};

export const PRODUCTS_PAGE_SIZE = 20;
const MAX_PRICE = 2_000_000_000;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isStatus = (s: string | null): s is ProductStatus =>
  PRODUCT_STATUSES.some((x) => x.key === s);

// Chuyển mã trạng thái sản phẩm sang nhãn tiếng Việt để hiển thị.
export const statusLabel = (s: string): string =>
  PRODUCT_STATUSES.find((x) => x.key === s)?.label ?? s;

// Đọc tham số lọc, tìm kiếm và phân trang từ URL của trang danh sách sản phẩm.
export function parseProductsQuery(sp: URLSearchParams): ProductsQuery {
  const status = sp.get('trang-thai');
  const page = Number(sp.get('page'));

  return {
    status: isStatus(status) ? status : null,
    category: sp.get('danh-muc')?.trim() || null,
    q: (sp.get('q') ?? '').trim(),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

// Tạo đường dẫn URL cho trang /admin/san-pham từ bộ lọc hiện tại (bỏ qua giá trị mặc định).
export function productsHref(q: Partial<ProductsQuery>): string {
  const sp = new URLSearchParams();

  if (q.status) {
    sp.set('trang-thai', q.status);
  }
  if (q.category) {
    sp.set('danh-muc', q.category);
  }
  if (q.q?.trim()) {
    sp.set('q', q.q.trim());
  }
  if (q.page && q.page > 1) {
    sp.set('page', String(q.page));
  }

  const s = sp.toString();
  return s ? `/admin/san-pham?${s}` : '/admin/san-pham';
}

// Tạo đường dẫn gọi API danh sách sản phẩm admin.
// API hỗ trợ tìm kiếm không dấu nhưng yêu cầu từ khoá tối thiểu 2 ký tự.
export function productsApiPath(q: ProductsQuery): string {
  const sp = new URLSearchParams();

  if (q.status) {
    sp.set('status', q.status);
  }
  if (q.category) {
    sp.set('categorySlug', q.category);
  }
  if (q.q.length >= 2) {
    sp.set('search', q.q);
  }

  sp.set('page', String(q.page));
  sp.set('pageSize', String(PRODUCTS_PAGE_SIZE));

  return `/products/admin/list?${sp}`;
}

// Định dạng khoảng giá bán (thấp nhất – cao nhất) từ danh sách biến thể.
export function priceRange(variants: { price: number }[]): string {
  if (variants.length === 0) {
    return '—';
  }

  const prices = variants.map((x) => x.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);

  return lo === hi ? formatVnd(lo) : `${formatVnd(lo)} – ${formatVnd(hi)}`;
}

// Tổng hợp tổng tồn kho, số lượng đang giữ chỗ và số lượng có thể bán của các biến thể.
export function stockSummary(
  variants: { stockQuantity: number; reservedQuantity: number }[],
) {
  const stock = variants.reduce((s, x) => s + x.stockQuantity, 0);
  const reserved = variants.reduce((s, x) => s + x.reservedQuantity, 0);

  return { stock, reserved, sellable: stock - reserved };
}

// Chuyển chuỗi tiền tệ sang số nguyên VND; chấp nhận cả "120.000" lẫn "120000".
// Trả về null nếu không phải số nguyên hợp lệ hoặc vượt quá mức giá tối đa.
export function parseMoney(text: string): number | null {
  const digits = text.replace(/[.\s]/g, '');
  if (!/^\d+$/.test(digits)) {
    return null;
  }

  const n = Number(digits);
  return n <= MAX_PRICE ? n : null;
}

// Dữ liệu 1 dòng trong bảng biến thể: giá và tồn giữ dạng chuỗi khi đang nhập,
// còn `id` là null cho đến khi được lưu xuống backend.
export type VariantForm = {
  id: string | null;
  label: string;
  sku: string;
  price: string;
  compareAtPrice: string;
  stock: string;
  reserved: number;
};

// Toàn bộ giá trị của form tạo/sửa sản phẩm.
export type ProductFormValues = {
  name: string;
  slug: string;
  brand: string;
  description: string;
  status: string;
  categoryId: string;
  attributes: Record<string, string>;
  variants: VariantForm[];
};

// Kiểm tra hợp lệ phía client cho form sản phẩm (trùng khớp giới hạn ở backend
// để báo lỗi ngay trên từng trường trước khi gửi request).
export function validateProductForm(
  v: ProductFormValues,
  mode: 'create' | 'edit',
): FieldErrors {
  const e: FieldErrors = {};
  const name = v.name.trim();

  if (!name || name.length > 200) {
    e.name = 'Nhập tên sản phẩm (tối đa 200 ký tự)';
  }
  if (!SLUG.test(v.slug) || v.slug.length > 120) {
    e.slug = 'Slug chỉ gồm a-z, 0-9 và dấu - giữa các chữ';
  }
  if (!v.categoryId) {
    e.categoryId = 'Chọn danh mục';
  }

  // Không cho phép lưu nếu mô tả vẫn còn dòng gợi ý từ template (lib/productTemplates.ts).
  if (hasTemplateHints(v.description)) {
    e.description = `Còn dòng gợi ý (${TEMPLATE_HINT}) chưa thay bằng nội dung thật`;
  }

  const seen = new Set<string>();
  v.variants.forEach((x, i) => {
    const sku = x.sku.trim();
    if (!sku || sku.length > 64) {
      e[`variants.${i}.sku`] = 'Nhập SKU (tối đa 64 ký tự)';
    } else if (seen.has(sku)) {
      e[`variants.${i}.sku`] = 'SKU bị trùng';
    }
    seen.add(sku);

    const price = parseMoney(x.price);
    if (price === null) {
      e[`variants.${i}.price`] = 'Giá là số nguyên ≥ 0';
    }

    if (x.compareAtPrice.trim()) {
      const was = parseMoney(x.compareAtPrice);
      if (was === null || (price !== null && was <= price)) {
        e[`variants.${i}.compareAtPrice`] = 'Giá gạch phải lớn hơn giá bán';
      }
    }

    // Chỉ nhập tồn kho đầu kỳ khi tạo biến thể mới; biến thể đã lưu điều chỉnh tồn qua sổ kho (D2).
    if ((mode === 'create' || x.id === null) && !/^\d+$/.test(x.stock.trim())) {
      e[`variants.${i}.stock`] = 'Tồn đầu là số nguyên ≥ 0';
    }
  });

  return e;
}

type VariantPatch = {
  label?: string;
  price?: number;
  compareAtPrice?: number | null;
};

const oldPrice = (t: string) => (t.trim() ? parseMoney(t) : null);

// Tạo danh sách payload PATCH cho các biến thể đã lưu có thay đổi nhãn hoặc giá
// (các dòng biến thể mới tạo sẽ được POST riêng).
export function variantChanges(
  before: VariantForm[],
  after: VariantForm[],
): { id: string; body: VariantPatch }[] {
  const out: { id: string; body: VariantPatch }[] = [];

  for (const a of after) {
    const b = a.id ? before.find((x) => x.id === a.id) : undefined;
    if (!a.id || !b) {
      continue;
    }

    const body: VariantPatch = {};
    if (a.label.trim() !== b.label.trim()) {
      body.label = a.label.trim();
    }
    if (parseMoney(a.price) !== parseMoney(b.price)) {
      body.price = parseMoney(a.price) ?? 0;
    }
    if (oldPrice(a.compareAtPrice) !== oldPrice(b.compareAtPrice)) {
      body.compareAtPrice = oldPrice(a.compareAtPrice);
    }

    if (Object.keys(body).length > 0) {
      out.push({ id: a.id, body });
    }
  }

  return out;
}

// Chuyển cây danh mục thành danh sách phẳng có nhãn đường dẫn đầy đủ
// (ví dụ: "Chó › Thức ăn › Hạt cho chó"), sắp xếp danh mục cha trước con.
export function categoryPathOptions(
  rows: AdminCategory[],
  rootSlug: string,
): { id: string; slug: string; label: string }[] {
  const walk = (
    nodes: AdminNode[],
    prefix: string,
  ): { id: string; slug: string; label: string }[] =>
    nodes.flatMap((n) => {
      const label = prefix ? `${prefix} › ${n.name}` : n.name;
      return [{ id: n.id, slug: n.slug, label }, ...walk(n.children, label)];
    });

  return walk(buildAdminTree(rows, rootSlug).nodes, '');
}

// Chuẩn hoá thông số kỹ thuật trước khi lưu: bỏ trường rỗng và chuyển kiểu số ("1,5" → 1.5).
export function attributeValues(
  attrs: Record<string, string>,
  defs: { attributeKey: string; attributeType: string }[],
): Record<string, string | number> {
  const out: Record<string, string | number> = {};

  for (const d of defs) {
    const raw = (attrs[d.attributeKey] ?? '').trim();
    if (!raw) {
      continue;
    }

    const n = Number(raw.replace(',', '.'));
    out[d.attributeKey] = d.attributeType === 'number' && Number.isFinite(n) ? n : raw;
  }

  return out;
}

// Chuẩn hoá key lỗi từ express-validator ("variants[0].sku", "...stockQuantity")
// về đúng tên field trên form ("variants.0.sku", "...stock").
export function normalizeErrorKeys(errors: FieldErrors): FieldErrors {
  return Object.fromEntries(
    Object.entries(errors).map(([k, msg]) => [
      k.replace(/\[(\d+)\]/g, '.$1').replace(/^(variants\.\d+)\.stockQuantity$/, '$1.stock'),
      msg,
    ]),
  );
}

const ROW_FIELDS = ['label', 'sku', 'price', 'compareAtPrice', 'stock'] as const;

// Lọc lại các thông báo lỗi sau mỗi lần người dùng chỉnh sửa form:
// - Trường nào vừa thay đổi giá trị thì xoá lỗi của trường đó.
// - Khi thêm/xoá dòng biến thể, các lỗi còn lại đi theo đúng đối tượng dòng sang vị trí mới,
//   còn lỗi của dòng bị xoá cũng biến mất theo.
export function dropFixedErrors(
  errors: FieldErrors,
  before: ProductFormValues,
  after: ProductFormValues,
): FieldErrors {
  const out: FieldErrors = {};
  const sameRows = before.variants.length === after.variants.length;

  for (const [key, msg] of Object.entries(errors)) {
    const row = /^variants\.(\d+)\.(\w+)$/.exec(key);
    if (!row) {
      const field = key as keyof ProductFormValues;
      if (!(field in before) || before[field] === after[field]) {
        out[key] = msg;
      }
      continue;
    }

    const [i, field] = [Number(row[1]), row[2] as (typeof ROW_FIELDS)[number]];
    if (sameRows) {
      if (before.variants[i]?.[field] === after.variants[i]?.[field]) {
        out[key] = msg;
      }
    } else {
      // Tìm vị trí mới của cùng một dòng biến thể sau khi thêm hoặc xoá dòng.
      const to = after.variants.indexOf(before.variants[i]);
      if (to >= 0) {
        out[`variants.${to}.${field}`] = msg;
      }
    }
  }

  return out;
}
