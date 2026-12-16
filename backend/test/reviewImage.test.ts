// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { PassThrough } from 'stream';
import request from 'supertest';
import {
  v2 as cloudinary,
  type UploadApiResponse,
  type UploadResponseCallback,
} from 'cloudinary';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../app';
import { signAccessToken } from '../services/jwt.service';

/**
 * Kiểm thử tính năng tải ảnh đính kèm đánh giá sản phẩm `POST /api/v1/reviews/images` (ADR-027)
 * và quy tắc kiểm duyệt URL ảnh khi gửi đánh giá `POST /api/v1/reviews`:
 * - Chỉ khách hàng đã đăng nhập mới được tải ảnh lên.
 * - Kiểm tra đúng chữ ký byte thật của ảnh (chặn file giả mạo MIME type như HTML/SVG).
 * - Giới hạn dung lượng tối đa 5 MB và giới hạn 10 ảnh / giờ / tài khoản.
 * - Lưu đúng thư mục `/reviews` trên Cloudinary (Cloudinary được stub bằng stream giả, không upload thật).
 * - Chặn các URL ảnh đánh giá không hợp lệ (chứa transformation, sai thư mục, hoặc leo thư mục `..`).
 */

// Mảng byte JPEG tối thiểu hợp lệ (có header SOI/APP0 JFIF và kết thúc EOI) dùng để giả lập ảnh thật.
const JPG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01,
  0x01, 0x00, 0x48, 0xff, 0xd9,
]);
const URL_OK =
  'https://res.cloudinary.com/test-cloud/image/upload/v1/miniecom-petshop/reviews/a.jpg';
let folders: unknown[] = [];

// Giả lập `cloudinary.uploader.upload_stream` bằng PassThrough stream để ghi nhận tham số `folder`
// và trả về `URL_OK` ngay khi stream kết thúc mà không gọi mạng thật tới Cloudinary.
function stubCloudinary() {
  folders = [];
  return vi
    .spyOn(cloudinary.uploader, 'upload_stream')
    .mockImplementation(((
      options?: { folder?: string },
      callback?: UploadResponseCallback,
    ) => {
      folders.push(options?.folder);
      const stream = new PassThrough();
      stream.on('finish', () =>
        callback?.(undefined, { secure_url: URL_OK } as UploadApiResponse),
      );
      stream.resume();
      return stream;
    }) as unknown as typeof cloudinary.uploader.upload_stream);
}

let n = 0;

// Sinh access token cho một khách hàng mới ở mỗi test vì giới hạn 10 lượt/giờ tính theo từng tài khoản.
const customer = () =>
  signAccessToken({ sub: `review-customer-${(n += 1)}`, role: 'customer' });

// Helper gửi request multipart tải file ảnh lên `/api/v1/reviews/images` (có hoặc không có Bearer token).
const upload = (
  token: string | null,
  buf: Buffer,
  type = 'image/jpeg',
  name = 'a.jpg',
) => {
  const req = request(app).post('/api/v1/reviews/images');
  return (token ? req.set('Authorization', `Bearer ${token}`) : req).attach(
    'image',
    buf,
    { filename: name, contentType: type },
  );
};

// Khôi phục toàn bộ spy/mock trước mỗi test case để tránh rò rỉ trạng thái.
beforeEach(() => {
  vi.restoreAllMocks();
});

