// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 1/5] Xem: docs/REBUILD_INDEX.md
// Quản lý trạng thái URL cho các trang danh sách sản phẩm (unit test tại test/catalogParams.test.ts).
// URL là nguồn trạng thái duy nhất cho sắp xếp, phân trang và tìm kiếm để link chia sẻ được, nút
// back/forward hoạt động đúng và server render chuẩn. Các giá trị mặc định được lược khỏi URL để
// mỗi trạng thái danh sách chỉ có duy nhất một địa chỉ.

// Danh sách kiểu sắp xếp hợp lệ, khớp whitelist phía backend (backend/utils/searchText.ts PRODUCT_SORTS).
export const PRODUCT_SORTS = ['-createdAt', 'price', '-price'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];
export const DEFAULT_SORT: ProductSort = '-createdAt';

// Nhãn tiếng Việt tương ứng với từng lựa chọn sắp xếp trên giao diện.
export const SORT_LABELS: Record<ProductSort, string> = {
  '-createdAt': 'Mới nhất',
  price: 'Giá thấp → cao',
  '-price': 'Giá cao → thấp',
};

// Kiểm tra tham số `?sort=`: giá trị mặc định không bao giờ xuất hiện trên URL, nên
// `?sort=-createdAt` bị từ chối (trả null) để tránh tồn tại hai địa chỉ trùng nhau cho trang 1.
export function parseSortParam(raw: string | string[] | undefined): ProductSort | null {
  if (raw === undefined) {
    return DEFAULT_SORT;
  }
  if (typeof raw !== 'string' || raw === DEFAULT_SORT) {
    return null;
  }
  return (PRODUCT_SORTS as readonly string[]).includes(raw) ? (raw as ProductSort) : null;
}

// Xây dựng URL danh sách sản phẩm từ trạng thái lọc/sắp xếp/phân trang, bỏ qua các giá trị mặc định.
export function listHref(
  basePath: string,
  state: {
    q?: string;
    category?: string;
    brand?: string;
    sort?: ProductSort;
    page?: number;
  },
): string {
  const params = new URLSearchParams();
  if (state.q) {
    params.set('q', state.q);
  }
  if (state.category) {
    params.set('danh-muc', state.category);
  }
  if (state.brand) {
    params.set('thuong-hieu', state.brand);
  }
  if (state.sort && state.sort !== DEFAULT_SORT) {
    params.set('sort', state.sort);
  }
  if (state.page && state.page > 1) {
    params.set('page', String(state.page));
  }
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

// Chuẩn hoá từ khoá tìm kiếm mà backend chấp nhận (2–100 ký tự sau khi gộp khoảng trắng), hoặc null.
export function parseSearchQuery(raw: string | string[] | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const q = raw.trim().replace(/\s+/g, ' ');
  return q.length >= 2 && q.length <= 100 ? q : null;
}

// Đọc tham số `?danh-muc=<slug>` trên trang tìm kiếm; giá trị rỗng (lựa chọn "tất cả") coi như không lọc.
export function parseCategoryParam(
  raw: string | string[] | undefined,
): string | undefined | null {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  return typeof raw === 'string' && /^[a-z0-9-]{1,80}$/.test(raw) ? raw : null;
}

// Đọc tham số `?thuong-hieu=<name>` trên trang danh mục (thương hiệu nổi bật ở mega menu).
// Giữ đúng giới hạn như API: một giá trị duy nhất, dài 1–100 ký tự sau khi cắt khoảng trắng.
export function parseBrandParam(
  raw: string | string[] | undefined,
): string | undefined | null {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const brand = raw.trim();
  return brand.length >= 1 && brand.length <= 100 ? brand : null;
}
