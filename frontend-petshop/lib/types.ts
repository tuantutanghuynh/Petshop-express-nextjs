// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 4/11] Xem: docs/REBUILD_INDEX.md
// Định nghĩa các kiểu dữ liệu TypeScript cho phản hồi API từ backend.
// Mọi endpoint đều bọc dữ liệu trong cùng một khung ApiEnvelope<T> (xem backend/utils/ApiResponse.ts).

// ---- [Giai đoạn 7 — Nền móng Frontend] Envelope & lỗi chuẩn từ backend ----
// Thông tin lỗi chuẩn trả về từ backend.
export interface ApiError {
  code: string;
  message: string;
  details: unknown;
}

// Khung phản hồi chuẩn cho mọi API.
export interface ApiEnvelope<T, M = null> {
  data: T;
  meta: M;
  error: ApiError | null;
}

// Thông tin phân trang trong trường meta.
export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
}

// ---- [Giai đoạn 11 — Nội dung Public: Blog & Gallery] ----
// Thông tin tác giả bài viết blog.
export interface Author {
  id: string;
  fullName: string | null;
}

// Bài viết blog trả về từ GET /blog và GET /blog/:slug.
export interface BlogPost {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  content: string;
  coverImageUrl: string | null;
  status: string;
  seoTitle: string | null;
  seoDescription: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  author?: Author;
  // Chủ đề bài viết (dùng chung bảng Category), đi kèm trong GET /blog và /blog/:slug.
  category?: {
    id: string;
    name: string;
    slug: string;
  } | null;
}

// Một mục hình ảnh trong thư viện ảnh (gallery).
export interface GalleryItem {
  id: string;
  title: string | null;
  imageUrl: string;
  altText: string;
}

// ---- [Giai đoạn 8 — BFF & Auth] Token xác thực ----
// Cặp token xác thực sau khi đăng nhập hoặc làm mới phiên.
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

// ---- [Giai đoạn 12A — Admin Upload] ----
// Kết quả trả về sau khi tải tệp ảnh lên server.
export interface UploadResult {
  url: string;
}

// ---- [Giai đoạn 9 & 10 — Storefront: Danh mục, Sản phẩm & Biến thể] ----
// Các kiểu dữ liệu danh mục và sản phẩm từ GET /api/v1/products (biến thể sắp theo giá tăng dần, ảnh theo position) và GET /api/v1/categories.
export interface ProductImage {
  id: string;
  url: string;
  altText: string | null;
  position: number;
}

// Biến thể sản phẩm (SKU, giá bán, tồn kho và thuộc tính biến thể).
export interface ProductVariant {
  id: string;
  sku: string;
  price: number;
  compareAtPrice: number | null;
  stockQuantity: number;
  reservedQuantity: number;
  variantAttributes: { label?: string } & Record<string, unknown>;
  imageUrl: string | null;
}

// Định nghĩa một thuộc tính thông số kỹ thuật gắn với danh mục.
export interface CategoryAttribute {
  id: string;
  attributeKey: string;
  attributeLabel: string;
}

// Danh mục sản phẩm / bài viết.
export interface Category {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
  // Thứ tự hiển thị giữa các danh mục cùng cấp; GET /categories đã sắp xếp sẵn theo trường này.
  sortOrder?: number;
  // Có trong GET /categories và GET /products/:slug (dùng cho bảng thông số), không có trong danh sách sản phẩm.
  attributes?: CategoryAttribute[];
}

// [Giai đoạn 12C — Admin Danh mục] Dữ liệu danh mục trong trang quản trị (GET /categories/admin/list) kèm số lượng bản ghi đang tham chiếu.
export interface AdminCategory extends Category {
  _count: {
    products: number;
    blogPosts: number;
    galleryItems: number;
    children: number;
  };
}

// Thông tin sản phẩm công khai trên cửa hàng.
export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  brand: string | null;
  status: string;
  updatedAt: string;
  // Giá trị thông số kỹ thuật theo khóa CategoryAttribute.attributeKey.
  attributes: Record<string, unknown>;
  category: Category;
  images: ProductImage[];
  variants: ProductVariant[];
  // Chỉ tính các đánh giá đã duyệt (ADR-027): điểm trung bình = ratingSum / reviewCount. Optional để tương thích fixture cũ.
  reviewCount?: number;
  ratingSum?: number;
  // Chỉ có ở GET /products/:slug: danh sách "Thường mua kèm" do admin chọn, đang bán và giữ đúng thứ tự (ADR-026).
  related?: RelatedProduct[];
}

