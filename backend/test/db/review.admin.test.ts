// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { call } from './helpers/http';
import { createAdmin, createUser } from './helpers/factories';
import { countersMatch, orderWith, productForReview } from './helpers/reviews';

// =============================================================================================
// Kiểm thử luồng kiểm duyệt đánh giá sản phẩm của admin (spec 2026-11-10, ADR-027):
// duyệt (approve), ẩn (hide), phản hồi (reply), lọc danh sách quản trị và chống duyệt nhầm
// khi khách vừa sửa nội dung.
// Bất biến cốt lõi: bộ đếm reviewCount và ratingSum của sản phẩm phải luôn khớp với tổng
// các đánh giá đang ở trạng thái APPROVED.
// =============================================================================================

// Tạo nhanh một đánh giá mới đang ở trạng thái chờ duyệt (PENDING) kèm sản phẩm, khách hàng và đơn hàng đã mua.
async function pendingReview(rating = 4) {
  const product = await productForReview();
  const user = await createUser({ fullName: 'Trần Thị Mai' });
  await orderWith(user.id, product.variants[0].id);

  const res = await call('post', '/api/v1/reviews', { token: user.token, brand: null }).send({
    productId: product.id,
    rating,
    content: 'Hàng đúng mô tả, giao nhanh.',
  });

  return { product, user, id: res.body.data.id as string };
}

// Helper gọi API admin để duyệt (approve) hoặc ẩn (hide) một đánh giá.
const act = (token: string, id: string, action: 'approve' | 'hide') =>
  call('post', `/api/v1/reviews/admin/${id}/${action}`, { token, brand: null }).send({});

// Helper gọi API admin để thêm, cập nhật hoặc xoá phản hồi của shop cho đánh giá.
const reply = (token: string, id: string, text: string | null) =>
  call('patch', `/api/v1/reviews/admin/${id}/reply`, { token, brand: null }).send({ reply: text });

// Helper đọc trực tiếp bộ đếm số lượng đánh giá và tổng số sao của sản phẩm từ database.
const product = (id: string) =>
  prisma.product.findUniqueOrThrow({
    where: { id },
    select: { reviewCount: true, ratingSum: true },
  });

// Nhóm kiểm thử thao tác duyệt và ẩn đánh giá: cập nhật bộ đếm sao, xử lý lỗi trạng thái và phân quyền.
describe('approve and hide', () => {
  // Bối cảnh: có một đánh giá 4 sao đang chờ duyệt.
  // Hành động: admin duyệt -> ẩn -> duyệt lại.
  // Kết quả: duyệt sẽ cộng sao vào sản phẩm, ẩn sẽ trừ đi, duyệt lại sẽ cộng lại đúng và khớp thực tế DB.
  it('approving counts the stars, hiding takes them out, approving again puts them back', async () => {
    // Chuẩn bị admin và đánh giá 4 sao ở trạng thái PENDING
    const admin = await createAdmin();
    const r = await pendingReview(4);

    // Bước 1: Duyệt đánh giá -> trạng thái thành APPROVED và bộ đếm tăng lên (1 đánh giá, 4 sao)
    expect((await act(admin.token, r.id, 'approve')).body.data).toMatchObject({
      status: 'APPROVED',
    });
    expect(await product(r.product.id)).toEqual({ reviewCount: 1, ratingSum: 4 });

    // Bước 2: Ẩn đánh giá đã duyệt -> trạng thái thành HIDDEN và bộ đếm quay về 0
    expect((await act(admin.token, r.id, 'hide')).body.data.status).toBe('HIDDEN');
    expect(await product(r.product.id)).toEqual({ reviewCount: 0, ratingSum: 0 });

    // Bước 3: Duyệt lại đánh giá đang ẩn -> bộ đếm lưu trữ khớp hoàn toàn với tổng thực tế trong DB
    await act(admin.token, r.id, 'approve');
    const { stored, actual } = await countersMatch(r.product.id);
    expect(stored).toEqual(actual);
    expect(stored).toEqual({ reviewCount: 1, ratingSum: 4 });
  });

  // Bối cảnh: có một đánh giá đang chờ duyệt (chưa từng được tính vào bộ đếm sao).
  // Hành động: admin ẩn trực tiếp đánh giá này.
  // Kết quả: trạng thái chuyển sang HIDDEN nhưng reviewCount và ratingSum vẫn giữ nguyên là 0.
  it('hiding a pending review changes no counter', async () => {
    const admin = await createAdmin();
    const r = await pendingReview();

    expect((await act(admin.token, r.id, 'hide')).body.data.status).toBe('HIDDEN');
    expect(await product(r.product.id)).toEqual({ reviewCount: 0, ratingSum: 0 });
  });

  // Bối cảnh: một đánh giá đã được duyệt từ trước, và một UUID không tồn tại trong hệ thống.
  // Hành động: admin gọi duyệt thêm lần nữa trên đánh giá đã duyệt, và gọi duyệt trên UUID lạ.
  // Kết quả: duyệt trùng trả 409 (REVIEW_CHANGED) và không cộng đúp sao; UUID lạ trả 404.
  it('refuses a move that does not apply (409) and an unknown review (404)', async () => {
    const admin = await createAdmin();
    const r = await pendingReview();

    // Duyệt lần đầu thành công, duyệt lần hai phải bị từ chối với mã 409
    await act(admin.token, r.id, 'approve');
    const twice = await act(admin.token, r.id, 'approve');
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('REVIEW_CHANGED');

    // Đảm bảo lần duyệt trùng không làm tăng sai bộ đếm của sản phẩm
    expect(await product(r.product.id)).toEqual({ reviewCount: 1, ratingSum: 4 });

    // Đánh giá không tồn tại phải trả 404
    expect(
      (await act(admin.token, '00000000-0000-0000-0000-000000000000', 'approve')).status,
    ).toBe(404);
  });

  // Bối cảnh: một đánh giá chờ duyệt và một tài khoản khách hàng thường.
  // Hành động: gọi API kiểm duyệt khi không có token, hoặc dùng token khách hàng để duyệt/xem danh sách admin.
  // Kết quả: thiếu token trả 401; khách hàng thường trả 403 trên mọi endpoint quản trị.
  it('is admin only', async () => {
    const r = await pendingReview();
    const customer = await createUser();

    expect(
      (await call('post', `/api/v1/reviews/admin/${r.id}/approve`, { brand: null }).send({}))
        .status,
    ).toBe(401);
    expect((await act(customer.token, r.id, 'approve')).status).toBe(403);
    expect(
      (await call('get', '/api/v1/reviews/admin', { token: customer.token, brand: null })).status,
    ).toBe(403);
  });
});

