// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
// Kiểm thử tích hợp cho tính năng đánh giá sản phẩm từ người mua đã xác thực
// (spec 2026-11-10, ADR-027):
// - Ai được phép viết đánh giá (điều kiện đơn hàng đã hoàn tất, yêu cầu đăng nhập).
// - Quy tắc tạo mới, kiểm tra dữ liệu đầu vào (số sao, nội dung, ảnh Cloudinary).
// - Quy tắc chỉnh sửa đánh giá (đưa lại về hàng đợi duyệt và trừ lại bộ đếm sao).
// - Danh sách đánh giá công khai (lọc, sắp xếp, thống kê, ẩn email) và thông tin sản phẩm
//   trong chi tiết đơn hàng phục vụ nút viết đánh giá.

import { describe, expect, it } from 'vitest';
import { ORDER_STATUS } from '../../constants/order';
import { PRODUCT_STATUS } from '../../constants/product';
import prisma from '../../services/prisma';
import { LEAK, call } from './helpers/http';
import { createAdmin, createUser } from './helpers/factories';
import { IMG, countersMatch, orderWith, productForReview } from './helpers/reviews';

// Tạo payload mặc định hợp lệ để gửi yêu cầu tạo đánh giá, cho phép ghi đè từng trường qua `extra`.
const body = (productId: string, extra: Record<string, unknown> = {}) => ({
  productId,
  rating: 5,
  content: 'Mèo nhà mình rất thích, ăn hết bát.',
  ...extra,
});

// Gọi API tạo đánh giá mới với phiên đăng nhập của khách hàng.
const create = (token: string, b: Record<string, unknown>) =>
  call('post', '/api/v1/reviews', { token, brand: null }).send(b);

// Gọi API chỉnh sửa đánh giá đã có theo `id`.
const edit = (token: string, id: string, b: Record<string, unknown>) =>
  call('patch', `/api/v1/reviews/${id}`, { token, brand: null }).send(b);

// Gọi API kiểm tra xem người dùng hiện tại có đủ điều kiện đánh giá sản phẩm hay không.
const eligibility = (token: string, productId: string) =>
  call('get', `/api/v1/reviews/eligibility?productId=${productId}`, { token, brand: null });

// Gọi API lấy danh sách đánh giá công khai của sản phẩm theo `slug` và chuỗi query tuỳ chọn.
const publicList = (slug: string, q = '') =>
  call('get', `/api/v1/products/${slug}/reviews${q}`, { brand: null });

// Helper tạo một tài khoản admin mới rồi duyệt (approve) đánh giá theo `id`.
const approve = async (id: string) => {
  const admin = await createAdmin();
  return call('post', `/api/v1/reviews/admin/${id}/approve`, {
    token: admin.token,
    brand: null,
  }).send({});
};

// Helper dựng nhanh ngữ cảnh chuẩn: 1 sản phẩm, 1 người mua và 1 đơn hàng đã hoàn tất cho sản phẩm đó.
async function buyer(fullName = 'Nguyễn Văn Tú') {
  const product = await productForReview();
  const user = await createUser({ fullName });
  await orderWith(user.id, product.variants[0].id);
  return { product, user };
}

