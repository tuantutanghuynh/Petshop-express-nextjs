// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ công cụ hỗ trợ kiểm thử đồng thời (concurrency) và race condition một cách
 * chủ động, dễ quan sát kết quả mà không cần dựa vào các lệnh `sleep` mơ hồ.
 */

// Số lần lặp cho mỗi kịch bản stress test.
// Vì race condition mang tính xác suất, 1 lần pass chưa chứng minh được gì, nhưng
// 20 lần pass liên tiếp mới là bằng chứng đáng tin cậy. CI có thể nâng lên qua RACE_ITERATIONS=100.
export const ITER = Number(process.env.RACE_ITERATIONS ?? 20);

/**
 * Khởi chạy đồng loạt `n` tác vụ bất đồng bộ tại cùng một thời điểm và đợi tất cả xong.
 * Dùng `Promise.allSettled` để tách riêng danh sách thành công (`ok`) và lỗi (`errors`),
 * thay vì dùng `Promise.all` (vốn dừng ngay ở lỗi đầu tiên và che giấu các kết quả khác).
 */
export async function runConcurrently<T>(
  n: number,
  fn: (i: number) => Promise<T>,
) {
  const settled = await Promise.allSettled(
    Array.from({ length: n }, (_, i) => fn(i)),
  );

  return {
    ok: settled
      .filter(
        (s): s is PromiseFulfilledResult<Awaited<T>> => s.status === 'fulfilled',
      )
      .map((s) => s.value),
    errors: settled
      .filter((s): s is PromiseRejectedResult => s.status === 'rejected')
      .map((s) => s.reason as unknown),
  };
}

/**
 * Kiểm tra xem Promise `p` có vẫn đang ở trạng thái chờ (pending) sau `ms` mili-giây hay không.
 * Nếu hết thời gian mà `p` chưa xong, nghĩa là câu lệnh SQL bên trong đang bị chặn bởi
 * row lock do transaction khác nắm giữ — dùng để chứng minh cơ chế khoá thực sự hoạt động.
 */
export async function isBlocked(
  p: Promise<unknown>,
  ms = 300,
): Promise<boolean> {
  const timeout = Symbol('timeout');

  // Cho `p` đua với bộ đếm thời gian; bất kể `p` resolve hay reject đều coi là đã chạy xong ('done')
  const winner = await Promise.race([
    p.then(
      () => 'done',
      () => 'done',
    ),
    new Promise((resolve) => setTimeout(() => resolve(timeout), ms)),
  ]);

  return winner === timeout;
}

/**
 * Gom nhóm danh sách HTTP response theo mã trạng thái, ví dụ `{ 201: 3, 409: 7 }`.
 * Giúp các assertion trên tập kết quả hỗn hợp của đợt bắn request đồng thời dễ đọc hơn
 * và hiển thị diff rất rõ ràng khi test thất bại.
 */
export function statusHistogram(
  responses: { status: number }[],
): Record<number, number> {
  const out: Record<number, number> = {};
  for (const r of responses)
    out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

/**
 * Tính phân vị `p50` (trung vị) và `p95` từ danh sách thời gian xử lý (đơn vị ms).
 * Dùng để phát hiện tình trạng tranh chấp khoá (lock contention) tăng mạnh theo số lượng N.
 */
export function percentiles(ms: number[]): { p50: number; p95: number } {
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

  return { p50: at(0.5), p95: at(0.95) };
}
