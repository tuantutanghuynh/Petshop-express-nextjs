// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử giao diện thanh toán (`CheckoutView`) khi hoạt động cùng `CartProvider`.
 * Các kịch bản trọng tâm:
 * - Giữ nguyên thông tin địa chỉ khách đã nhập và khóa nút đặt hàng khi sản phẩm bất ngờ hết hàng lúc bấm đặt.
 * - Lưu tạm địa chỉ trong context khi khách chuyển sang trang giỏ hàng chỉnh sửa rồi quay lại.
 * - Xóa sạch địa chỉ nháp khi khách đăng xuất để tránh lộ thông tin cho người đăng nhập kế tiếp trên cùng tab.
 * - Điều hướng tới trang chi tiết đơn hàng mới mà không bị nhấp nháy thông báo giỏ hàng trống, kể cả khi tải lại giỏ bị treo.
 */
import { act, createElement as h, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider, useCart } from '../components/cart/CartProvider';
import { CheckoutView } from '../components/checkout/CheckoutView';
import { cleanup, render, settle, submit, type } from './helpers/render';

// Giả lập router của Next.js để theo dõi các lời gọi chuyển trang (`replace`, `refresh`, `push`)
const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));

// Hàm trợ giúp tạo một dòng sản phẩm mẫu trong giỏ hàng, hỗ trợ ghi đè thuộc tính theo từng kịch bản test
const line = (over: object = {}) => ({
  id: 'l1',
  quantity: 2,
  unitPrice: 50000,
  lineTotal: 100000,
  available: 5,
  warnings: [] as string[],
  product: { id: 'p1', name: 'Pate mèo', slug: 'pate-meo', image: null },
  variant: { id: 'v1', sku: 'PATE-1', variantAttributes: {} },
  ...over,
});

// Các trạng thái giỏ hàng mẫu dùng xuyên suốt các test: hợp lệ, có sản phẩm hết hàng và giỏ trống
const goodCart = { items: [line()], subtotal: 100000, hasIssues: false };
const soldOutCart = {
  items: [line({ available: 0, warnings: ['OUT_OF_STOCK'] })],
  subtotal: 100000,
  hasIssues: true,
};
const emptyCart = { items: [], subtotal: 0, hasIssues: false };

// Hàm tạo đối tượng Response JSON theo đúng định dạng chuẩn `{ data, meta, error }` của backend
const json = (status: number, data: unknown, error: unknown = null) =>
  new Response(JSON.stringify({ data, meta: null, error }), { status });

// Biến trạng thái mock cho API giỏ hàng và API tạo đơn hàng (`/api/orders`)
let cart: unknown = goodCart;
let order: () => Response = () => json(500, null);

// Trước mỗi test: đặt lại giỏ hàng hợp lệ và stub hàm `fetch` toàn cục để phân nhánh giữa tạo đơn và lấy giỏ hàng
beforeEach(() => {
  cart = goodCart;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      (url === '/api/orders' ? order() : json(200, cart)),
    ),
  );
});

// Sau mỗi test: dọn DOM đã render, khôi phục global và xóa lịch sử gọi mock
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Component giả lập bố cục ứng dụng thực tế: `CartProvider` luôn được giữ nguyên (mounted),
// chỉ nội dung trang con chuyển đổi qua lại giữa trang thanh toán ('checkout') và trang khác ('other').
let goTo: (page: 'checkout' | 'other') => Promise<void>;
let context: ReturnType<typeof useCart>;
function Site() {
  const [current, setCurrent] = useState('checkout');
  const cartContext = useCart();

  useEffect(() => {
    goTo = (page) => act(async () => setCurrent(page));
    context = cartContext;
  });

  return current === 'checkout' ? h(CheckoutView, { bank: null }) : null;
}

// Render ứng dụng với `CartProvider` và chờ các lời gọi bất đồng bộ ban đầu hoàn tất
const open = async () => {
  const page = await render(h(CartProvider, null, h(Site)));
  await settle();
  return page;
};

// Lấy giá trị hiện tại của một ô input theo thuộc tính `name`
const field = (page: HTMLElement, name: string) =>
  page.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value;

// Điền đầy đủ thông tin địa chỉ giao hàng hợp lệ vào form thanh toán
async function fillAddress(page: HTMLElement) {
  await type(page, 'fullName', 'Khách Thử');
  await type(page, 'phone', '0901234567');
  await type(page, 'addressLine', '12 Lê Lợi, Phường 1');
  await type(page, 'city', 'TP.HCM');
}

// Cấu hình mock API tạo đơn để mô phỏng tình huống sản phẩm vừa hết hàng đúng lúc khách bấm đặt (HTTP 409)
function soldOutOnSubmit() {
  order = () => {
    cart = soldOutCart;
    return json(409, null, {
      code: 'OUT_OF_STOCK',
      message: 'Pate mèo đã hết hàng',
    });
  };
}