// Nhóm kịch bản kiểm tra điều kiện được phép đánh giá sản phẩm.
describe('who may review', () => {
  // Bối cảnh: 3 người dùng — người chưa mua, người có đơn đang xử lý, và người có đơn đã hoàn tất.
  // Hành động: Kiểm tra API eligibility và thử gửi đánh giá mới.
  // Kỳ vọng: Chỉ người có đơn hoàn tất mới có `canReview: true`; hai người còn lại bị từ chối 403.
  it('needs a completed order with the product', async () => {
    // Chuẩn bị dữ liệu cho 3 trạng thái mua hàng khác nhau
    const product = await productForReview();
    const stranger = await createUser();
    const pending = await createUser();
    await orderWith(pending.id, product.variants[0].id, ORDER_STATUS.PROCESSING);
    const done = await createUser();
    await orderWith(done.id, product.variants[0].id);

    // Kiểm tra kết quả từ API kiểm tra điều kiện đánh giá
    expect((await eligibility(stranger.token, product.id)).body.data).toEqual({
      canReview: false,
      review: null,
    });
    expect((await eligibility(pending.token, product.id)).body.data.canReview).toBe(false);
    expect((await eligibility(done.token, product.id)).body.data).toEqual({
      canReview: true,
      review: null,
    });

    // Kiểm tra chặn tạo đánh giá khi chưa mua hoặc đơn chưa hoàn tất
    expect((await create(stranger.token, body(product.id))).status).toBe(403);
    expect((await create(stranger.token, body(product.id))).body.error.code).toBe(
      'NOT_PURCHASED',
    );
    expect((await create(pending.token, body(product.id))).status).toBe(403);
  });

  // Bối cảnh: Khách chưa đăng nhập (không gửi token).
  // Hành động: Gọi API tạo đánh giá và API kiểm tra điều kiện đánh giá.
  // Kỳ vọng: Cả hai endpoint đều trả về 401 Unauthorized.
  it('is 401 without a session', async () => {
    const product = await productForReview();
    expect(
      (await call('post', '/api/v1/reviews', { brand: null }).send(body(product.id))).status,
    ).toBe(401);
    expect(
      (
        await call('get', `/api/v1/reviews/eligibility?productId=${product.id}`, {
          brand: null,
        })
      ).status,
    ).toBe(401);
  });
});

// Nhóm kịch bản tạo đánh giá mới và kiểm tra validation đầu vào.
describe('writing a review', () => {
  // Bối cảnh: Người mua hợp lệ gửi đánh giá kèm 2 ảnh đính kèm.
  // Hành động: Gửi POST tạo đánh giá, rồi kiểm tra danh sách công khai và trạng thái eligibility.
  // Kỳ vọng: Tạo thành công (201) ở trạng thái PENDING, chưa hiển thị công khai,
  // và API eligibility trả về chính đánh giá PENDING vừa tạo.
  it('creates a pending review the public does not see yet', async () => {
    const { product, user } = await buyer();
    const res = await create(user.token, body(product.id, { images: [IMG(1), IMG(2)] }));

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      rating: 5,
      status: 'PENDING',
      images: [IMG(1), IMG(2)],
    });
    expect((await publicList(product.slug)).body.data).toEqual([]);
    expect((await eligibility(user.token, product.id)).body.data).toMatchObject({
      canReview: true,
      review: { id: res.body.data.id, status: 'PENDING' },
    });
  });

  // Bối cảnh: Người mua đã tạo 1 đánh giá cho sản phẩm.
  // Hành động: Gửi thêm một yêu cầu tạo đánh giá nữa cho cùng sản phẩm.
  // Kỳ vọng: Bị từ chối với mã 409 và mã lỗi REVIEW_EXISTS.
  it('allows one review per product per customer', async () => {
    const { product, user } = await buyer();
    await create(user.token, body(product.id));
    const again = await create(user.token, body(product.id));

    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REVIEW_EXISTS');
  });

  // Bối cảnh: Người mua hợp lệ nhưng gửi dữ liệu sai quy tắc (sao ngoài 1..5, số thập phân,
  // nội dung quá ngắn/quá dài, quá 3 ảnh, ảnh từ domain lạ, sai tài khoản Cloudinary hoặc dùng http).
  // Hành động: Gửi POST tạo đánh giá cho từng trường hợp không hợp lệ.
  // Kỳ vọng: Trả về 422, danh sách lỗi chứa đúng đường dẫn trường bị sai và không lộ thông tin nhạy cảm.
  it.each([
    ['0 stars', { rating: 0 }, 'rating'],
    ['6 stars', { rating: 6 }, 'rating'],
    ['half a star', { rating: 4.5 }, 'rating'],
    ['too short a text', { content: 'Tốt' }, 'content'],
    ['too long a text', { content: 'x'.repeat(2001) }, 'content'],
    ['4 photos', { images: [IMG(1), IMG(2), IMG(3), IMG(4)] }, 'images'],
    ['a photo from elsewhere', { images: ['https://evil.example/a.jpg'] }, 'images[0]'],
    [
      'a photo on another Cloudinary account',
      { images: ['https://res.cloudinary.com/someone-else/image/upload/a.jpg'] },
      'images[0]',
    ],
    [
      'a plain http photo',
      { images: ['http://res.cloudinary.com/test-cloud/image/upload/a.jpg'] },
      'images[0]',
    ],
  ])('refuses %s (422)', async (_name, extra, field) => {
    const { product, user } = await buyer();
    const res = await create(user.token, body(product.id, extra));

    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
    // Đảm bảo thông báo lỗi validation không làm rò rỉ stack trace hay chi tiết nội bộ
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });
});

