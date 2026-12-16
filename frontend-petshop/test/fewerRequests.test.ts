// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountView } from '../components/account/AccountView';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { FrequentlyBought } from '../components/product/FrequentlyBought';
import type { RelatedProduct } from '../lib/types';
import { cleanup, render, settle } from './helpers/render';

/**
 * Kiểm thử tối ưu số lượng request mạng mà khách hàng phải chờ (audit F-5):
 * 1. Khi thêm cả combo "Thường mua cùng nhau", chỉ gọi API đọc lại giỏ hàng đúng 1 lần
 *    sau khi đã thêm xong món cuối cùng (không đọc lại sau từng món).
 * 2. Khi mở trang tài khoản, gọi đồng thời API lấy thông tin khách hàng và danh sách đơn hàng
 *    thay vì chờ tuần tự từng request.
 */

// Giả lập các hàm điều hướng của Next.js bằng vi.hoisted để dùng được trong vi.mock ở đầu file
const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  usePathname: () => '/san-pham/hat',
}));

// Dọn dẹp DOM, khôi phục các biến toàn cục (như fetch) và xóa lịch sử mock sau mỗi bài test
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Hàm tiện ích tạo đối tượng Response JSON theo đúng cấu trúc chuẩn { data, meta, error } của backend
const answer = (status: number, data: unknown, code?: string) =>
  new Response(
    JSON.stringify({ data, meta: null, error: code ? { code } : null }),
    { status },
  );