// Dữ liệu rút gọn cho thẻ sản phẩm gợi ý mua kèm.
export type RelatedProduct = Pick<
  Product,
  'id' | 'name' | 'slug' | 'brand' | 'images' | 'variants'
>;

// [Giai đoạn 12C — Admin Sản phẩm] Dữ liệu sản phẩm trong trang quản trị (GET /products/admin/:id), bao gồm mọi trạng thái và kiểu thuộc tính của danh mục.
export interface AdminProduct extends Omit<Product, 'category' | 'related'> {
  categoryId: string;
  category: Category & {
    attributes: (CategoryAttribute & { attributeType: string })[];
  };
  // Gồm toàn bộ sản phẩm liên kết bất kể trạng thái để quản trị viên thấy và gỡ các sản phẩm đang bị ẩn.
  related?: {
    id: string;
    name: string;
    slug: string;
    status: string;
  }[];
}

// ---- [Giai đoạn 9 — Cấu hình động CMS] ----
// Bản đồ cấu hình cửa hàng từ GET /api/v1/settings (giá trị là chuỗi, dữ liệu phức tạp lưu dạng JSON).
export type SiteSettings = Record<string, string>;

// ---- [Giai đoạn 10 — Luồng mua sắm: Giỏ hàng, Đơn hàng & Tài khoản khách] ----
// Một dòng trong giỏ hàng (GET /api/v1/cart).
// available = stockQuantity - reservedQuantity; warnings do backend tính (UNAVAILABLE | OUT_OF_STOCK | INSUFFICIENT_STOCK) và phải xử lý trước khi đặt hàng.
export interface CartLine {
  id: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  available: number;
  warnings: string[];
  variant: {
    id: string;
    sku: string;
    variantAttributes: Record<string, unknown>;
    imageUrl: string | null;
  };
  product: {
    id: string;
    name: string;
    slug: string;
  };
}

// Toàn bộ trạng thái giỏ hàng hiện tại.
export interface Cart {
  id: string | null;
  brandSlug: string;
  items: CartLine[];
  subtotal: number;
  hasIssues: boolean;
}

// Địa chỉ giao hàng gắn với đơn hàng.
export interface ShippingAddress {
  fullName: string;
  phone: string;
  addressLine: string;
  city: string;
}