// Nhóm kiểm thử tính năng phản hồi (reply) của shop trên đánh giá khách hàng.
describe('reply', () => {
  // Bối cảnh: đánh giá đã được admin duyệt hiển thị công khai.
  // Hành động: admin gửi nội dung phản hồi -> xem trên API công khai -> xoá phản hồi (null) -> gửi chuỗi quá 1000 ký tự.
  // Kết quả: lưu đúng nội dung và thời gian phản hồi, hiện ra ở API công khai, xoá được về null, và từ chối chuỗi quá dài (422).
  it('sets, shows publicly, and clears the shop reply', async () => {
    // Chuẩn bị đánh giá đã được duyệt
    const admin = await createAdmin();
    const r = await pendingReview();
    await act(admin.token, r.id, 'approve');

    // Gửi phản hồi của shop và kiểm tra dữ liệu trả về có nội dung kèm mốc thời gian
    const res = await reply(admin.token, r.id, 'Cảm ơn bạn đã tin tưởng shop!');
    expect(res.body.data.adminReply).toBe('Cảm ơn bạn đã tin tưởng shop!');
    expect(res.body.data.adminReplyAt).not.toBeNull();

    // Kiểm tra phản hồi xuất hiện trên danh sách đánh giá công khai của sản phẩm
    const pub = await call('get', `/api/v1/products/${r.product.slug}/reviews`, { brand: null });
    expect(pub.body.data[0].adminReply).toBe('Cảm ơn bạn đã tin tưởng shop!');

    // Xoá phản hồi bằng null -> cả nội dung lẫn thời gian phản hồi phải trở về null
    expect((await reply(admin.token, r.id, null)).body.data).toMatchObject({
      adminReply: null,
      adminReplyAt: null,
    });

    // Phản hồi vượt quá giới hạn 1000 ký tự phải bị từ chối với lỗi validation 422
    expect((await reply(admin.token, r.id, 'x'.repeat(1001))).status).toBe(422);
  });
});

