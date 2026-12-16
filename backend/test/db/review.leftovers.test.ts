// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import prisma from '../../services/prisma';
import { countRows, withTrigger } from './helpers/db';
import { createAdmin, createBrand, createProduct, createUser } from './helpers/factories';
import { call } from './helpers/http';

// =============================================================================================
// Kiểm thử các phát hiện audit nhỏ còn lại ngoài các đợt wave 1–5 (2026-12-13):
// S-15, S-16, S-18, T-9.2, T-9.5.
// Gồm: kiểm tra độ an toàn URL ảnh, chiều tăng/giảm tồn kho thủ công, không xoá file cũ khi
// lỗi DB, rollback khi đăng ký lỗi, giới hạn tốc độ theo tài khoản và header CSP cho /uploads.
// =============================================================================================

// Danh sách các URL ảnh không hợp lệ hoặc tiềm ẩn rủi ro bảo mật (XSS, HTTP không mã hóa, đường dẫn lạ, sai kiểu).
const BAD_URLS = [
  'javascript:alert(1)',
  'data:text/html,x',
  'http://tracker.example/a.jpg',
  '//evil.example/a.jpg',
  'a.jpg',
  ['https://ok.example/a.jpg'],
];

// Nhóm kiểm thử quy tắc xác thực địa chỉ ảnh trên tất cả các endpoint có nhận URL ảnh.
describe('image addresses', () => {
  // Bối cảnh: có sẵn danh mục, sản phẩm và quyền admin.
  // Hành động: gửi lần lượt BAD_URLS và các URL hợp lệ (https://..., /uploads/...) vào 5 endpoint ảnh,
  // đồng thời thử truyền null cho các trường ảnh tùy chọn (coverImageUrl, variant.imageUrl).
  // Kết quả: mọi URL không an toàn đều bị từ chối (422); URL https hoặc /uploads và giá trị null tùy chọn trả 201.
  it('must be https, or a file this server already holds', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id);
    const { token } = await createAdmin();

    // 5 hàm helper đại diện cho 5 nơi nhận URL ảnh trong hệ thống
    const gallery = (imageUrl: unknown) =>
      call('post', '/api/v1/gallery', { token }).send({ imageUrl, altText: 'Mèo' });
    const cover = (coverImageUrl: unknown) =>
      call('post', '/api/v1/blog', { token }).send({
        title: 'A',
        slug: `a-${Math.random().toString(36).slice(2)}`,
        content: 'x',
        coverImageUrl,
      });
    const photo = (url: unknown) =>
      call('post', `/api/v1/products/${product.id}/images`, { token }).send({ url });
    const create = (url: unknown) =>
      call('post', '/api/v1/products', { token }).send({
        categoryId: child.id,
        name: 'P',
        slug: `p-${Math.random().toString(36).slice(2)}`,
        variants: [{ sku: Math.random().toString(36), price: 1 }],
        images: [{ url }],
      });
    const variantPhoto = (imageUrl: unknown) =>
      call('post', '/api/v1/products', { token }).send({
        categoryId: child.id,
        name: 'P',
        slug: `p-${Math.random().toString(36).slice(2)}`,
        variants: [{ sku: Math.random().toString(36), price: 1, imageUrl }],
      });

    // Kiểm tra đồng loạt tất cả 5 endpoint với danh sách URL xấu và URL hợp lệ
    for (const send of [gallery, cover, photo, create, variantPhoto]) {
      for (const url of BAD_URLS)
        expect((await send(url)).status, JSON.stringify(url)).toBe(422);
      for (const url of ['https://res.cloudinary.com/demo/meo.jpg', '/uploads/meo.jpg'])
        expect((await send(url)).status, url).toBe(201);
    }

    // Ảnh bìa bài viết và ảnh biến thể là trường tùy chọn nên chấp nhận giá trị null
    expect((await cover(null)).status).toBe(201);
    expect((await variantPhoto(null)).status).toBe(201);
  });
});

