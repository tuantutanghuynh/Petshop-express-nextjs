// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
import { ORDER_STATUS } from '../../../constants/order';
import prisma from '../../../services/prisma';
import { createBrand, createProduct } from './factories';

/**
 * Tập hợp các helper dùng chung cho bộ test đánh giá sản phẩm (product reviews)
 * chạy trên database thật: tạo nhanh đơn hàng đủ điều kiện review, sản phẩm mẫu,
 * URL ảnh hợp lệ và hàm đối chiếu bộ đếm đánh giá của sản phẩm.
 */

let n = 0;

/**
 * Tạo trực tiếp trong DB một đơn hàng thuộc về `userId` gồm 1 sản phẩm của `variantId`
 * với trạng thái chỉ định (mặc định là `COMPLETED` — trạng thái được phép gửi đánh giá).
 */
export async function orderWith(
  userId: string,
  variantId: string,
  orderStatus: string = ORDER_STATUS.COMPLETED,
) {
  n += 1;

  return prisma.order.create({
    data: {
      code: `RV${Date.now()}${n}`,
      userId,
      brandSlug: 'petshop',
      orderStatus,
      paymentMethod: 'COD',
      subtotal: 50_000,
      grandTotal: 50_000,
      shippingAddress: {
        fullName: 'A',
        phone: '0900000000',
        address: 'x',
      },
      items: {
        create: [
          {
            variantId,
            productName: 'P',
            sku: `S${n}`,
            unitPrice: 50_000,
            quantity: 1,
            lineTotal: 50_000,
          },
        ],
      },
    },
  });
}

/**
 * Tạo nhanh brand/danh mục mặc định và một sản phẩm đang hoạt động
 * để sử dụng trong các kịch bản kiểm thử đánh giá.
 */
export async function productForReview(name = 'Hạt mèo') {
  const { child } = await createBrand();
  return createProduct(child.id, { name });
}

/**
 * Sinh URL ảnh review giả lập đúng định dạng Cloudinary của hệ thống
 * để vượt qua bước kiểm tra domain/format ảnh trong test.
 */
export const IMG = (i = 1) =>
  `https://res.cloudinary.com/test-cloud/image/upload/v1/miniecom-petshop/reviews/p${i}.jpg`;

/**
 * Đối chiếu hai nguồn dữ liệu đánh giá của một sản phẩm:
 * - `stored`: bộ đếm `reviewCount` và `ratingSum` được lưu sẵn trên bảng `Product`.
 * - `actual`: số lượng và tổng điểm tính trực tiếp từ các review ở trạng thái `APPROVED`.
 *
 * Hai giá trị này luôn phải khớp nhau sau mọi thao tác tạo, sửa, duyệt hoặc xóa review.
 */
export async function countersMatch(productId: string) {
  // Truy vấn song song bảng Product và bảng ProductReview để lấy giá trị đối chiếu.
  const [p, agg] = await Promise.all([
    prisma.product.findUniqueOrThrow({
      where: { id: productId },
      select: { reviewCount: true, ratingSum: true },
    }),
    prisma.productReview.aggregate({
      where: { productId, status: 'APPROVED' },
      _count: true,
      _sum: { rating: true },
    }),
  ]);

  return {
    stored: p,
    actual: {
      reviewCount: agg._count,
      ratingSum: agg._sum.rating ?? 0,
    },
  };
}