// Nhóm kịch bản kiểm thử luồng thêm nhiều sản phẩm cùng lúc (combo thường mua kèm)
describe('adding a bundle', () => {
  // Tạo dữ liệu mẫu cho một sản phẩm kèm 1 biến thể (variant) còn hàng
  const product = (id: string) =>
    ({
      id,
      name: `Món ${id}`,
      slug: id,
      images: [],
      variants: [
        {
          id: `v-${id}`,
          sku: id,
          price: 10_000,
          compareAtPrice: null,
          stockQuantity: 5,
          reservedQuantity: 0,
          variantAttributes: {},
          imageUrl: null,
        },
      ],
    }) as unknown as RelatedProduct;

  // Component phụ hiển thị số lượng sản phẩm hiện có trong giỏ hàng lấy từ CartProvider
  function Badge() {
    const { cart } = useCart();
    return h('output', null, String(cart?.items.length ?? '-'));
  }

  // Giả lập server quản lý giỏ hàng; tham số `refuse` ánh xạ variantId -> mã lỗi khi thêm món đó
  function installServer(refuse: Record<string, { status: number; code: string }> = {}) {
    const calls: string[] = [];
    const items: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        // Nếu ứng dụng thử làm mới token khi gặp 401 -> trả về chưa đăng nhập
        if (url === '/api/auth/refresh') {
          return answer(401, null, 'UNAUTHENTICATED');
        }

        // Mọi request không phải thêm sản phẩm vào giỏ đều được xem là lượt đọc giỏ hàng
        if (url !== '/api/cart/items') {
          calls.push('read');
          return answer(200, { items: [...items], subtotal: 0, hasIssues: false });
        }

        // Ghi nhận variantId đang được thêm và kiểm tra xem có bị cấu hình trả lỗi hay không
        const { variantId } = JSON.parse(String(init.body)) as { variantId: string };
        calls.push(variantId);

        const no = refuse[variantId];
        if (no) {
          return answer(no.status, null, no.code);
        }

        // Thêm thành công vào giỏ giả lập trên server
        items.push(variantId);
        return answer(201, {});
      }),
    );

    return calls;
  }

  // Render giao diện combo gồm 1 sản phẩm chính (a) + 2 sản phẩm kèm (b, c), sau đó bấm nút "Thêm..."
  async function addAll() {
    const el = await render(
      h(
        CartProvider,
        null,
        h(Badge),
        h(FrequentlyBought, { main: product('a'), related: [product('b'), product('c')] }),
      ),
    );
    await settle();

    // Tìm nút bấm có nhãn bắt đầu bằng "Thêm" và kích hoạt sự kiện click
    await act(async () =>
      [...el.querySelectorAll('button')]
        .find((b) => b.textContent?.startsWith('Thêm'))
        ?.click(),
    );
    await settle();

    return el;
  }

  // Bối cảnh: Cả 3 sản phẩm trong combo đều còn hàng.
  // Hành động: Bấm thêm toàn bộ combo vào giỏ.
  // Kết quả: Chỉ đọc giỏ hàng 1 lần lúc khởi tạo và 1 lần sau khi thêm xong món cuối (v-c),
  //          giỏ có 3 món và hiển thị thông báo đã thêm 3 sản phẩm.
  it('reads the cart once, after the last item', async () => {
    const calls = installServer();
    const el = await addAll();

    expect(calls).toEqual(['read', 'v-a', 'v-b', 'v-c', 'read']);
    expect(el.querySelector('output')?.textContent).toBe('3');
    expect(el.textContent).toContain('Đã thêm 3 sản phẩm vào giỏ hàng.');
  });

  // Bối cảnh: Sản phẩm giữa (v-b) báo lỗi 409 hết hàng (PRODUCT_UNAVAILABLE), 2 món còn lại bình thường.
  // Hành động: Bấm thêm toàn bộ combo.
  // Kết quả: Vẫn tiếp tục thêm món cuối (v-c), đọc giỏ lại 1 lần ở cuối, giữ 2 món thành công
  //          và báo rõ tên món chưa thêm được ("Món b").
  it('names the item that sold out and keeps the others', async () => {
    const calls = installServer({ 'v-b': { status: 409, code: 'PRODUCT_UNAVAILABLE' } });
    const el = await addAll();

    expect(calls).toEqual(['read', 'v-a', 'v-b', 'v-c', 'read']);
    expect(el.querySelector('output')?.textContent).toBe('2');
    expect(el.textContent).toContain('Đã thêm 2 sản phẩm. Chưa thêm được: Món b');
  });

  // Bối cảnh: Khi thêm món thứ hai (v-b), server trả 401 phiên đăng nhập hết hạn (ACCESS_EXPIRED).
  // Hành động: Bấm thêm toàn bộ combo.
  // Kết quả: Dừng ngay việc gọi thêm món tiếp theo (v-c) và điều hướng về trang đăng nhập kèm tham số next.
  it('stops at an ended session and opens the login', async () => {
    const calls = installServer({ 'v-b': { status: 401, code: 'ACCESS_EXPIRED' } });
    await addAll();

    expect(calls).not.toContain('v-c');
    expect(nav.push).toHaveBeenCalledWith(
      `/dang-nhap?next=${encodeURIComponent('/san-pham/hat')}`,
    );
  });
});

// Nhóm kịch bản kiểm thử việc tải dữ liệu song song trên trang tài khoản khách hàng
describe('the account page', () => {
  // Bối cảnh: Trang AccountView vừa được render, mọi request fetch đều treo (chưa trả kết quả).
  // Hành động: Render AccountView bên trong CartProvider.
  // Kết quả: Cả hai endpoint /api/auth/me và /api/orders?page=1 đều được gọi ngay lập tức
  //          (không bị tuần tự hóa chờ /api/auth/me xong mới gọi /api/orders).
  it('asks for the orders without waiting for the customer', async () => {
    const urls: string[] = [];

    // Giả lập fetch trả về Promise không bao giờ resolve để chứng minh request thứ 2 không chờ request thứ 1
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        urls.push(url);
        return new Promise<Response>(() => undefined);
      }),
    );

    await render(h(CartProvider, null, h(AccountView)));

    expect(urls).toEqual(expect.arrayContaining(['/api/auth/me', '/api/orders?page=1']));
  });
});