// Nhóm test kiểm tra toàn bộ luồng đặt hàng, xử lý lỗi hết hàng và quản lý nháp địa chỉ của CheckoutView
describe('CheckoutView', () => {
  // Đầu vào: khách điền địa chỉ và bấm đặt hàng, nhưng server báo 409 OUT_OF_STOCK
  // -> hành động: điền form và submit
  // -> kết quả: giữ nguyên địa chỉ đã gõ, hiện thông báo lỗi kèm link về giỏ hàng, focus vào vùng lỗi và vô hiệu hóa mọi nút đặt hàng
  it('keeps the typed address and blocks ordering when an item sells out', async () => {
    // Chuẩn bị mock hết hàng, mở trang, điền địa chỉ và gửi đơn
    soldOutOnSubmit();
    const page = await open();
    await fillAddress(page);
    await submit(page);

    // Kiểm tra dữ liệu người dùng không bị mất và thông báo lỗi kèm đường dẫn về giỏ hàng xuất hiện
    expect(field(page, 'fullName')).toBe('Khách Thử');
    expect(field(page, 'addressLine')).toBe('12 Lê Lợi, Phường 1');
    expect(page.textContent).toContain('Pate mèo đã hết hàng');
    expect(page.querySelector('a[href="/gio-hang"]')).not.toBeNull();

    // Kiểm tra focus được chuyển tới vùng chứa thông báo lỗi để người dùng di động thấy ngay lý do nút đặt hàng bị khóa
    expect(document.activeElement).toBe(
      page.querySelector('[role="alert"]')?.parentElement,
    );

    // Kiểm tra tất cả nút submit trên trang đều bị vô hiệu hóa
    const buttons = Array.from(
      page.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
    );
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });

  // Đầu vào: khách gặp lỗi hết hàng sau khi điền địa chỉ, rời sang trang khác để sửa giỏ rồi quay lại trang thanh toán
  // -> hành động: chuyển sang 'other', tải lại giỏ hàng hợp lệ rồi quay về 'checkout'
  // -> kết quả: toàn bộ địa chỉ đã gõ trước đó vẫn được khôi phục đầy đủ
  it('still has the address after the customer fixes the cart and comes back', async () => {
    // Bước 1: Gặp lỗi hết hàng rồi rời trang thanh toán sang trang khác
    soldOutOnSubmit();
    const page = await open();
    await fillAddress(page);
    await submit(page);
    await goTo('other');

    // Bước 2: Giỏ hàng đã được sửa hợp lệ, tải lại context và quay về trang thanh toán
    cart = goodCart;
    await act(() => context.reload());
    await goTo('checkout');

    // Bước 3: Kiểm tra các trường địa chỉ vẫn còn nguyên giá trị đã nhập
    expect(field(page, 'fullName')).toBe('Khách Thử');
    expect(field(page, 'phone')).toBe('0901234567');
    expect(field(page, 'city')).toBe('TP.HCM');
  });

  // Đầu vào: khách đã nhập địa chỉ rồi đăng xuất, sau đó người dùng khác đăng nhập trên cùng tab trình duyệt
  // -> hành động: rời trang thanh toán, gọi `context.logout()`, nạp lại giỏ hàng mới rồi mở lại trang thanh toán
  // -> kết quả: ô họ tên trống rỗng, địa chỉ của người trước đã bị xóa sạch
  it('forgets the address once the customer is signed out', async () => {
    // Bước 1: Người dùng thứ nhất nhập địa chỉ rồi đăng xuất
    soldOutOnSubmit();
    const page = await open();
    await fillAddress(page);
    await submit(page);
    await goTo('other');
    cart = null;
    await act(() => context.logout());

    // Bước 2: Người dùng tiếp theo đăng nhập trên cùng tab và vào trang thanh toán
    cart = goodCart;
    await act(() => context.reload());
    await goTo('checkout');

    // Bước 3: Đảm bảo không còn sót lại dữ liệu địa chỉ của phiên trước
    expect(field(page, 'fullName')).toBe('');
  });

  // Đầu vào: API tạo đơn trả về thành công (201) cùng mã đơn `DH123` và giỏ hàng sau đó trở thành rỗng
  // -> hành động: điền địa chỉ và bấm đặt hàng
  // -> kết quả: gọi `router.replace` tới trang chi tiết đơn mới, hiện thông báo thành công và không bị lóe dòng "Giỏ hàng đang trống"
  it('opens the order without flashing an empty cart', async () => {
    // Giả lập backend tạo đơn thành công và làm trống giỏ hàng ngay sau đó
    order = () => {
      cart = emptyCart;
      return json(201, { code: 'DH123' });
    };
    const page = await open();
    await fillAddress(page);
    await submit(page);

    expect(nav.replace).toHaveBeenCalledWith('/tai-khoan/don-hang/DH123?moi=1');
    expect(page.textContent).not.toContain('Giỏ hàng đang trống');
    expect(page.textContent).toContain('Đặt hàng thành công');
  });

  // Đầu vào: API tạo đơn trả về thành công (`DH9`) nhưng request tải lại giỏ hàng bị treo vô hạn (Promise không resolve)
  // -> hành động: điền địa chỉ và gửi đơn hàng
  // -> kết quả: vẫn chuyển hướng ngay sang trang chi tiết đơn hàng `/tai-khoan/don-hang/DH9?moi=1` mà không bị kẹt chờ giỏ hàng
  it('opens the order even when the cart cannot be reloaded', async () => {
    const page = await open();
    await fillAddress(page);

    // Ghi đè fetch: `/api/orders` thành công ngay, còn các request khác (reload giỏ) treo mãi không phản hồi
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        (url === '/api/orders'
          ? Promise.resolve(json(201, { code: 'DH9' }))
          : new Promise(() => undefined)),
      ),
    );
    await submit(page);

    expect(nav.replace).toHaveBeenCalledWith('/tai-khoan/don-hang/DH9?moi=1');
  });
});
