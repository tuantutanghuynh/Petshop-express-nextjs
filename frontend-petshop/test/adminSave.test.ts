// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test tích hợp cho hành vi lưu dữ liệu an toàn trên các màn hình Admin
 * (`ProductEditor` và `ReviewsManager`).
 *
 * Kiểm tra các cam kết giao tiếp giữa Frontend và Backend:
 * - Form sản phẩm gửi toàn bộ thay đổi (thông tin chung + biến thể sửa + biến thể mới)
 *   trong 1 request duy nhất để backend lưu hoặc từ chối nguyên khối (atomic).
 * - Khi backend báo lỗi validation của một biến thể, UI focus đúng ô bị lỗi và giữ nguyên
 *   dữ liệu người dùng vừa nhập.
 * - Sắp xếp lại ảnh sản phẩm chỉ gửi 1 request PUT chứa danh sách ID theo thứ tự mới.
 * - Duyệt đánh giá gửi kèm `updatedAt` (optimistic locking) để tránh ghi đè dữ liệu cũ.
 */
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductEditor } from '../components/admin/products/ProductEditor';
import { ReviewsManager } from '../components/admin/reviews/ReviewsManager';
import { cleanup, render, settle, submit, type } from './helpers/render';

// Mock router và query params của Next.js bằng vi.hoisted để dùng được trong vi.mock ở top-level.
const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));
const noParams = vi.hoisted(() => new URLSearchParams());

vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  useSearchParams: () => noParams,
}));

// Dọn DOM, khôi phục global (như fetch) và xoá lịch sử mock sau mỗi test case.
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Kiểu dữ liệu đại diện cho request ghi (non-GET) được gửi đi và phản hồi giả lập từ server.
type Sent = {
  method: string;
  path: string;
  body: unknown;
};

type Answer = {
  status?: number;
  data?: unknown;
  error?: {
    code: string;
    message: string;
    details: unknown;
  };
};

// Helper giả lập global `fetch`: chặn mọi lời gọi `/api/admin/...`, ghi nhận các request thay đổi
// dữ liệu (POST/PUT/PATCH/DELETE) vào mảng `sent` để test kiểm tra payload gửi đi.
function installServer(answer: (method: string, path: string) => Answer | undefined) {
  const sent: Sent[] = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = String(url).replace('/api/admin', '');

      // Chỉ ghi lại các request thay đổi trạng thái gửi tới BFF admin.
      if (method !== 'GET' && String(url).startsWith('/api/admin')) {
        sent.push({
          method,
          path,
          body: init?.body ? JSON.parse(init.body as string) : undefined,
        });
      }

      const a = answer(method, path) ?? { data: [] };
      return new Response(
        JSON.stringify({
          data: a.data ?? null,
          meta: null,
          error: a.error ?? null,
        }),
        { status: a.status ?? 200 },
      );
    }),
  );

  return sent;
}

// Dữ liệu mẫu (fixture) cho biến thể, ảnh và sản phẩm ban đầu trên server.
const variant = (id: string, sku: string) => ({
  id,
  sku,
  price: 50_000,
  compareAtPrice: null,
  stockQuantity: 5,
  reservedQuantity: 0,
  variantAttributes: {},
  imageUrl: null,
});