// Một dòng sản phẩm trong đơn hàng (dữ liệu snapshot tại thời điểm đặt hàng).
export interface OrderItem {
  id: string;
  // Chỉ có ở GET /orders/:code để mở nút "Viết đánh giá"; bằng null nếu sản phẩm đã bị xóa.
  product?: {
    id: string;
    slug: string;
  } | null;
  productName: string;
  sku: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

// Thông tin chi tiết đơn hàng từ GET /api/v1/orders và GET /api/v1/orders/:code.
export interface Order {
  id: string;
  code: string;
  orderStatus: string;
  paymentMethod: 'COD' | 'BANK_TRANSFER' | string;
  paymentStatus: string;
  subtotal: number;
  shippingFee: number;
  grandTotal: number;
  shippingAddress: ShippingAddress;
  note: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  createdAt: string;
  items: OrderItem[];
}

// Thông tin tài khoản khách hàng đang đăng nhập.
export interface Customer {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
}

// ---- [Giai đoạn 12B — Admin Tổng quan, Đơn hàng, Báo giá & Liên hệ] ----
// Dòng tóm tắt đơn hàng dùng trên dashboard quản trị (GET /orders/admin/list).
export interface AdminOrderSummary {
  id: string;
  code: string;
  grandTotal: number;
  expiresAt: string | null;
}

// Dòng tóm tắt yêu cầu báo giá trên dashboard quản trị (GET /quote-requests/admin/list).
export interface QuoteRequestSummary {
  id: string;
  customerName: string;
  phone: string;
  items: unknown[];
  createdAt: string;
}

// Thống kê yêu cầu báo giá (GET /quote-requests/admin/stats); conversionRate đã ở đơn vị phần trăm.
export interface QuoteStats {
  totalRequests: number;
  closedCount: number;
  revenue: number;
  averageOrderValue: number;
  conversionRate: number;
}

// Đơn hàng kèm thông tin tài khoản khách đặt trong trang quản lý đơn hàng (GET /orders/admin/list).
export interface AdminOrder extends Order {
  user: {
    id: string;
    email: string;
    fullName: string | null;
  } | null;
}

// Yêu cầu báo giá chi tiết trong trang quản trị báo giá (GET /quote-requests/admin/list).
export interface AdminQuote {
  id: string;
  customerName: string;
  phone: string;
  email: string | null;
  address: string | null;
  note: string | null;
  items: {
    productName: string;
    variantLabel: string | null;
    sku: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
  status: string;
  finalAmount: number | null;
  closedAt: string | null;
  createdAt: string;
}

// Tin nhắn liên hệ của khách hàng trong trang quản trị (GET /contact/admin/list).
export interface AdminContactMessage {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  subject: string | null;
  message: string;
  isRead: boolean;
  createdAt: string;
}

// ---- [Giai đoạn 12D — Admin Bản tin & Subscribers] ----
// Người đăng ký nhận bản tin trong trang quản trị (GET /newsletter/subscribers); không bao giờ trả về hash của token.
export interface NewsletterSubscriber {
  id: string;
  email: string;
  status: 'PENDING' | 'CONFIRMED' | 'UNSUBSCRIBED';
  consentAt: string;
  confirmedAt: string | null;
  unsubscribedAt: string | null;
  createdAt: string;
}

// ---- [Giai đoạn 12C — Admin Sổ kho Inventory Ledger] ----
// Lịch sử biến động tồn kho của một biến thể (GET /products/variants/:id/stock-movements).
// Trường order có giá trị với SALE / CANCEL_RESTOCK; trường user có giá trị khi quản trị viên điều chỉnh thủ công.
export interface StockMovement {
  id: string;
  delta: number;
  quantityAfter: number;
  reason: string;
  note: string | null;
  orderId: string | null;
  order: { code: string } | null;
  createdAt: string;
  user: {
    id: string;
    fullName: string | null;
    email: string;
  } | null;
}

// ---- [Giai đoạn 12D — Admin Chiến dịch Bản tin] ----
// Chiến dịch gửi email newsletter (spec 2026-11-10).
// GET /newsletter/campaigns trả về CampaignSummary; GET /newsletter/campaigns/:id bổ sung preheader, content, featured và featuredItems.
export type CampaignStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'CANCELLED';

export type FeaturedRef = {
  type: 'post' | 'product';
  id: string;
};

// Thông tin tóm tắt một chiến dịch newsletter.
export interface CampaignSummary {
  id: string;
  subject: string;
  status: CampaignStatus;
  isAdvertising: boolean;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  unsubscribeCount: number;
  createdAt: string;
  updatedAt: string;
}

// Thông tin đầy đủ của một chiến dịch newsletter kèm nội dung và các mục nổi bật.
export interface Campaign extends CampaignSummary {
  preheader: string | null;
  content: string;
  featured: FeaturedRef[];
  featuredItems: (FeaturedRef & {
    title: string | null;
    available: boolean;
  })[];
}

// ---- [Giai đoạn 10 — Đánh giá Public & Giai đoạn 12B — Admin Kiểm duyệt Đánh giá] ----
// Đánh giá sản phẩm (ADR-027); dữ liệu công khai không bao giờ kèm email tác giả.
export type ReviewStatus = 'PENDING' | 'APPROVED' | 'HIDDEN';

// Đánh giá đã duyệt hiển thị công khai trên trang sản phẩm.
export interface PublicReview {
  id: string;
  rating: number;
  content: string;
  images: string[];
  authorName: string;
  adminReply: string | null;
  adminReplyAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// Thống kê tổng quan đánh giá của một sản phẩm.
export interface ReviewSummary {
  count: number;
  average: number;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  withImages: number;
}

// Đánh giá do chính người dùng hiện tại viết cho một sản phẩm.
export interface OwnReview {
  id: string;
  productId: string;
  rating: number;
  content: string;
  images: string[];
  status: ReviewStatus;
  adminReply: string | null;
  createdAt: string;
  updatedAt: string;
}

// Dòng đánh giá trong trang kiểm duyệt quản trị (GET /reviews/admin); chỉ admin mới thấy email khách hàng.
export interface AdminReview {
  id: string;
  rating: number;
  content: string;
  images: string[];
  status: ReviewStatus;
  adminReply: string | null;
  adminReplyAt: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  product: {
    id: string;
    name: string;
    slug: string;
  };
  user: {
    id: string;
    fullName: string | null;
    email: string;
  };
}
