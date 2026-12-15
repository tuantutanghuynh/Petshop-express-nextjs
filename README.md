# Woofle & Meowcaron — Siêu thị của chó mèo

Website bán hàng thú cưng: trang giới thiệu, blog kiến thức, danh mục sản phẩm, giỏ hàng, đặt hàng (COD / chuyển khoản), yêu cầu tư vấn báo giá, đánh giá sản phẩm, bản tin email và trang quản trị cho một admin.

- **Frontend:** Next.js trên Vercel — https://petshop-express-nextjs.vercel.app
- **Backend API:** Express trên Render, database PostgreSQL trên Supabase, ảnh trên Cloudinary.

---

## Tech stack

| Layer | Công nghệ |
|---|---|
| Backend API | Node.js 22, Express 5, TypeScript (CommonJS, chạy bằng `tsx`) |
| Database | PostgreSQL 15, Prisma 7 (`@prisma/adapter-pg`) |
| Auth | JWT access token + refresh token (rotation, reuse detection), `bcryptjs` |
| Upload | multer (bộ nhớ) → Cloudinary |
| Email | nodemailer (SMTP đơn hàng / đặt lại mật khẩu; SMTP riêng cho bản tin) |
| Log | pino + pino-http (có request ID) |
| Frontend | Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4 |
| Nội dung | marked + sanitize-html, trình soạn thảo Tiptap ở admin |
| Test | Vitest, supertest, fast-check, Testcontainers (test có DB) |

Trình duyệt không gọi thẳng Express: các thao tác cần đăng nhập (giỏ hàng, đơn hàng, tài khoản, admin) đi qua route handler của Next.js trong `frontend-petshop/app/api/` (BFF), token nằm trong cookie `httpOnly`. Trang public được render ở Server Component và gọi Express từ server. Chi tiết: [docs/architecture/SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md).

---

## Cấu trúc thư mục

```text
├── backend/                 REST API Express
│   ├── app.ts, bin/www.ts   app Express / điểm khởi động (mở cổng, chạy các worker)
│   ├── config/env.ts        nơi duy nhất đọc process.env
│   ├── routes/              khai báo route + validate (express-validator)
│   ├── controllers/         xử lý request
│   ├── services/            logic nghiệp vụ (kho, đơn, bản tin, đánh giá, token...)
│   ├── middlewares/ utils/ constants/ types/
│   ├── workers/             5 tác vụ nền: huỷ đơn quá hạn, dọn refresh token,
│   │                        dọn người đăng ký chưa xác nhận, gửi bản tin, dọn ảnh đánh giá
│   ├── prisma/              schema.prisma + migrations/
│   ├── scripts/             seed dữ liệu cho DB local
│   └── test/                test không cần DB; test/db/ là test có DB
├── frontend-petshop/        Next.js: cửa hàng + /admin
│   ├── app/                 trang (đường dẫn tiếng Việt), app/api/ là BFF
│   ├── components/          UI theo tính năng (ui/, seo/, product/, admin/...)
│   ├── lib/                 gọi API, BFF, SEO, tiện ích
│   └── test/
├── docs/                    tài liệu (mục lục: docs/README.md)
└── .github/workflows/ci.yml CI: typecheck, lint, test, build
```

---

## Chạy dự án ở máy local

Cần Node.js 22 và Docker Desktop.

### 1. Backend (cổng 4000)

```bash
cd backend
npm install
cp .env.example .env          # điền giá trị, xem chú thích trong file
docker compose up -d          # PostgreSQL 15 ở cổng 5434
npx prisma migrate dev        # tạo bảng
npm run seed:category-tree -- --apply   # cây danh mục
npm run db:seed:petshop       # (tuỳ chọn) sản phẩm mẫu
npx tsx scripts/seedAdmin.ts  # (tuỳ chọn) tài khoản admin local
npm run dev
```

`seedAdmin` và `db:seed:petshop` tự từ chối chạy nếu `DATABASE_URL` không phải DB local. `seed:category-tree` chạy được ở mọi DB: không có `--apply` thì chỉ in ra thay đổi, có `--apply` thì tạo / cập nhật danh mục theo slug, không xoá gì.

Kiểm tra: `curl http://localhost:4000/health` và `curl http://localhost:4000/health/ready`.

### 2. Frontend (cổng 3000)

```bash
cd frontend-petshop
npm install
cp .env.example .env.local    # NEXT_PUBLIC_API_URL, INTERNAL_API_SECRET (giống backend)...
npm run dev
```

Mở http://localhost:3000. Trang quản trị: http://localhost:3000/admin/login.

---

## Kiểm tra code

```bash
# backend
npm run typecheck
npm test              # test không cần DB
npm run test:db       # test có DB, tự bật PostgreSQL bằng Testcontainers (cần Docker đang chạy)

# frontend-petshop
npm run typecheck
npm run lint
npm test
npm run build && npm start   # bản production để đo SEO / Lighthouse
```

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) chạy các bước trên ở mỗi lần push và pull request, rồi build frontend với một backend thật trên DB trống.

---

## API

Mọi endpoint có tiền tố `/api/v1`. Phản hồi luôn có dạng:

```json
{ "data": { }, "meta": null, "error": null }
```

Khi lỗi, `data` là `null` và `error` có `code`, `message`, `details`. Lỗi dữ liệu đầu vào trả `422 VALIDATION_ERROR`. Giỏ hàng, đơn hàng và yêu cầu báo giá cần header `X-Brand-Slug`.

---

## Tài liệu

- [docs/README.md](docs/README.md) — mục lục toàn bộ tài liệu.
- [docs/PROGRESS.md](docs/PROGRESS.md) — nhật ký phát triển.
- [docs/DECISIONS.md](docs/DECISIONS.md) — các quyết định kiến trúc (ADR).
- [CLAUDE.md](CLAUDE.md) — quy tắc làm việc trong dự án.
