// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 5/11] Xem: docs/REBUILD_INDEX.md
// Client gọi API backend dùng chung trên server và trình duyệt, hỗ trợ timeout,
// gắn header bí mật nội bộ cho SSR và chuẩn hoá lỗi trả về từ backend.

import type { ApiEnvelope } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL;

// Lỗi ném ra cho mọi phản hồi non-2xx, mang theo HTTP status và mã lỗi từ backend
export class ApiRequestError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Thời gian chờ tối đa khi gọi backend. Dịch vụ free trên Render ngủ đông cần 30–60 giây để khởi động lại,
// nên đặt ngắn hơn sẽ làm lỗi lượt truy cập đầu tiên; đồng thời vẫn có trần để tránh treo trang vô hạn.
export const BACKEND_TIMEOUT_MS = 75_000;

// Chạy hẹn giờ song song với request thay vì truyền AbortSignal vào fetch:
// React chỉ gộp (deduplicate) một lần fetch giữa generateMetadata và trang khi không truyền signal.
async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ApiRequestError('Máy chủ không trả lời', 504, 'BACKEND_TIMEOUT')),
      BACKEND_TIMEOUT_MS,
    );
  });

  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

// Trên server Next.js, gắn secret nội bộ để backend nhận diện và bỏ qua rate limiter:
// mọi trang SSR đều đi từ một IP duy nhất của server, nếu giới hạn theo IP đó sẽ chặn toàn bộ
// cửa hàng sau vài chục lượt xem (backend/middlewares/rateLimitKeys.ts).
// INTERNAL_API_SECRET không có tiền tố NEXT_PUBLIC_ nên không bị bundle xuống trình duyệt;
// kiểm tra thêm `typeof window` để bảo đảm header này không bao giờ được gắn khi chạy ở client.
function withServerSecret(options: RequestInit): RequestInit {
  const secret = process.env.INTERNAL_API_SECRET;
  if (typeof window !== 'undefined' || !secret) {
    return options;
  }

  const headers = new Headers(options.headers);
  headers.set('X-Internal-Secret', secret);
  return { ...options, headers };
}

// Gọi API backend bằng fetch gốc (không dùng axios) để tận dụng cơ chế cache/revalidate
// tích hợp sẵn của Next.js (`next: { revalidate, tags }`) — axios không tham gia được
// cơ chế này vì nó không chạy qua hàm fetch mà Next.js đã "độ" lại.
export function apiFetch<T, M = null>(
  path: string,
  options: RequestInit = {},
): Promise<ApiEnvelope<T, M>> {
  return withTimeout(request<T, M>(path, options));
}

// Thực thi HTTP request và chuyển phản hồi lỗi thành ApiRequestError
async function request<T, M>(path: string, options: RequestInit): Promise<ApiEnvelope<T, M>> {
  const res = await fetch(`${API_URL}${path}`, withServerSecret(options));
  const json = await res.json();

  if (!res.ok) {
    throw new ApiRequestError(
      json.error?.message || 'Yêu cầu thất bại',
      res.status,
      json.error?.code,
    );
  }

  return json; // { data, meta, error: null }
}
