import { ADMIN_UPLOAD_MAX_BYTES, adminBackendPath } from '../../../../lib/bff/adminPaths';
import { proxy, type BackendMethod } from '../../../../lib/bff/session';
import { badRequest, rejectCrossOrigin, requestContext, sessionJar, toResponse } from '../../../../lib/server/bff';

// Relay for the admin pages (ADR-029): /api/admin/<path> → Express /api/v1/<path>, with the access
// token taken from the httpOnly session cookie. It never refreshes — like every BFF call it answers
// ACCESS_EXPIRED and lib/adminAuth.ts refreshes through /api/auth/refresh, the one place that
// rotates the refresh token. The backend still checks the admin role on every route.

type Context = { params: Promise<{ path: string[] }> };

const notFound = () =>
  toResponse({ status: 404, body: { data: null, meta: null, error: { code: 'NOT_FOUND', message: 'Không tìm thấy', details: null } } });

const fileTooLarge = () =>
  toResponse({ status: 413, body: { data: null, meta: null, error: { code: 'FILE_TOO_LARGE', message: 'Ảnh quá lớn, tối đa 4MB', details: null } } });

// The body as the backend should get it: FormData for uploads, parsed JSON otherwise, undefined
// when there is none. 'invalid' for JSON that does not parse; 'too-large' for an oversized file.
async function readBody(request: Request): Promise<unknown | 'invalid' | 'too-large'> {
  const type = request.headers.get('content-type') ?? '';
  if (type.startsWith('multipart/form-data')) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return 'invalid';
    }
    for (const value of form.values()) {
      if (value instanceof File && value.size > ADMIN_UPLOAD_MAX_BYTES) return 'too-large';
    }
    return form;
  }
  const text = await request.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return 'invalid';
  }
}

async function relay(request: Request, { params }: Context, method: BackendMethod): Promise<Response> {
  if (method !== 'GET') {
    const blocked = rejectCrossOrigin(request);
    if (blocked) return blocked;
  }
  const path = adminBackendPath((await params).path);
  if (!path) return notFound();

  const body = method === 'GET' ? undefined : await readBody(request);
  if (body === 'invalid') return badRequest();
  if (body === 'too-large') return fileTooLarge();

  const query = new URL(request.url).search;
  return toResponse(await proxy(await sessionJar(), { path: `${path}${query}`, method, body }, await requestContext()));
}

export const GET = (request: Request, ctx: Context) => relay(request, ctx, 'GET');
export const POST = (request: Request, ctx: Context) => relay(request, ctx, 'POST');
export const PUT = (request: Request, ctx: Context) => relay(request, ctx, 'PUT');
export const PATCH = (request: Request, ctx: Context) => relay(request, ctx, 'PATCH');
export const DELETE = (request: Request, ctx: Context) => relay(request, ctx, 'DELETE');