// Nhóm kiểm thử quy tắc điều chỉnh tồn kho thủ công (ADJUST): dấu của delta phải phù hợp với lý do.
describe('a manual stock change', () => {
  // Bối cảnh: một biến thể sản phẩm có tồn kho ban đầu bằng 10.
  // Hành động: gửi các phiếu ADJUST với các cặp (reason, delta) đúng chiều và ngược chiều.
  // Kết quả: PURCHASE/RETURN mang số âm hoặc DAMAGED mang số dương bị từ chối 422; đúng chiều hoặc OTHER (cả âm/dương) trả 201.
  it('goes in the direction its reason says', async () => {
    const { child } = await createBrand();
    const product = await createProduct(child.id, { variants: [{ stock: 10 }] });
    const { token } = await createAdmin();

    const adjust = async (reason: string, delta: number) =>
      (
        await call(
          'post',
          `/api/v1/products/variants/${product.variants[0].id}/stock-movements`,
          { token },
        ).send({ type: 'ADJUST', reason, delta, note: 'x' })
      ).status;

    // Các trường hợp ngược chiều với ý nghĩa lý do -> phải trả 422
    expect(await adjust('PURCHASE', -2)).toBe(422);
    expect(await adjust('RETURN', -2)).toBe(422);
    expect(await adjust('DAMAGED', 2)).toBe(422);

    // Các trường hợp đúng chiều (và lý do OTHER cho phép cả tăng lẫn giảm) -> thành công 201
    expect(await adjust('PURCHASE', 2)).toBe(201);
    expect(await adjust('DAMAGED', -2)).toBe(201);
    expect(await adjust('OTHER', -1)).toBe(201);
    expect(await adjust('OTHER', 1)).toBe(201);
  });
});

// Nhóm kiểm thử tính toàn vẹn giữa file ảnh trên đĩa và bản ghi gallery khi cập nhật ảnh mới.
describe('replacing a gallery photo', () => {
  // Bối cảnh: có một bản ghi gallery trỏ tới file ảnh thật nằm trong thư mục `public/uploads`.
  // Hành động: gắn trigger DB gây lỗi khi UPDATE GalleryItem rồi gọi API thay ảnh -> sau đó gỡ trigger và gọi lại.
  // Kết quả: khi DB lỗi (500), file ảnh cũ trên đĩa vẫn còn nguyên; khi lưu DB thành công (200), file cũ mới bị xoá.
  it('keeps the old file when saving fails', async () => {
    // Tạo file ảnh giả lập trong thư mục public/uploads
    const name = `test-${Date.now()}.jpg`;
    const dir = path.join(__dirname, '../../public/uploads');
    const file = path.join(dir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, 'x');

    try {
      const { token } = await createAdmin();
      const item = await prisma.galleryItem.create({
        data: { imageUrl: `/uploads/${name}`, altText: 'Mèo' },
      });

      const save = () =>
        call('put', `/api/v1/gallery/${item.id}`, { token })
          .send({ imageUrl: 'https://ok.example/b.jpg', altText: 'Mèo' })
          .then((r) => r.status);

      // Lần 1: giả lập lỗi DB bằng trigger -> trả 500 nhưng file cũ không được phép bị xoá sớm
      expect(
        await withTrigger('GalleryItem', 'UPDATE', `RAISE EXCEPTION 'disk full'`, save),
      ).toBe(500);
      expect(fs.existsSync(file)).toBe(true);

      // Lần 2: cập nhật thành công (200) -> lúc này file cũ mới được dọn khỏi ổ đĩa
      expect(await save()).toBe(200);
      expect(fs.existsSync(file)).toBe(false);
    } finally {
      // Dọn dẹp file tạm nếu test dừng giữa chừng
      fs.rmSync(file, { force: true });
    }
  });
});

// Nhóm kiểm thử tính nguyên tử (atomicity) của transaction khi đăng ký tài khoản mới.
describe('signing up', () => {
  const details = {
    email: 'moi@example.com',
    password: 'Secret#123',
    confirmPassword: 'Secret#123',
  };

  // Bối cảnh: một email mới chưa từng đăng ký.
  // Hành động: gắn trigger gây lỗi khi chèn RefreshToken trong lúc đăng ký -> kiểm tra bảng User -> thử đăng ký lại bình thường.
  // Kết quả: lần đầu trả 500 và rollback hoàn toàn (0 bản ghi User bị tạo dở); lần đăng ký lại thành công (201).
  it('creates no account when the session cannot be created, so trying again works', async () => {
    const register = () =>
      call('post', '/api/v1/auth/register', { brand: null })
        .send(details)
        .then((r) => r.status);

    // Trigger làm hỏng bước tạo RefreshToken -> transaction phải rollback cả bản ghi User
    expect(
      await withTrigger('RefreshToken', 'INSERT', `RAISE EXCEPTION 'x'`, register),
    ).toBe(500);
    expect(await countRows('User')).toBe(0);

    // Vì không còn user mồ côi nên người dùng thử đăng ký lại bằng đúng email đó sẽ thành công
    expect(await register()).toBe(201);
  });
});

