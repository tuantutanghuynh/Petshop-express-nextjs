// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 6/11] Xem: docs/REBUILD_INDEX.md
// Logic lõi cho endpoint POST /api/revalidate (unit test tại test/revalidate.test.ts).
// Trang admin gọi ngay sau khi lưu để storefront cập nhật lập tức thay vì chờ hết 5 phút cache.
// Quyền admin luôn được xác thực từ backend qua bearer token (không tin role từ request), và
// chỉ chấp nhận các cache tag nằm trong danh sách cho phép trước khi gọi sang backend.

import type { RequestContext } from './session';

// Danh sách cache tag hợp lệ được phép làm mới từ trang quản trị.
export const REVALIDATE_TAGS = [
  'blog',
  'gallery',
  'products',
  'categories',
  'settings',
  'reviews',
] as const;

type Tag = (typeof REVALIDATE_TAGS)[number];

// Kết quả phân quyền revalidate: hợp lệ kèm danh sách tag, hoặc bị từ chối kèm mã lỗi HTTP.
export type RevalidateDecision =
  | { ok: true; tags: Tag[] }
  | { ok: false; status: number; code: string };

// Kiểm tra một giá trị bất kỳ có phải là cache tag hợp lệ hay không.
const isTag = (t: unknown): t is Tag =>
  typeof t === 'string' && (REVALIDATE_TAGS as readonly string[]).includes(t);

// Đọc và loại bỏ trùng lặp mảng `tags` từ body request; trả về null nếu dữ liệu không hợp lệ.
function parseTags(body: unknown): Tag[] | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const tags = (body as { tags?: unknown }).tags;
  if (!Array.isArray(tags) || tags.length === 0 || !tags.every(isTag)) {
    return null;
  }
  return [...new Set(tags)];
}

// Xác thực danh sách tag và gọi /auth/me ở backend để bảo đảm người gọi có quyền admin.
export async function authorizeRevalidate(
  authorization: string | null,
  body: unknown,
  ctx: RequestContext,
): Promise<RevalidateDecision> {
  // Chặn sớm các tag không hợp lệ hoặc thiếu Bearer token trước khi chạm tới backend.
  const tags = parseTags(body);
  if (!tags) {
    return { ok: false, status: 400, code: 'BAD_REQUEST' };
  }
  if (!authorization?.startsWith('Bearer ')) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED' };
  }

  // Gắn secret nội bộ và IP khách để backend nhận diện request được relay từ Next.js.
  const headers = new Headers({
    Accept: 'application/json',
    Authorization: authorization,
  });
  const secret = process.env.INTERNAL_API_SECRET;
  if (secret) {
    headers.set('X-Internal-Secret', secret);
  }
  if (ctx.clientIp) {
    headers.set('X-Client-IP', ctx.clientIp);
  }

  // Hỏi backend thông tin tài khoản hiện tại để xác minh vai trò thực tế.
  let res: Response;
  try {
    res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/me`, {
      headers,
      cache: 'no-store',
    });
  } catch (err) {
    console.error('revalidate: backend unreachable', err);
    return { ok: false, status: 502, code: 'BACKEND_UNAVAILABLE' };
  }

  const role = res.ok
    ? ((await res.json().catch(() => null)) as { data?: { role?: unknown } } | null)?.data?.role
    : undefined;
  if (role !== 'admin') {
    return { ok: false, status: 403, code: 'FORBIDDEN' };
  }

  return { ok: true, tags };
}
