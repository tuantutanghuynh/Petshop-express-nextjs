// [Giai đoạn 3 — Backend Test: Cây Danh mục & Upload Ảnh] Xem: docs/REBUILD_INDEX.md
// Integration test cho tính năng upload ảnh lên Cloudinary (POST /api/v1/uploads/image).
// File này kiểm tra toàn bộ luồng từ middleware xác thực, phân quyền admin,
// validate file qua Multer (thiếu file, sai định dạng MIME, vượt quá 15MB),
// cho đến xử lý thành công/thất bại khi truyền stream sang Cloudinary.
// Cloudinary được mock để test chạy nhanh, ổn định và không phụ thuộc mạng thật.

import { describe, expect, it, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { PassThrough } from 'stream';
import {
  v2 as cloudinary,
  type UploadApiErrorResponse,
  type UploadApiResponse,
  type UploadResponseCallback,
} from 'cloudinary';
import app from '../app';
import { adminToken, customerToken } from './helpers/tokens';

/**
 * Hàm tạo bản giả lập (mock) cho `cloudinary.uploader.upload_stream`.
 * Stream giả nhận dữ liệu file từ Multer giống stream thật, sau khi nhận xong
 * sẽ gọi callback trả về kết quả thành công (`result`) hoặc lỗi (`error`) như Cloudinary.
 */
function fakeUploadStream(answer: {
  error?: UploadApiErrorResponse;
  result?: Partial<UploadApiResponse>;
}) {
  return (_options?: unknown, callback?: UploadResponseCallback) => {
    const stream = new PassThrough();

    // Khi Multer ghi xong toàn bộ dữ liệu vào stream, kích hoạt callback trả kết quả giả lập
    stream.on('finish', () =>
      callback?.(answer.error, answer.result as UploadApiResponse | undefined),
    );

    // Xả (drain) dữ liệu mà Multer ghi vào để PassThrough không bị tắc và phát sự kiện 'finish'
    stream.resume();

    return stream;
  };
}

// Nhóm kịch bản kiểm thử endpoint upload ảnh POST /api/v1/uploads/image
describe('POST /api/v1/uploads/image', () => {
  // Khôi phục toàn bộ mock trước mỗi test case để tránh rò rỉ hành vi giữa các bài test
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // Dữ liệu nhị phân giả lập một file ảnh JPEG tối thiểu hợp lệ (có header SOI/JFIF và EOI)
  const validJpgBuffer = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
    0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xd9,
  ]);

  // Kịch bản thành công:
  // Đầu vào: admin hợp lệ + file ảnh JPEG hợp lệ, Cloudinary mock trả về secure_url.
  // Hành động: gọi POST /api/v1/uploads/image kèm field 'image'.
  // Kỳ vọng: trả về HTTP 201 và body đúng chuẩn envelope chứa URL ảnh đã upload.
  it('uploads a valid image and returns the Cloudinary secure URL', async () => {
    // Chuẩn bị dữ liệu và mock stream Cloudinary trả về URL thành công
    const fakeSecureUrl = 'https://res.cloudinary.com/test-cloud/image/upload/v12345/sample.jpg';

    vi.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(
      fakeUploadStream({ result: { secure_url: fakeSecureUrl } }),
    );

    // Gọi API upload ảnh với quyền admin
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .set('Authorization', `Bearer ${adminToken()}`)
      .attach('image', validJpgBuffer, { filename: 'avatar.jpg', contentType: 'image/jpeg' });

    // Kiểm tra mã trạng thái và cấu trúc phản hồi chuẩn của API
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      data: { url: fakeSecureUrl },
      meta: null,
      error: null,
    });
  });

  // Kịch bản sai phân quyền:
  // Đầu vào: người dùng đã đăng nhập nhưng là khách hàng thường (customer), không phải admin.
  // Hành động: gọi POST /api/v1/uploads/image kèm ảnh hợp lệ.
  // Kỳ vọng: bị chặn với HTTP 403 và mã lỗi FORBIDDEN.
  it('rejects an upload from a non-admin user with 403', async () => {
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .set('Authorization', `Bearer ${customerToken()}`)
      .attach('image', validJpgBuffer, { filename: 'avatar.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  // Kịch bản chưa đăng nhập:
  // Đầu vào: request không có header Authorization.
  // Hành động: gọi POST /api/v1/uploads/image kèm ảnh hợp lệ.
  // Kỳ vọng: bị từ chối với HTTP 401 và mã lỗi UNAUTHENTICATED.
  it('rejects an upload without authentication with 401', async () => {
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .attach('image', validJpgBuffer, { filename: 'avatar.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  // Kịch bản thiếu file đính kèm:
  // Đầu vào: admin hợp lệ nhưng không gửi file nào trong form-data.
  // Hành động: gọi POST /api/v1/uploads/image không có trường 'image'.
  // Kỳ vọng: trả về HTTP 422 và mã lỗi FILE_REQUIRED.
  it('rejects a request with missing file with 422', async () => {
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .set('Authorization', `Bearer ${adminToken()}`);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('FILE_REQUIRED');
  });

  // Kịch bản sai định dạng file (MIME type không được hỗ trợ):
  // Đầu vào: admin gửi file text/plain thay vì định dạng ảnh cho phép.
  // Hành động: gọi POST /api/v1/uploads/image kèm file script.txt.
  // Kỳ vọng: bị từ chối với HTTP 422 và mã lỗi INVALID_FILE_TYPE.
  it('rejects an unsupported MIME type (e.g. text/plain) with 422', async () => {
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .set('Authorization', `Bearer ${adminToken()}`)
      .attach('image', Buffer.from('console.log("hello")'), {
        filename: 'script.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
  });

  // Kịch bản file vượt quá dung lượng cho phép (giới hạn 15MB):
  // Đầu vào: admin gửi buffer dung lượng 15MB + 1KB với MIME type image/jpeg.
  // Hành động: gọi POST /api/v1/uploads/image với file quá nặng.
  // Kỳ vọng: trả về HTTP 413 và mã lỗi FILE_TOO_LARGE theo đúng format lỗi client, không phải 500.
  it('rejects a file exceeding the 15MB limit', async () => {
    // Tạo buffer giả lập file nặng hơn giới hạn 15MB đúng 1KB
    const oversizedBuffer = Buffer.alloc(15 * 1024 * 1024 + 1024);

    // Gọi API upload với file vượt dung lượng
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .set('Authorization', `Bearer ${adminToken()}`)
      .attach('image', oversizedBuffer, {
        filename: 'heavy.jpg',
        contentType: 'image/jpeg',
      });

    // File quá lớn là lỗi từ phía client: phải trả về 413 theo envelope chuẩn thay vì lỗi 500 chung chung
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  // Kịch bản lỗi dịch vụ bên thứ ba (Cloudinary gặp sự cố):
  // Đầu vào: admin gửi ảnh hợp lệ, nhưng stream Cloudinary được mock trả về lỗi 503.
  // Hành động: gọi POST /api/v1/uploads/image.
  // Kỳ vọng: server xử lý lỗi an toàn và trả về HTTP 500 cùng mã lỗi INTERNAL_ERROR.
  it('returns 500 when Cloudinary stream fails', async () => {
    // Mock Cloudinary stream báo lỗi dịch vụ không khả dụng (503)
    vi.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(
      fakeUploadStream({
        error: {
          name: 'Error',
          message: 'Cloudinary service unavailable',
          http_code: 503,
        },
      }),
    );

    // Gọi API upload ảnh
    const res = await request(app)
      .post('/api/v1/uploads/image')
      .set('Authorization', `Bearer ${adminToken()}`)
      .attach('image', validJpgBuffer, { filename: 'avatar.jpg', contentType: 'image/jpeg' });

    // Kiểm tra server ánh xạ lỗi từ Cloudinary thành lỗi nội bộ 500 chuẩn
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });
});
