// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import { call } from './helpers/http';
import { ITER, runConcurrently } from './helpers/concurrency';
import { createAdmin, createUser } from './helpers/factories';
import { countersMatch, orderWith, productForReview } from './helpers/reviews';

// =============================================================================================
// Kiểm thử điều kiện tranh chấp (race condition) cho luồng kiểm duyệt đánh giá
// (theo skill: transaction-race-test).
// Các nhánh ghi dữ liệu: approve / hide (admin), edit (khách hàng) — mỗi nhánh thực hiện
// một câu UPDATE có điều kiện theo kiểu khóa lạc quan (`WHERE status = s0 AND rating = r0`)
// kết hợp cập nhật bộ đếm sản phẩm trong cùng một transaction.
// - Bất biến R1: Product.reviewCount / ratingSum phải luôn bằng đúng số lượng / tổng sao
//   của các đánh giá đang ở trạng thái APPROVED.
// - Bất biến R2: Request thua trong cuộc đua phải trả 409, không bao giờ trả 500, và không
//   làm thay đổi dữ liệu.
// =============================================================================================

// Tạo nhanh một đánh giá chờ duyệt (PENDING) kèm sản phẩm, khách hàng và đơn hàng đã mua.
async function pending(rating = 4) {
  const product = await productForReview();
  const user = await createUser();
  await orderWith(user.id, product.variants[0].id);

  const res = await call('post', '/api/v1/reviews', { token: user.token, brand: null }).send({
    productId: product.id,
    rating,
    content: 'Hàng tốt, đóng gói kỹ.',
  });

  return { product, user, id: res.body.data.id as string };
}

// Helper gọi API admin để duyệt (approve) hoặc ẩn (hide) đánh giá.
const act = (token: string, id: string, action: 'approve' | 'hide') =>
  call('post', `/api/v1/reviews/admin/${id}/${action}`, { token, brand: null }).send({});

// Mức L3: nhiều request giống hệt nhau cùng lúc duyệt một đánh giá duy nhất.
// Mục tiêu: đảm bảo không xảy ra cộng đúp bộ đếm sao khi admin bấm duyệt nhiều lần hoặc mở nhiều tab.
describe('L3: the same review approved many times at once', () => {
  for (let i = 0; i < ITER; i++) {
    // Bối cảnh: một đánh giá 5 sao đang ở trạng thái PENDING.
    // Hành động: bắn đồng thời 8 request `approve` vào cùng đánh giá đó bằng `runConcurrently`.
    // Kết quả: chỉ đúng 1 request thắng (200), 7 request còn lại trả 409 (R2); bộ đếm sản phẩm chỉ tăng đúng 1 lần (R1).
    it(`counts it once — run ${i + 1}`, async () => {
      // Chuẩn bị admin và một đánh giá 5 sao chờ duyệt
      const admin = await createAdmin();
      const r = await pending(5);

      // Bắn đồng thời 8 request duyệt cùng lúc để tạo xung đột tối đa
      const { ok } = await runConcurrently(8, () => act(admin.token, r.id, 'approve'));
      const statuses = ok.map((res) => res.status).sort();

      // Đúng 1 request thành công (200), mọi request còn lại phải là 409 chứ không bao giờ 500 (bất biến R2)
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);

      // Kiểm tra bất biến R1: bộ đếm lưu trên Product khớp hoàn toàn với tổng thực tế (1 đánh giá, 5 sao)
      const { stored, actual } = await countersMatch(r.product.id);
      expect(stored).toEqual(actual);
      expect(stored).toEqual({ reviewCount: 1, ratingSum: 5 });
    });
  }
});

// Mức L2: các thao tác khác loại (approve, hide và khách sửa đánh giá) chạy đua với nhau trên cùng một đánh giá.
// Mục tiêu: dù thứ tự thực thi giữa các transaction diễn ra thế nào, bộ đếm sản phẩm vẫn luôn nhất quán với trạng thái cuối.
describe('L2: approve, hide and a customer edit racing', () => {
  for (let i = 0; i < ITER; i++) {
    // Bối cảnh: một đánh giá 4 sao đã được duyệt (APPROVED).
    // Hành động: chạy đồng thời 3 tác vụ: (0) admin ẩn, (1) khách sửa thành 1 sao, (2) admin duyệt lại.
    // Kết quả: mọi request chỉ trả 200 hoặc 409 (R2); sau khi tất cả hoàn tất, bộ đếm lưu trữ luôn khớp thực tế DB (R1).
    it(`counters always match the final state — run ${i + 1}`, async () => {
      // Chuẩn bị một đánh giá 4 sao ở trạng thái APPROVED
      const admin = await createAdmin();
      const r = await pending(4);
      await act(admin.token, r.id, 'approve');

      // Chạy song song 3 luồng ghi khác nhau vào cùng một bản ghi đánh giá
      const { ok } = await runConcurrently(3, (k) =>
        k === 0
          ? act(admin.token, r.id, 'hide')
          : k === 1
            ? call('patch', `/api/v1/reviews/${r.id}`, {
                token: r.user.token,
                brand: null,
              }).send({ rating: 1, content: 'Đổi ý: mèo không ăn nữa.' })
            : act(admin.token, r.id, 'approve'),
      );

      // Mọi luồng hoặc thắng hợp lệ (200) hoặc thua tranh chấp gọn gàng (409), không bao giờ lỗi 500 (bất biến R2)
      expect(ok.every((res) => [200, 409].includes(res.status))).toBe(true);

      // Bất kể luồng nào thắng cuối cùng, bộ đếm trên Product phải luôn trùng khớp với trạng thái cuối trong DB (bất biến R1)
      const { stored, actual } = await countersMatch(r.product.id);
      expect(stored).toEqual(actual);
    });
  }
});
