// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ kiểm thử các tình huống race condition (phản hồi mạng đến sai thứ tự) và phiên đăng nhập
 * hết hạn đúng thời điểm quản trị viên lưu dữ liệu (theo hạng mục kiểm toán F-4.3, F-4.4).
 *
 * Tại sao cần kiểm tra:
 * - Khi người dùng thao tác nhanh (tải lại giỏ hàng, bấm chuyển bộ lọc đánh giá liên tục), request
 *   gửi trước có thể trả kết quả chậm hơn request gửi sau. Nếu component không hủy/bỏ qua phản hồi
 *   cũ, giao diện sẽ hiển thị sai dữ liệu lỗi thời.
 * - Khi quản trị viên gọi làm mới cache storefront (`revalidateStorefront`) mà access token vừa hết hạn
 *   (401/403), hệ thống phải tự động gọi `/api/auth/refresh` một lần rồi gửi lại yêu cầu, và dừng
 *   gọn gàng (không lặp vô hạn) nếu không còn phiên đăng nhập hợp lệ.
 */
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { ReviewList } from '../components/reviews/ReviewList';
import { revalidateStorefront } from '../lib/adminRevalidate';
import { cleanup, render, settle } from './helpers/render';

// Hàm tạo nhanh Response HTTP 200 thành công đúng cấu trúc envelope `{ data, meta, error: null }`.
const ok = (data: unknown, meta: unknown = null) =>
  new Response(JSON.stringify({ data, meta, error: null }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

// Hàm tạo nhanh Response HTTP lỗi (401, 403...) với mã lỗi tương ứng.
const refused = (status: number, code: string) =>
  new Response(JSON.stringify({ data: null, meta: null, error: { code } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// Giả lập `fetch` thủ công: mọi request đều bị "treo" trong mảng `waiting` để bài test chủ động
// gọi `waiting[i].answer(...)` theo bất kỳ thứ tự nào (ví dụ cho request mới xong trước, request cũ xong sau).
function manualFetch() {
  const waiting: { url: string; answer: (r: Response) => Promise<void> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string) =>
        new Promise<Response>((resolve) => {
          waiting.push({
            url,
            answer: async (r) => {
              await act(async () => resolve(r));
              await settle();
            },
          });
        }),
    ),
  );
  return waiting;
}

// Sau mỗi test: gỡ cây React đã render và khôi phục các hàm global đã mock (`fetch`).
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

// Nhóm kiểm thử race condition cho giỏ hàng (`CartProvider`).
describe('the cart', () => {
  // Component thăm dò nhỏ dùng để hiển thị số sản phẩm hiện tại và bấm gọi `reload()` trong test.
  function Probe() {
    const { cart, reload } = useCart();
    return createElement(
      'button',
      { onClick: () => void reload() },
      `items: ${cart?.items.length ?? '-'}`,
    );
  }

  // Đầu vào: CartProvider gửi 2 request tải giỏ hàng nối tiếp (request #0 lúc mount, request #1 khi bấm reload).
  // Hành động: trả phản hồi của request #1 (2 sản phẩm) trước, sau đó mới trả phản hồi của request #0 (giỏ rỗng).
  // Kết quả mong đợi: giao diện giữ nguyên kết quả mới nhất (`items: 2`), không bị phản hồi cũ ghi đè thành 0.
  it('keeps the newest answer when an older one arrives last', async () => {
    // Chuẩn bị mock fetch và render CartProvider cùng nút bấm reload.
    const waiting = manualFetch();
    const el = await render(createElement(CartProvider, null, createElement(Probe)));

    // Kích hoạt request thứ 2 trước khi request đầu tiên kịp hoàn tất.
    await act(async () => el.querySelector('button')?.click());
    expect(waiting).toHaveLength(2);

    // Mô phỏng phản hồi đến sai thứ tự: request mới xong trước, request cũ về sau.
    await waiting[1].answer(ok({ items: [1, 2] }));
    await waiting[0].answer(ok({ items: [] }));

    // Kiểm tra UI vẫn hiển thị dữ liệu của request mới nhất.
    expect(el.textContent).toBe('items: 2');
  });
});

// Nhóm kiểm thử race condition cho bộ lọc đánh giá sản phẩm (`ReviewList`).
describe('review filters', () => {
  // Hàm tạo nhanh một đối tượng đánh giá giả để trả về từ API.
  const review = (id: string, content: string) => ({
    id,
    rating: 5,
    content,
    images: [],
    authorName: 'Lan',
    createdAt: '2026-12-01T00:00:00Z',
    adminReply: null,
    adminReplyAt: null,
  });

  // Đầu vào: danh sách đánh giá đang mở, người dùng bấm liên tiếp bộ lọc "5 sao" rồi chuyển ngay sang "1 sao".
  // Hành động: cho phản hồi của bộ lọc "1 sao" (gửi sau) về trước, phản hồi của "5 sao" (gửi trước) về sau.
  // Kết quả mong đợi: chỉ hiển thị đánh giá của bộ lọc cuối cùng ("một sao"), bỏ qua phản hồi trễ ("năm sao").
  it('show the last filter chosen, whichever answer comes last', async () => {
    // Chuẩn bị mock fetch và render ReviewList.
    const waiting = manualFetch();
    const el = await render(
      createElement(ReviewList, {
        slug: 'hat',
        initial: [],
        initialTotal: 0,
        withImages: 0,
      } as never),
    );

    // Hàm tìm nút lọc (chip) theo nhãn hiển thị.
    const chip = (t: string) =>
      [...el.querySelectorAll('button')].find((b) => b.textContent === t);

    // Người dùng chọn "5 sao" rồi đổi nhanh sang "1 sao" tạo 2 request song song.
    await act(async () => chip('5 sao')?.click());
    await act(async () => chip('1 sao')?.click());

    // Trả kết quả của request sau ("1 sao") trước, sau đó mới trả kết quả của request cũ ("5 sao").
    await waiting[1].answer(ok([review('a', 'một sao')], { total: 1 }));
    await waiting[0].answer(ok([review('b', 'năm sao')], { total: 1 }));

    // Kiểm tra giao diện chỉ hiển thị kết quả của lần chọn cuối cùng.
    expect(el.textContent).toContain('một sao');
    expect(el.textContent).not.toContain('năm sao');
  });
});

// Nhóm kiểm thử làm mới cache storefront (`revalidateStorefront`) khi phiên đăng nhập vừa hết hạn.
describe('refreshing the storefront after a save', () => {
  // Đầu vào: gọi `revalidateStorefront(['blog'])` khi lần gọi đầu tiên bị từ chối với mã 401 hoặc 403.
  // Hành động: mock `/api/auth/refresh` trả về thành công để làm mới phiên, sau đó lần gọi revalidate thứ 2 thành công.
  // Kết quả mong đợi: tuần tự gọi đúng 3 endpoint: `/api/revalidate` → `/api/auth/refresh` → `/api/revalidate`.
  it.each([401, 403])(
    'renews an expired session once and tries again (%i)',
    async (status) => {
      const urls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          urls.push(url);
          if (url === '/api/auth/refresh') {
            return ok({ refreshed: true });
          }
          return urls.length === 1 ? refused(status, 'UNAUTHENTICATED') : ok({});
        }),
      );

      await revalidateStorefront(['blog']);

      expect(urls).toEqual([
        '/api/revalidate',
        '/api/auth/refresh',
        '/api/revalidate',
      ]);
    },
  );

  // Đầu vào: cả yêu cầu `/api/revalidate` lẫn `/api/auth/refresh` đều trả về 401 (phiên đã mất hoàn toàn).
  // Hành động: gọi `revalidateStorefront(['blog'])` (chặn `console.warn` để log test gọn gàng).
  // Kết quả mong đợi: không ném lỗi làm hỏng trải nghiệm lưu bài và dừng sau đúng 2 lần gọi fetch (1 revalidate + 1 refresh).
  it('gives up quietly when there is no session left', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => refused(401, 'UNAUTHENTICATED'));
    vi.stubGlobal('fetch', fetchMock);

    await revalidateStorefront(['blog']);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