// Nhóm kịch bản chỉnh sửa đánh giá và xem danh sách đánh giá của chính mình.
describe('editing', () => {
  // Bối cảnh: Đánh giá 4 sao đã được admin duyệt (bộ đếm sản phẩm đang là 1 review, tổng 4 sao).
  // Hành động: Tác giả chỉnh sửa lại nội dung và đổi số sao thành 2.
  // Kỳ vọng: Cập nhật thành công (200), trạng thái quay về PENDING để chờ duyệt lại,
  // bộ đếm trên sản phẩm được trừ về 0 (khớp thực tế trong DB) và danh sách công khai không còn hiện.
  it('sends an approved review back to the queue and takes it out of the stars', async () => {
    // Chuẩn bị đánh giá đã duyệt và xác nhận bộ đếm sản phẩm đã tăng
    const { product, user } = await buyer();
    const { id } = (await create(user.token, body(product.id, { rating: 4 }))).body.data;
    await approve(id);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))).toMatchObject({
      reviewCount: 1,
      ratingSum: 4,
    });

    // Tác giả chỉnh sửa đánh giá
    const res = await edit(user.token, id, {
      rating: 2,
      content: 'Sau hai tuần thì mèo chán, không ăn nữa.',
    });

    // Kiểm tra trạng thái quay về PENDING, bộ đếm về 0 và ẩn khỏi danh sách công khai
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ rating: 2, status: 'PENDING' });
    const { stored, actual } = await countersMatch(product.id);
    expect(stored).toEqual(actual);
    expect(stored).toEqual({ reviewCount: 0, ratingSum: 0 });
    expect((await publicList(product.slug)).body.data).toEqual([]);
  });

  // Bối cảnh: Người dùng A đã tạo đánh giá; người dùng B (không phải tác giả) cố sửa.
  // Hành động: Người dùng B gọi PATCH lên đánh giá của A.
  // Kỳ vọng: Trả về 404 (không tiết lộ sự tồn tại tài nguyên của người khác).
  it('only the author can edit (404 for anyone else)', async () => {
    const { product, user } = await buyer();
    const { id } = (await create(user.token, body(product.id))).body.data;
    const other = await createUser();

    expect((await edit(other.token, id, { rating: 1 })).status).toBe(404);
  });

  // Bối cảnh: Tác giả đã có đánh giá hợp lệ.
  // Hành động: Sửa số sao thành 9 (vượt quá giới hạn 1..5).
  // Kỳ vọng: Bị chặn validation với mã 422.
  it('validates the edit like a new review', async () => {
    const { product, user } = await buyer();
    const { id } = (await create(user.token, body(product.id))).body.data;

    expect((await edit(user.token, id, { rating: 9 })).status).toBe(422);
  });

  // Bối cảnh: Người mua đã tạo 1 đánh giá đang ở trạng thái PENDING.
  // Hành động: Gọi GET `/api/v1/reviews/mine`.
  // Kỳ vọng: Trả về danh sách gồm 1 đánh giá kèm thông tin cơ bản của sản phẩm.
  it('lists my reviews', async () => {
    const { product, user } = await buyer();
    await create(user.token, body(product.id));
    const res = await call('get', '/api/v1/reviews/mine', { token: user.token, brand: null });

    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      productId: product.id,
      status: 'PENDING',
      product: { name: 'Hạt mèo', slug: product.slug },
    });
  });
});

