// [Giai đoạn 8 — Frontend Test: BFF, Cookie httpOnly, Refresh & Revalidate] Xem: docs/REBUILD_INDEX.md
// @vitest-environment node

/**
 * Bộ test cho hàm xác thực và kiểm duyệt yêu cầu làm mới cache (`authorizeRevalidate` trong `lib/bff/revalidate.ts`).
 *
 * Mục đích:
 * - Endpoint `POST /api/revalidate` cho phép trang quản trị xóa/làm mới cache storefront ngay sau khi lưu thay đổi.
 * - Vì thao tác này ảnh hưởng trực tiếp tới hiệu năng và dữ liệu hiển thị toàn site, chỉ quản trị viên (`admin`)
 *   mới được phép gọi — quyền này bắt buộc phải xác minh lại với backend `/auth/me` chứ không bao giờ tin lời client.
 * - Chỉ chấp nhận danh sách cache tag hợp lệ nằm trong whitelist và kiểm tra payload trước khi gọi sang backend.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authorizeRevalidate } from '../lib/bff/revalidate';

// Mảng ghi lại toàn bộ yêu cầu `fetch` mà hàm đã gửi tới backend để kiểm chứng trong từng test
let calls: Array<{ url: string; init: RequestInit }>;

// Hàm trợ giúp giả lập phản hồi từ backend bằng `vi.stubGlobal('fetch', ...)`
function backend(status: number, body: unknown) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}

// Thiết lập địa chỉ API backend giả lập trước mỗi test
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://api.test/api/v1'));

// Khôi phục biến môi trường và hàm `fetch` toàn cục sau mỗi test để không ảnh hưởng test khác
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// Phản hồi mẫu từ `/auth/me` khi token thuộc về tài khoản quản trị viên (`admin`)
const admin = { data: { id: 'a', role: 'admin' }, meta: null, error: null };

// Nhóm kiểm thử phân quyền, kiểm tra dữ liệu đầu vào và xử lý lỗi mạng của `authorizeRevalidate`
describe('authorizeRevalidate', () => {
  // Đầu vào: token admin hợp lệ kèm các tag `reviews` và `products`
  // Hành động: gọi `authorizeRevalidate`
  // Kết quả mong đợi: cho phép làm mới (`ok: true`) để khi admin duyệt đánh giá thì trang sản phẩm cập nhật ngay
  it('accepts the reviews tag (admin moderation refreshes the product page reviews)', async () => {
    backend(200, admin);
    expect(
      await authorizeRevalidate('Bearer AT', { tags: ['reviews', 'products'] }, {}),
    ).toEqual({
      ok: true,
      tags: ['reviews', 'products'],
    });
  });

  // Đầu vào: token admin hợp lệ và các tag hợp lệ (`blog`, `gallery`)
  // Hành động: gọi `authorizeRevalidate`
  // Kết quả mong đợi: trả về `ok: true` cùng danh sách tag, đồng thời xác minh hàm đã gọi đúng `/auth/me` kèm header `Authorization`
  it('accepts an admin token and known tags', async () => {
    backend(200, admin);
    const res = await authorizeRevalidate(
      'Bearer AT',
      { tags: ['blog', 'gallery'] },
      {},
    );
    expect(res).toEqual({ ok: true, tags: ['blog', 'gallery'] });
    expect(calls[0].url).toBe('http://api.test/api/v1/auth/me');
    expect(new Headers(calls[0].init.headers).get('Authorization')).toBe(
      'Bearer AT',
    );
  });

  // Đầu vào: token hợp lệ nhưng backend trả về vai trò khách hàng thường (`customer`)
  // Hành động: gọi `authorizeRevalidate`
  // Kết quả mong đợi: từ chối với mã `403` (`ok: false`)
  it('refuses a customer token', async () => {
    backend(200, {
      data: { id: 'c', role: 'customer' },
      meta: null,
      error: null,
    });
    expect(
      await authorizeRevalidate('Bearer AT', { tags: ['blog'] }, {}),
    ).toMatchObject({ ok: false, status: 403 });
  });

  // Đầu vào: không có header Authorization (`null`) hoặc có token nhưng bị backend từ chối (401)
  // Hành động: gọi `authorizeRevalidate` cho cả hai trường hợp
  // Kết quả mong đợi: thiếu token trả về `401` ngay (không tốn gọi backend); token sai trả về `403`
  it('refuses a missing or rejected token without trusting the request', async () => {
    backend(401, { data: null, error: { code: 'INVALID_TOKEN' } });

    // Không có header Authorization: chặn ngay tại BFF với mã 401 và không gọi `fetch` sang backend
    expect(
      await authorizeRevalidate(null, { tags: ['blog'] }, {}),
    ).toMatchObject({ ok: false, status: 401 });
    expect(calls).toHaveLength(0);

    // Có token nhưng bị backend báo không hợp lệ: từ chối với mã 403
    expect(
      await authorizeRevalidate('Bearer bad', { tags: ['blog'] }, {}),
    ).toMatchObject({ ok: false, status: 403 });
  });

  // Đầu vào: các body sai quy tắc (tag ngoài whitelist `users`, mảng rỗng, không phải mảng, `null`, phần tử không phải chuỗi)
  // Hành động: lặp gọi `authorizeRevalidate` với từng payload lỗi
  // Kết quả mong đợi: tất cả đều trả về lỗi `400` và không hề gọi sang backend (validate body trước khi gọi mạng)
  it('accepts only known tags, and at least one', async () => {
    backend(200, admin);
    for (const body of [
      { tags: ['users'] },
      { tags: [] },
      { tags: 'blog' },
      null,
      { tags: ['blog', 1] },
    ]) {
      expect(await authorizeRevalidate('Bearer AT', body, {})).toMatchObject({
        ok: false,
        status: 400,
      });
    }
    // Dữ liệu body được kiểm tra trước nên backend không bị gọi lần nào khi payload không hợp lệ
    expect(calls).toHaveLength(0);
  });

  // Đầu vào: hàm `fetch` ném lỗi mạng (`TypeError`) giả lập tình huống backend bị sập/không kết nối được
  // Hành động: gọi `authorizeRevalidate`
  // Kết quả mong đợi: bắt lỗi gọn gàng và trả về mã `502` (Bad Gateway)
  it('reports an unreachable backend as 502', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('down');
      }),
    );
    expect(
      await authorizeRevalidate('Bearer AT', { tags: ['blog'] }, {}),
    ).toMatchObject({ ok: false, status: 502 });
  });
});