// Nhóm kiểm thử giới hạn số lần thử (rate limit) theo tài khoản khi kẻ tấn công đổi IP liên tục.
describe('attempts against one account from many addresses', () => {
  // Lưu ý: helper `call()` tự sinh một địa chỉ IP mới cho mỗi request nên bộ giới hạn theo IP
  // sẽ không bao giờ bị kích hoạt ở đây — chỉ có bộ giới hạn theo tài khoản (email) hoạt động.

  // Bối cảnh: một tài khoản đích và một tài khoản khác để đối chứng.
  // Hành động: đăng nhập đúng 1 lần -> gửi 50 lần sai mật khẩu -> thử lần thứ 51 (viết hoa email) -> đăng nhập tài khoản khác.
  // Kết quả: 50 lần sai trả 401; lần thứ 51 bị chặn 429 bất kể viết hoa/thường; tài khoản khác vẫn đăng nhập 200 bình thường.
  it('stops guessing a password after 50 failures, without counting successful sign-ins', async () => {
    const u = await createUser({ email: 'dich@example.com' });
    const login = (password: string, email = u.email) =>
      call('post', '/api/v1/auth/login', { brand: null })
        .send({ email, password })
        .then((r) => r.status);

    // Đăng nhập thành công không bị tính vào bộ đếm số lần thất bại
    expect(await login(u.password)).toBe(200);

    // 50 lần đoán sai liên tiếp vẫn trả 401
    for (let i = 0; i < 50; i += 1)
      expect(await login('Wrong#123')).toBe(401);

    // Từ lần thứ 51 bị chặn 429 (không phân biệt hoa/thường ở email)
    expect(await login('Wrong#123', 'DICH@example.com')).toBe(429);

    // Bộ đếm được tách riêng theo tài khoản nên người dùng khác không bị ảnh hưởng
    const other = await createUser({ email: 'khac@example.com' });
    expect(await login(other.password, other.email)).toBe(200);
  });

  // Bối cảnh: một địa chỉ email (kể cả chưa tồn tại trong hệ thống).
  // Hành động: gửi 5 yêu cầu đặt lại mật khẩu liên tiếp rồi gửi thêm lần thứ 6.
  // Kết quả: 5 lần đầu trả 200; lần thứ 6 bị giới hạn tốc độ và trả 429.
  it('sends at most 5 reset emails an hour to one address, known or not', async () => {
    const ask = (email: string) =>
      call('post', '/api/v1/auth/request-password-reset', { brand: null })
        .send({ email })
        .then((r) => r.status);

    for (let i = 0; i < 5; i += 1)
      expect(await ask('khong-co@example.com')).toBe(200);
    expect(await ask('khong-co@example.com')).toBe(429);
  });
});

// Nhóm kiểm thử cấu hình bảo mật HTTP header cho các tệp tĩnh phục vụ từ thư mục `/uploads`.
describe('files in /uploads', () => {
  // Bối cảnh: một file SVG nằm trong thư mục `public/uploads`.
  // Hành động: tải trực tiếp file SVG qua đường dẫn `/uploads/<tên-file>`.
  // Kết quả: trả về 200 kèm header `Content-Security-Policy: default-src 'none'; sandbox` để chặn chạy script XSS.
  it('cannot run scripts even when opened directly', async () => {
    const dir = path.join(__dirname, '../../public/uploads');
    const file = path.join(dir, `test-${Date.now()}-csp.svg`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg"/>');

    try {
      const res = await call('get', `/uploads/${path.basename(file)}`, { brand: null });
      expect(res.status).toBe(200);
      expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    } finally {
      // Xoá file SVG tạm sau khi kiểm tra xong
      fs.rmSync(file, { force: true });
    }
  });
});