const img = (id: string, position: number) => ({
  id,
  url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`,
  altText: null,
  position,
});

const product = {
  id: 'p1',
  name: 'Hạt cũ',
  slug: 'hat-cu',
  brand: null,
  description: null,
  status: 'draft',
  categoryId: 'c1',
  attributes: {},
  related: [],
  category: {
    id: 'c1',
    name: 'Hạt',
    slug: 'hat',
    attributes: [],
  },
  variants: [variant('a', 'A'), variant('b', 'B')],
  images: [img('i1', 0), img('i2', 1)],
};

// Helper tìm nút theo text hiển thị hoặc aria-label, click trong `act()` và chờ React ổn định.
async function press(page: HTMLElement, label: string) {
  const button = [...page.querySelectorAll('button')].find(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label,
  );
  if (!button) {
    throw new Error(`no button "${label}"`);
  }

  await act(async () => button.click());
  await settle();
}

// Nhóm test màn hình chỉnh sửa sản phẩm (`ProductEditor`).
describe('ProductEditor', () => {
  // Bối cảnh: Sản phẩm `p1` có sẵn 2 biến thể `a`, `b`
  // → Đổi tên sản phẩm, sửa giá biến thể `b`, thêm biến thể mới `C` rồi submit form
  // → Mong đợi: Chỉ gửi đúng 1 request PATCH `/products/p1/with-variants`; biến thể `a` không sửa
  //   chỉ gửi `{ id: 'a' }` để tránh ghi đè ngoài ý muốn; màn hình báo "Đã lưu thay đổi.".
  it('saves fields, a changed variant and a new one in a single request', async () => {
    // Chuẩn bị server giả lập trả về dữ liệu sản phẩm `p1`.
    const sent = installServer((method, path) =>
      (path.startsWith('/products') ? { data: product } : undefined),
    );

    // Render form và chờ dữ liệu ban đầu tải xong.
    const page = await render(h(ProductEditor, { id: 'p1' }));
    await settle();

    // Sửa tên sản phẩm và giá của biến thể thứ 2 (index 1).
    await type(page, 'name', 'Hạt mới');
    const priceB = page.querySelector<HTMLInputElement>('#f-variants-1-price')!;
    await type(page, priceB.name, '60.000');

    // Thêm biến thể mới (index 2) và điền SKU + giá.
    await press(page, '+ Thêm biến thể');
    await type(page, page.querySelector<HTMLInputElement>('#f-variants-2-sku')!.name, 'C');
    await type(page, page.querySelector<HTMLInputElement>('#f-variants-2-price')!.name, '40000');

    // Gửi form lưu toàn bộ thay đổi.
    await submit(page);

    // Kiểm tra chỉ có 1 request duy nhất và payload đúng cấu trúc.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: 'PATCH',
      path: '/products/p1/with-variants',
      body: {
        name: 'Hạt mới',
        variants: [
          { id: 'a' },
          { id: 'b', price: 60_000 },
          { sku: 'C', price: 40_000, stockQuantity: 0 },
        ],
      },
    });
    // Biến thể 'a' không hề chạm tới nên chỉ gửi mỗi id, không gửi các trường khác để tránh ghi đè.
    expect((sent[0].body as { variants: object[] }).variants[0]).toEqual({ id: 'a' });
    expect(page.textContent).toContain('Đã lưu thay đổi.');
  });

  // Bối cảnh: Backend từ chối lưu với HTTP 422 và chỉ rõ lỗi tại `variants[1].price`
  // → Người dùng sửa tên sản phẩm rồi submit
  // → Mong đợi: Con trỏ tự động focus vào đúng ô giá biến thể 1 (`#f-variants-1-price`)
  //   và ô tên sản phẩm vẫn giữ nguyên giá trị "Hạt mới" vừa nhập (không bị reset).
  it('shows a refused variant on its own row and keeps what was typed', async () => {
    installServer((method, path) => {
      if (method === 'PATCH') {
        return {
          status: 422,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Dữ liệu không hợp lệ',
            details: [
              {
                type: 'field',
                path: 'variants[1].price',
                msg: 'Giá không hợp lệ',
                location: 'body',
              },
            ],
          },
        };
      }
      return path.startsWith('/products') ? { data: product } : undefined;
    });

    const page = await render(h(ProductEditor, { id: 'p1' }));
    await settle();

    await type(page, 'name', 'Hạt mới');
    await submit(page);

    expect(document.activeElement?.id).toBe('f-variants-1-price');
    expect(page.querySelector<HTMLInputElement>('[name="name"]')?.value).toBe('Hạt mới');
  });

  // Bối cảnh: Sản phẩm có 2 ảnh theo thứ tự `['i1', 'i2']`
  // → Nhấn nút "Đưa ảnh ra sau" ở ảnh đầu tiên
  // → Mong đợi: Gửi đúng 1 request PUT `/products/p1/images/order` với thứ tự mới `['i2', 'i1']`.
  it('saves the photo order in a single request', async () => {
    const sent = installServer((_method, path) =>
      (path.startsWith('/products') ? { data: product } : undefined),
    );

    const page = await render(h(ProductEditor, { id: 'p1' }));
    await settle();

    await press(page, 'Đưa ảnh ra sau');

    expect(sent).toEqual([
      {
        method: 'PUT',
        path: '/products/p1/images/order',
        body: { ids: ['i2', 'i1'] },
      },
    ]);
  });
});

// Nhóm test màn hình duyệt đánh giá (`ReviewsManager`).
describe('ReviewsManager', () => {
  // Bối cảnh: Danh sách hiển thị 1 đánh giá PENDING với `updatedAt` cụ thể
  // → Admin bấm nút "Duyệt"
  // → Mong đợi: Gửi POST `/reviews/admin/r1/approve` kèm đúng `updatedAt` đang hiển thị
  //   để backend kiểm tra xung đột phiên bản (optimistic concurrency).
  it('approves the version of the review that is on the screen', async () => {
    // Dữ liệu đánh giá giả lập có timestamp updatedAt cụ thể.
    const review = {
      id: 'r1',
      rating: 5,
      content: 'Tốt',
      images: [],
      status: 'PENDING',
      adminReply: null,
      adminReplyAt: null,
      approvedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T03:04:05.678Z',
      product: { id: 'p1', name: 'Hạt', slug: 'hat' },
      user: { id: 'u1', fullName: 'Mai', email: 'mai@example.com' },
    };

    const sent = installServer((_method, path) =>
      (path.startsWith('/reviews/admin?') ? { data: [review] } : { data: review }),
    );

    const page = await render(h(ReviewsManager));
    await settle();

    await press(page, 'Duyệt');

    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/reviews/admin/r1/approve',
        body: { updatedAt: review.updatedAt },
      },
    ]);
  });
});
