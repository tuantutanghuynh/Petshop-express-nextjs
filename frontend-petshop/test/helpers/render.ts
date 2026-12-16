// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 11/11] Xem: docs/REBUILD_INDEX.md
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Bộ hàm trợ giúp (helper) tối giản để render và thao tác với React component trên jsdom
 * bằng chính `react-dom/client` — đủ dùng cho các luồng test cần component thật mà không
 * phải cài thêm thư viện ngoài như Testing Library.
 */

// Báo cho React biết môi trường hiện tại hỗ trợ `act(...)` để tránh cảnh báo khi chạy test
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Lưu danh sách các root và container đã mount để dọn sạch trong `cleanup()` sau mỗi test
const mounted: { root: Root; container: HTMLElement }[] = [];

// Tạo một thẻ <div> trong document.body, mount ReactNode vào đó và trả về container
export async function render(node: ReactNode): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ root, container });

  // Bọc trong act để đảm bảo React hoàn tất commit DOM và chạy các effect ban đầu
  await act(async () => root.render(node));
  return container;
}

// Gỡ (unmount) toàn bộ component đã render trong test và xóa thẻ container khỏi DOM
export async function cleanup(): Promise<void> {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
}

// Chờ một nhịp ngắn (5ms) bên trong act để các fetch mock đang chạy kịp resolve
// và React kịp cập nhật lại giao diện theo kết quả trả về
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
}

// Mô phỏng hành động người dùng gõ chữ vào ô <input> hoặc <textarea> theo thuộc tính `name`
export async function type(
  container: HTMLElement,
  name: string,
  value: string,
): Promise<void> {
  const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[name="${name}"]`,
  );
  if (!input) {
    throw new Error(`no field named ${name}`);
  }

  await act(async () => {
    // Phải gọi setter gốc trên prototype vì React ghi đè thuộc tính `value` của phần tử
    // để tự theo dõi thay đổi; gán trực tiếp input.value có thể khiến React bỏ qua sự kiện input
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// Mô phỏng hành động gửi form (submit) trên thẻ <form> đầu tiên trong container rồi chờ UI ổn định
export async function submit(container: HTMLElement): Promise<void> {
  const form = container.querySelector('form');
  if (!form) {
    throw new Error('no form on the page');
  }

  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
}