// Nhóm kịch bản hiển thị danh sách đánh giá công khai trên trang sản phẩm.
describe('public list', () => {
  // Helper tạo 4 đánh giá đã duyệt (5, 4, 5, 2 sao) theo thứ tự thời gian tăng dần
  // để dễ kiểm tra sắp xếp mặc định mới nhất trước, bộ lọc sao, bộ lọc có ảnh và thống kê.
  async function approvedReviews() {
    const product = await productForReview();
    const ratings = [5, 4, 5, 2];

    for (const [i, rating] of ratings.entries()) {
      const user = await createUser({
        fullName: `Người Mua ${['An', 'Bình', 'Chi', 'Dũng'][i]}`,
      });
      await orderWith(user.id, product.variants[0].id);
      const { id } = (
        await create(
          user.token,
          body(product.id, { rating, ...(i === 1 && { images: [IMG(1)] }) }),
        )
      ).body.data;
      // Gán mốc `createdAt` cách nhau 1 ngày để thứ tự mới nhất -> cũ nhất hoàn toàn xác định
      await prisma.productReview.update({
        where: { id },
        data: { createdAt: new Date(Date.UTC(2026, 10, 1 + i)) },
      });
      await approve(id);
    }

    return product;
  }

  // Bối cảnh: Sản phẩm có 4 đánh giá đã được duyệt với thời gian tạo khác nhau.
  // Hành động: Gọi API lấy danh sách đánh giá công khai không kèm bộ lọc.
  // Kỳ vọng: Sắp xếp mới nhất trước (Dũng -> Chi -> Bình -> An), có bảng tóm tắt sao chính xác,
  // chỉ trả đúng các trường công khai cho phép và tuyệt đối không lộ email người mua.
  it('shows approved reviews newest first with a summary, never the email', async () => {
    const product = await approvedReviews();
    const res = await publicList(product.slug);

    expect(res.status).toBe(200);
    expect(res.body.data.map((r: { authorName: string }) => r.authorName)).toEqual([
      'Dũng',
      'Chi',
      'Bình',
      'An',
    ]);
    expect(res.body.meta).toMatchObject({
      page: 1,
      total: 4,
      summary: {
        count: 4,
        average: 4,
        distribution: { 1: 0, 2: 1, 3: 0, 4: 1, 5: 2 },
        withImages: 1,
      },
    });
    // Xác nhận schema phản hồi khớp chặt danh sách trường công khai
    expect(Object.keys(res.body.data[0]).sort()).toEqual(
      [
        'adminReply',
        'adminReplyAt',
        'authorName',
        'content',
        'createdAt',
        'id',
        'images',
        'rating',
        'updatedAt',
      ].sort(),
    );
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  // Bối cảnh: Sản phẩm có 4 đánh giá đã duyệt (trong đó Bình có ảnh).
  // Hành động: Lọc theo `rating=5`, `hasImages=true`, sắp xếp `lowest`/`highest`, phân trang,
  // và thử truyền query sai (`rating=7`, `sort=hack`).
  // Kỳ vọng: Lọc/sắp xếp/phân trang trả đúng dữ liệu; tham số query không hợp lệ bị từ chối 422.
  it('filters by stars and by photos, and sorts by stars', async () => {
    const product = await approvedReviews();

    expect(
      (await publicList(product.slug, '?rating=5')).body.data.map(
        (r: { rating: number }) => r.rating,
      ),
    ).toEqual([5, 5]);
    expect(
      (await publicList(product.slug, '?hasImages=true')).body.data.map(
        (r: { authorName: string }) => r.authorName,
      ),
    ).toEqual(['Bình']);
    expect((await publicList(product.slug, '?sort=lowest')).body.data[0].rating).toBe(2);
    expect(
      (await publicList(product.slug, '?sort=highest')).body.data.map(
        (r: { rating: number }) => r.rating,
      ),
    ).toEqual([5, 5, 4, 2]);
    expect((await publicList(product.slug, '?pageSize=2&page=2')).body.data).toHaveLength(2);
    expect((await publicList(product.slug, '?rating=7')).status).toBe(422);
    expect((await publicList(product.slug, '?sort=hack')).status).toBe(422);
  });

  // Bối cảnh: Sản phẩm có 4 đánh giá đã duyệt với tổng số sao là 5 + 4 + 5 + 2 = 16.
  // Hành động: Gọi API chi tiết sản phẩm theo `slug`.
  // Kỳ vọng: Dữ liệu sản phẩm trả kèm đúng `reviewCount: 4` và `ratingSum: 16`.
  it('carries the counters on the product detail', async () => {
    const product = await approvedReviews();
    const detail = (await call('get', `/api/v1/products/${product.slug}`, { brand: null })).body
      .data;

    expect(detail).toMatchObject({ reviewCount: 4, ratingSum: 16 });
  });

  // Bối cảnh: Sản phẩm đã bị chuyển sang trạng thái nháp (DRAFT), không còn bán công khai.
  // Hành động: Gọi API lấy danh sách đánh giá công khai của sản phẩm đó.
  // Kỳ vọng: Trả về 404 Not Found.
  it('is 404 for a product that is not on sale', async () => {
    const product = await productForReview();
    await prisma.product.update({
      where: { id: product.id },
      data: { status: PRODUCT_STATUS.DRAFT },
    });

    expect((await publicList(product.slug)).status).toBe(404);
  });

  // Bối cảnh: Người mua có tên hiển thị toàn khoảng trắng (`'   '`).
  // Hành động: Tạo và duyệt đánh giá, rồi đọc lại từ danh sách công khai.
  // Kỳ vọng: Tên tác giả tự động hiển thị mặc định là `"Khách hàng"`.
  it('falls back to "Khách hàng" without a name', async () => {
    const product = await productForReview();
    const user = await createUser({ fullName: '   ' });
    await orderWith(user.id, product.variants[0].id);
    const { id } = (await create(user.token, body(product.id))).body.data;
    await approve(id);

    expect((await publicList(product.slug)).body.data[0].authorName).toBe('Khách hàng');
  });
});

// Nhóm kịch bản kiểm tra dữ liệu chi tiết đơn hàng phục vụ nút "Viết đánh giá" trên giao diện.
describe('order detail for the review button', () => {
  // Bối cảnh: Người mua có đơn hàng chứa một dòng sản phẩm (gắn với `variantId`).
  // Hành động: Lấy chi tiết đơn hàng khi biến thể còn tồn tại, sau đó mô phỏng biến thể bị xoá
  // (`variantId: null`) rồi gọi lại chi tiết đơn hàng.
  // Kỳ vọng: Dòng sản phẩm trả về `product: { id, slug }` (không trả thừa object `variant`),
  // và trở thành `product: null` khi biến thể không còn nữa.
  it('tells which product each line is (null once its variant is gone), without the variant itself', async () => {
    // Chuẩn bị đơn hàng của người mua
    const { product, user } = await buyer();
    const order = await prisma.order.findFirstOrThrow({ where: { userId: user.id } });

    // Kiểm tra khi biến thể vẫn còn liên kết với dòng đơn hàng
    const res = await call('get', `/api/v1/orders/${order.code}`, { token: user.token });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0].product).toEqual({ id: product.id, slug: product.slug });
    expect(res.body.data.items[0]).not.toHaveProperty('variant');

    // Mô phỏng biến thể đã bị xoá (khóa ngoại đặt về null) và kiểm tra lại phản hồi
    await prisma.orderItem.updateMany({
      where: { orderId: order.id },
      data: { variantId: null },
    });
    expect(
      (await call('get', `/api/v1/orders/${order.code}`, { token: user.token })).body.data.items[0]
        .product,
    ).toBeNull();
  });
});
