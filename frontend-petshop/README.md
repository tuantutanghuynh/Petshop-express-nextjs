# frontend-petshop

Giao diện cửa hàng **Woofle & Meowcaron** và trang quản trị `/admin`, viết bằng Next.js 16 (App Router), React 19, Tailwind CSS 4. Hướng dẫn chung của dự án: [../README.md](../README.md).

## Chạy local

```bash
npm install
cp .env.example .env.local   # mỗi biến có chú thích trong file
npm run dev                  # http://localhost:3000, cần backend chạy ở :4000
```

## Kiểm tra

```bash
npm run typecheck
npm run lint
npm test
npm run build && npm start   # bản production (đo SEO / Lighthouse)
```

## Cách gọi backend

- **Trang public** (sản phẩm, danh mục, blog...) là Server Component, gọi Express từ server qua [lib/apiClient.ts](lib/apiClient.ts) kèm header `X-Internal-Secret`, nên không bị rate limit chung.
- **Thao tác cần đăng nhập** (đăng nhập, giỏ hàng, đặt hàng, tài khoản, admin): trình duyệt gọi route handler trong [app/api/](app/api/) (BFF). Route handler giữ access / refresh token trong cookie `httpOnly` và chuyển tiếp request sang Express. Mã dùng chung ở [lib/bff/](lib/bff/) và [lib/server/bff.ts](lib/server/bff.ts).
- [proxy.ts](proxy.ts): người chưa đăng nhập mở `/tai-khoan`, `/dat-hang` hoặc `/admin` sẽ được chuyển sang trang đăng nhập.

## Thư mục

| Thư mục | Nội dung |
|---|---|
| `app/` | Trang (đường dẫn tiếng Việt: `san-pham`, `danh-muc`, `gio-hang`...), `sitemap.ts`, `robots.ts` |
| `app/api/` | BFF |
| `components/` | UI theo tính năng; `ui/` dùng chung, `seo/` cho JSON-LD |
| `lib/` | Gọi API, SEO, định dạng, tiện ích |
| `design/` | Wireframe và palette tĩnh (xem [design/README.md](design/README.md)) |
| `test/` | Vitest |

Next 16 khác các bản trước ở nhiều chỗ: đọc [AGENTS.md](AGENTS.md) trước khi sửa code.