// Nhóm kiểm thử API danh sách đánh giá dành cho admin (lọc theo trạng thái, số sao, đếm hàng chờ).
describe('admin list', () => {
  // Bối cảnh: có 2 đánh giá — a (4 sao, đang PENDING) và b (2 sao, đã APPROVED).
  // Hành động: gọi API lọc theo status=PENDING, lọc theo rating=2, lấy pending-count, và gửi status không hợp lệ.
  // Kết quả: trả đúng bản ghi kèm thông tin sản phẩm/khách hàng và meta.total, đếm đúng 1 chờ duyệt, status sai trả 422.
  it('lists by status with the product and the customer, and counts the queue', async () => {
    // Chuẩn bị 1 đánh giá PENDING và 1 đánh giá 2 sao đã APPROVED
    const admin = await createAdmin();
    const a = await pendingReview();
    const b = await pendingReview(2);
    await act(admin.token, b.id, 'approve');

    // Lọc danh sách PENDING: chỉ trả về đánh giá a kèm đầy đủ thông tin sản phẩm và người gửi
    const pending = await call('get', '/api/v1/reviews/admin?status=PENDING', {
      token: admin.token,
      brand: null,
    });
    expect(pending.body.data.map((x: { id: string }) => x.id)).toEqual([a.id]);
    expect(pending.body.data[0]).toMatchObject({
      product: { name: 'Hạt mèo', slug: a.product.slug },
      user: { fullName: 'Trần Thị Mai', email: a.user.email },
    });
    expect(pending.body.meta).toMatchObject({ total: 1 });

    // Lọc theo rating=2: chỉ trả về đánh giá b
    expect(
      (
        await call('get', '/api/v1/reviews/admin?rating=2', {
          token: admin.token,
          brand: null,
        })
      ).body.data.map((x: { id: string }) => x.id),
    ).toEqual([b.id]);

    // Kiểm tra API đếm số đánh giá đang chờ duyệt và lỗi 422 khi truyền status không hợp lệ
    expect(
      (
        await call('get', '/api/v1/reviews/admin/pending-count', {
          token: admin.token,
          brand: null,
        })
      ).body.data,
    ).toEqual({ pending: 1 });
    expect(
      (
        await call('get', '/api/v1/reviews/admin?status=NOPE', {
          token: admin.token,
          brand: null,
        })
      ).status,
    ).toBe(422);
  });
});

// Nhóm kiểm thử cơ chế kiểm tra phiên bản (optimistic concurrency) bằng updatedAt khi kiểm duyệt,
// đảm bảo admin không vô tình duyệt nội dung mới mà khách hàng vừa sửa sau khi admin mở màn hình.
describe('approving exactly what was read', () => {
  // Bối cảnh: khách tạo đánh giá 5 sao (mốc updatedAt = seen), sau đó sửa nội dung sang quảng cáo shop khác (giữ nguyên số sao).
  // Hành động: admin gửi approve/hide kèm mốc seen cũ -> gửi updatedAt sai định dạng -> gửi lại với updatedAt mới nhất.
  // Kết quả: mốc cũ bị từ chối 409 (REVIEW_CHANGED) và trạng thái vẫn là PENDING; ngày sai định dạng trả 422; mốc mới nhất duyệt thành công.
  it('refuses when the customer changed the text after the admin loaded it, stars unchanged', async () => {
    // Chuẩn bị admin, sản phẩm, khách hàng và đánh giá 5 sao ban đầu
    const admin = await createAdmin();
    const product = await productForReview();
    const user = await createUser();
    await orderWith(user.id, product.variants[0].id);

    const created = await call('post', '/api/v1/reviews', {
      token: user.token,
      brand: null,
    }).send({ productId: product.id, rating: 5, content: 'Hàng tốt, đóng gói kỹ.' });
    const { id, updatedAt: seen } = created.body.data as { id: string; updatedAt: string };

    // Khách hàng chỉnh sửa nội dung đánh giá (giữ nguyên số sao) làm thay đổi updatedAt trong DB
    await call('patch', `/api/v1/reviews/${id}`, { token: user.token, brand: null }).send({
      content: 'Mua ở shop khác rẻ hơn nhiều nhé.',
    });

    const act = (action: string, body: object) =>
      call('post', `/api/v1/reviews/admin/${id}/${action}`, {
        token: admin.token,
        brand: null,
      }).send(body);

    // Cả hai thao tác approve và hide với mốc updatedAt cũ đều phải bị từ chối với 409 REVIEW_CHANGED
    for (const action of ['approve', 'hide']) {
      const stale = await act(action, { updatedAt: seen });
      expect([stale.status, stale.body.error.code]).toEqual([409, 'REVIEW_CHANGED']);
    }

    // Đảm bảo đánh giá vẫn đang ở trạng thái PENDING chưa bị thay đổi
    const row = await prisma.productReview.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('PENDING');

    // Gửi chuỗi updatedAt không hợp lệ phải trả 422; gửi đúng updatedAt mới nhất thì duyệt thành công
    expect((await act('approve', { updatedAt: 'hôm qua' })).status).toBe(422);
    expect((await act('approve', { updatedAt: row.updatedAt.toISOString() })).body.data.status).toBe(
      'APPROVED',
    );
  });
});
