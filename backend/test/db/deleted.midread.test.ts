// [Giai đoạn 5 — Backend Test: Giỏ hàng, Đơn hàng & Chống Race Condition] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử tình huống xung đột đồng thời (race condition) khi một sản phẩm bị xoá
 * đúng vào lúc khách hàng đang đọc giỏ hàng hoặc thực hiện thanh toán (checkout).
 *
 * Nguyên nhân cần kiểm tra:
 * Prisma đọc các dòng giỏ hàng (`CartItem`) và thông tin biến thể (`ProductVariant`)
 * bằng hai câu truy vấn SQL tách biệt. Nếu admin xoá sản phẩm đúng vào khoảng giữa
 * hai câu truy vấn này, một dòng trong giỏ hàng sẽ bị mất biến thể tương ứng — trước đây
 * tình huống này từng gây ra lỗi 500 cho khách hàng (ghi nhận trên CI ngày 2026-12-14).
 */
import { describe, expect, it } from 'vitest';
import { countRows, pool } from './helpers/db';
import {
  createBrand,
  createProduct,
  createUser,
  fillCart,
  orderBody,
} from './helpers/factories';
import { call } from './helpers/http';

// Hàm tạm dừng theo mili-giây, dùng để chờ request đi đúng tới điểm bị khoá bảng
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Giả lập kịch bản xoá sản phẩm ngay giữa quá trình xử lý của `request`:
 * 1. Mở một kết nối DB riêng (`admin`) và khoá độc quyền bảng `ProductVariant`.
 * 2. Bắt đầu chạy `request()` song song: request đọc xong các dòng giỏ hàng rồi
 *    bị dừng lại chờ khoá ngay trước bước đọc `ProductVariant`.
 * 3. Chờ 400ms để chắc chắn request đã kẹt đúng tại điểm đó, sau đó xoá biến thể
 *    cùng sản phẩm và `COMMIT` để nhả khoá cho request tiếp tục chạy.
 */
async function deleteMidway<T>(
  productId: string,
  request: () => Promise<T>,
): Promise<T> {
  const admin = await pool.connect();
  try {
    // Bắt đầu transaction và khoá toàn bộ bảng ProductVariant để chặn bước đọc thứ hai
    await admin.query('BEGIN');
    await admin.query('LOCK TABLE "ProductVariant" IN ACCESS EXCLUSIVE MODE');

    // Khởi chạy request của khách hàng (không await ngay để chạy song song với admin)
    const running = request();
    await pause(400);

    // Xoá sản phẩm trong khi request đang chờ đọc ProductVariant, rồi commit để nhả khoá
    await admin.query('DELETE FROM "ProductVariant" WHERE "productId" = $1', [productId]);
    await admin.query('DELETE FROM "Product" WHERE id = $1', [productId]);
    await admin.query('COMMIT');

    // Trả về kết quả cuối cùng mà khách hàng nhận được
    return await running;
  } finally {
    // Luôn rollback phòng trường hợp có lỗi xảy ra trước khi commit, rồi trả kết nối về pool
    await admin.query('ROLLBACK').catch(() => undefined);
    admin.release();
  }
}

// Tạo dữ liệu mẫu: 1 khách hàng có sẵn 2 sản phẩm còn hàng trong giỏ (`gone` sẽ bị xoá, `kept` giữ lại)
async function cartWithTwo() {
  const { child } = await createBrand();
  const gone = await createProduct(child.id, { variants: [{ stock: 5 }] });
  const kept = await createProduct(child.id, { variants: [{ stock: 5 }] });
  const user = await createUser();

  await fillCart(
    user.id,
    [gone, kept].map((p) => ({ variantId: p.variants[0].id, quantity: 1 })),
  );

  return { gone, user };
}

// Nhóm kiểm thử: hành vi của hệ thống khi sản phẩm bị xoá ngay trong lúc khách đang thao tác
describe('a product deleted while a customer is on it', () => {
  // Bối cảnh: khách có 2 sản phẩm trong giỏ hàng.
  // Hành động: khách bấm đặt hàng (POST /api/v1/orders), đúng lúc đó 1 sản phẩm bị xoá giữa chừng.
  // Kết quả mong đợi: hệ thống từ chối với mã 409 (PRODUCT_UNAVAILABLE) và không tạo bất kỳ đơn hàng nào
  // để tránh đặt thiếu món mà khách hàng không hay biết.
  it('checkout is refused, and nothing is ordered without the customer knowing', async () => {
    // Chuẩn bị dữ liệu giỏ hàng gồm 2 sản phẩm
    const { gone, user } = await cartWithTwo();

    // Gửi yêu cầu đặt hàng đồng thời ép xoá sản phẩm `gone` ngay giữa hai câu truy vấn
    const res = await deleteMidway(gone.id, () =>
      call('post', '/api/v1/orders', { token: user.token })
        .send(orderBody())
        .then((r) => r),
    );

    // Kiểm tra kết quả: trả về lỗi 409 đúng mã lỗi nghiệp vụ và bảng Order vẫn trống
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    expect(await countRows('Order')).toBe(0);
  });

  // Bối cảnh: khách có 2 sản phẩm trong giỏ hàng.
  // Hành động: khách tải trang giỏ hàng (GET /api/v1/cart), đúng lúc đó 1 sản phẩm bị xoá giữa chừng.
  // Kết quả mong đợi: API không bị lỗi 500 mà trả về 200 kèm đúng 1 sản phẩm còn tồn tại.
  it('the cart page shows what is left', async () => {
    // Chuẩn bị dữ liệu giỏ hàng gồm 2 sản phẩm
    const { gone, user } = await cartWithTwo();

    // Gọi API lấy giỏ hàng trong khi sản phẩm `gone` bị xoá giữa chừng
    const res = await deleteMidway(gone.id, () =>
      call('get', '/api/v1/cart', { token: user.token }).then((r) => r),
    );

    // Kiểm tra kết quả: trang giỏ hàng vẫn hiển thị bình thường với 1 sản phẩm còn lại
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
  });
});