// Nhóm kịch bản kiểm tra endpoint tải ảnh đánh giá `POST /api/v1/reviews/images`.
describe('POST /api/v1/reviews/images', () => {
  // Bối cảnh: Khách hàng đã đăng nhập tải lên một file JPEG thật hợp lệ.
  // Hành động: Gửi request upload kèm buffer `JPG`.
  // Kết quả mong đợi: Trả về 201 với URL ảnh từ Cloudinary, gọi Cloudinary đúng 1 lần và lưu vào thư mục `/reviews`.
  it('uploads a real image to the reviews folder', async () => {
    const spy = stubCloudinary();
    const res = await upload(customer(), JPG);

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ url: URL_OK });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(folders[0])).toMatch(/\/reviews$/);
  });

  // Bối cảnh: Người dùng chưa đăng nhập (không gửi token xác thực).
  // Hành động: Gửi file JPEG hợp lệ tới endpoint upload.
  // Kết quả mong đợi: Bị từ chối ngay với mã lỗi 401 Unauthorized.
  it('needs a signed-in customer', async () => {
    stubCloudinary();
    expect((await upload(null, JPG)).status).toBe(401);
  });

  // Bối cảnh: File có nội dung HTML/script độc hại nhưng cố tình khai báo giả là `image/jpeg` và đuôi `.jpg`.
  // Hành động: Khách hàng đã đăng nhập tải file giả mạo này lên.
  // Kết quả mong đợi: Trả về 422 (`INVALID_FILE_TYPE`) và KHÔNG gọi Cloudinary (không tải file rác lên cloud).
  it('refuses a file that only claims to be an image, without uploading it', async () => {
    const spy = stubCloudinary();
    const res = await upload(
      customer(),
      Buffer.from('<html><script>alert(1)</script></html>'),
      'image/jpeg',
      'x.jpg',
    );

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
    expect(spy).not.toHaveBeenCalled();
  });

  // Bối cảnh: File khai báo kiểu `image/svg+xml` (SVG có thể chứa script XSS nên không nằm trong danh sách cho phép).
  // Hành động: Tải file SVG lên endpoint upload.
  // Kết quả mong đợi: Bị từ chối với mã lỗi 422.
  it('refuses another declared type (SVG)', async () => {
    stubCloudinary();
    expect(
      (
        await upload(
          customer(),
          Buffer.from('<svg/>'),
          'image/svg+xml',
          'x.svg',
        )
      ).status,
    ).toBe(422);
  });

  // Bối cảnh: File ảnh hợp lệ nhưng kích thước vượt quá giới hạn 5 MB.
  // Hành động: Ghép header JPEG với 5 MB dữ liệu rỗng (tổng > 5 MB) rồi gửi lên.
  // Kết quả mong đợi: Trả về 413 Payload Too Large kèm thông báo lỗi nhắc rõ giới hạn `5MB`.
  it('refuses a file over 5 MB with its own message', async () => {
    stubCloudinary();
    const big = Buffer.concat([JPG, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await upload(customer(), big);

    expect(res.status).toBe(413);
    expect(res.body.error.message).toContain('5MB');
  });

  // Bối cảnh: Một tài khoản khách hàng tải ảnh liên tục vượt mức cho phép (10 ảnh/giờ).
  // Hành động: Tải 10 ảnh thành công bằng cùng 1 token, tải tiếp ảnh thứ 11, sau đó dùng tài khoản khác tải 1 ảnh.
  // Kết quả mong đợi: 10 ảnh đầu trả 201, ảnh thứ 11 bị chặn 429, còn tài khoản khác vẫn tải 201 bình thường.
  it('allows 10 uploads an hour per account, then 429', async () => {
    stubCloudinary();
    const token = customer();

    for (let i = 0; i < 10; i++)
      expect((await upload(token, JPG)).status).toBe(201);

    const res = await upload(token, JPG);
    expect(res.status).toBe(429);

    // Tài khoản khác có hạn mức riêng nên không bị ảnh hưởng.
    expect((await upload(customer(), JPG)).status).toBe(201);
  });
});

// Nhóm kịch bản kiểm tra validation danh sách URL ảnh truyền vào khi tạo đánh giá `POST /api/v1/reviews`.
describe('photos named in a review', () => {
  // Helper gửi payload tạo đánh giá kèm một URL ảnh; URL sai quy chuẩn bị chặn ở tầng validate trước khi gọi DB.
  const send = (image: string) =>
    request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${customer()}`)
      .send({
        productId: 'p',
        rating: 5,
        content: 'Mèo nhà mình rất thích món này',
        images: [image],
      });
  const BASE = 'https://res.cloudinary.com/test-cloud/image/upload';

  // Bối cảnh: Người dùng gửi URL ảnh chứa tham số transform ảnh (`w_9000,h_9000`), trỏ sang thư mục khác của shop,
  // hoặc chứa đường dẫn leo thư mục (`..`) hòng thoát khỏi thư mục `reviews`.
  // Hành động: Gửi request tạo đánh giá với từng URL bất thường.
  // Kết quả mong đợi: Bị từ chối với mã 422 và báo lỗi đúng vị trí trường `images[0]`.
  it.each([
    [
      'a transformation',
      `${BASE}/w_9000,h_9000/v1/miniecom-petshop/reviews/a.jpg`,
    ],
    ['another folder of the shop', `${BASE}/v1/miniecom-petshop/a.jpg`],
    ['a path that climbs out', `${BASE}/v1/miniecom-petshop/reviews/../a.jpg`],
  ])('refuses %s', async (_name, url) => {
    const res = await send(url);

    expect(res.status).toBe(422);
    expect(res.body.error.details[0].path).toBe('images[0]');
  });
});
