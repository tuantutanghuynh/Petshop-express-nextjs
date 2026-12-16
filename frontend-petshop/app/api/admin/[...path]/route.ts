// [Giai đoạn 8 — Frontend: Lớp BFF, Cookie httpOnly & Proxy Bảo vệ Route | Bước 11/11] Xem: docs/REBUILD_INDEX.md
// Route BFF chuyển tiếp các request quản trị (ADR-029): /api/admin/<path> → Express /api/v1/<path>.
// Access token được lấy từ httpOnly session cookie; route này KHÔNG tự refresh token mà trả về
// ACCESS_EXPIRED để lib/adminAuth.ts gọi /api/auth/refresh (nơi duy nhất xoay vòng refresh token).
// Backend Express vẫn kiểm tra quyền admin trên từng endpoint.
import { ADMIN_UPLOAD_MAX_BYTES, adminBackendPath } from '../../../../lib/bff/adminPaths';
import { proxy, type BackendMethod } from '../../../../lib/bff/session';
import {
  badRequest,
  rejectCrossOrigin,
  requestContext,
  sessionJar,
  toResponse,
} from '../../../../lib/server/bff';

type Context = {
  params: Promise<{ path: string[] }>;
};

// Trả về lỗi 404 khi đường dẫn không nằm trong danh sách route admin được phép.
const notFound = () =>
  toResponse({
    status: 404,
    body: {
      data: null,
      meta: null,
      error: {
        code: 'NOT_FOUND',
        message: 'Không tìm thấy',
        details: null,
      },
    },
  });

// Trả về lỗi 413 khi file ảnh tải lên vượt quá giới hạn dung lượng cho phép.
const fileTooLarge = () =>
  toResponse({
    status: 413,
    body: {
      data: null,
      meta: null,
      error: {
        code: 'FILE_TOO_LARGE',
        message: 'Ảnh quá lớn, tối đa 4MB',
        details: null,
      },
    },
  });

// Đọc body request theo định dạng backend cần: FormData cho upload, JSON đã parse cho request
// thường, hoặc undefined nếu body rỗng. Trả 'invalid' khi lỗi parse và 'too-large' khi quá dung lượng.
async function readBody(request: Request): Promise<unknown | 'invalid' | 'too-large'> {
  const type = request.headers.get('content-type') ?? '';

  // Xử lý request upload multipart/form-data và kiểm tra kích thước từng file.
  if (type.startsWith('multipart/form-data')) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return 'invalid';
    }

    for (const value of form.values()) {
      if (value instanceof File && value.size > ADMIN_UPLOAD_MAX_BYTES) {
        return 'too-large';
      }
    }

    return form;
  }

  // Đọc body dạng văn bản và parse JSON nếu không rỗng.
  const text = await request.text();
  if (text === '') {
    return undefined;
  }

  try {
    return JSON.parse(text);
  } catch {
    return 'invalid';
  }
}

// Hàm chuyển tiếp chung cho mọi HTTP method của khu vực quản trị.
async function relay(
  request: Request,
  { params }: Context,
  method: BackendMethod,
): Promise<Response> {
  // Chặn request khác origin với các thao tác thay đổi dữ liệu để phòng CSRF.
  if (method !== 'GET') {
    const blocked = rejectCrossOrigin(request);
    if (blocked) {
      return blocked;
    }
  }

  // Ánh xạ và kiểm tra path có thuộc whitelist của admin hay không.
  const path = adminBackendPath((await params).path);
  if (!path) {
    return notFound();
  }

  // Đọc và kiểm tra hợp lệ body (bỏ qua đối với GET).
  const body = method === 'GET' ? undefined : await readBody(request);
  if (body === 'invalid') {
    return badRequest();
  }
  if (body === 'too-large') {
    return fileTooLarge();
  }

  // Giữ nguyên query string và chuyển tiếp sang backend kèm cookie phiên hiện tại.
  const query = new URL(request.url).search;
  return toResponse(
    await proxy(
      await sessionJar(),
      { path: `${path}${query}`, method, body },
      await requestContext(),
    ),
  );
}

// Các HTTP handler được phép trên proxy quản trị.
export const GET = (request: Request, ctx: Context) => relay(request, ctx, 'GET');
export const POST = (request: Request, ctx: Context) => relay(request, ctx, 'POST');
export const PUT = (request: Request, ctx: Context) => relay(request, ctx, 'PUT');
export const PATCH = (request: Request, ctx: Context) => relay(request, ctx, 'PATCH');
export const DELETE = (request: Request, ctx: Context) => relay(request, ctx, 'DELETE');
