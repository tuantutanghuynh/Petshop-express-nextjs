# BẢN ĐỒ ĐỌC & VIẾT LẠI DỰ ÁN TỪ ĐẦU (REBUILD MASTER INDEX)

> **Dự án:** Woofle & Meowcaron — Siêu thị của chó mèo (Express 5 + Next.js 16 + PostgreSQL 15 / Prisma 7)  
> **Quy mô mã nguồn:** 526 file TypeScript/TSX (95 backend source · 84 backend test · 291 frontend source · 56 frontend test) + Prisma Schema (25 model / enum, 20 migration) + CI GitHub Actions.  
> **Mục tiêu tài liệu:** Mọi file và mọi hàm trọng tâm trong tài liệu này đều là **hyperlink bấm trực tiếp** để nhảy ngay tới đúng file và đúng dòng code cần đọc hoặc viết lại theo thứ tự từ `Giai đoạn 0 → Giai đoạn 13`.

---

## Cách dùng tài liệu này

1. **Đọc code theo thứ tự:** bấm trực tiếp vào từng link file (hoặc link hàm kèm số dòng `L...`) từ **Giai đoạn 0 → Giai đoạn 13**. Tất cả 534 file code & cấu hình đều đã có nhãn `// [Giai đoạn X ...]` ở đầu file.
2. **Viết lại dự án từ đầu:** hoàn thành trọn vẹn từng giai đoạn (viết file nền trước → file gọi nó sau → viết test ngay bên dưới → đạt **Mốc kiểm chứng**) rồi mới sang giai đoạn kế tiếp.
3. **Dựng bản MVP bán hàng lõi trước:** làm **Giai đoạn 0 → 5** (Backend lõi) và **Giai đoạn 7 → 10** (Frontend lõi), sau đó mở rộng sang Giai đoạn 6, 11, 12, 13.

---

## Sơ đồ phụ thuộc các giai đoạn

```mermaid
flowchart TD
    P0["Giai đoạn 0: DB & Prisma Schema"] --> P1["Giai đoạn 1: Khung Express & Hạ tầng Test"]
    P1 --> P2["Giai đoạn 2: Auth, JWT, Refresh Rotation & Email"]
    P2 --> P3["Giai đoạn 3: Cây Danh mục, Brand Isolation & Upload"]
    P3 --> P4["Giai đoạn 4: Sản phẩm, Tìm kiếm & Sổ kho Ledger"]
    P4 --> P5["Giai đoạn 5: Giỏ hàng, Đơn hàng, Race & Workers"]
    P3 --> P6["Giai đoạn 6: CMS, Blog, Gallery, Leads, Review & Newsletter"]

    P1 --> P7["Giai đoạn 7: Nền móng Next.js, API Client, SEO & UI lõi"]
    P2 --> P8["Giai đoạn 8: Next.js BFF & Cookie httpOnly"]
    P7 --> P9["Giai đoạn 9: Khung Storefront, Mega Menu & Trang chủ"]
    P5 --> P10["Giai đoạn 10: Luồng mua sắm (Catalog → Giỏ → Checkout → Tài khoản)"]
    P8 --> P10
    P9 --> P10
    P6 --> P11["Giai đoạn 11: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin"]
    P9 --> P11
    P6 --> P12["Giai đoạn 12: Admin Portal (/admin/* + BFF Relay)"]
    P8 --> P12
    P10 --> P13["Giai đoạn 13: CI/CD, Hardening & Production Checklist"]
    P11 --> P13
    P12 --> P13
```

---

## PHẦN I — BACKEND (EXPRESS 5 + PRISMA 7 + POSTGRESQL 15)

### Giai đoạn 0: Khởi tạo hạ tầng DB & Prisma Schema lõi
*Mục tiêu: Có PostgreSQL chạy bằng Docker, hiểu toàn bộ quan hệ bảng và cách quản lý schema bằng migration (không dùng `db:push`).*

**Thứ tự đọc / viết:**
1. [`backend/package.json`](../backend/package.json), [`backend/tsconfig.json`](../backend/tsconfig.json), [`backend/.env.example`](../backend/.env.example) — khai báo dependency, TypeScript strict (CommonJS + `tsx`), biến môi trường mẫu.
2. [`backend/docker-compose.yml`](../backend/docker-compose.yml) — dựng PostgreSQL 15 local trên cổng `5434`.
3. [`backend/prisma.config.ts`](../backend/prisma.config.ts) — cấu hình Prisma 7 đọc `DATABASE_URL` và `DIRECT_URL`.
4. [`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma) — đọc / viết dần theo 5 cụm model (nhấp thẳng tới từng model):
   - Cụm Auth: [`User (L12)`](../backend/prisma/schema.prisma#L12), [`RefreshToken (L169)`](../backend/prisma/schema.prisma#L169), [`PasswordResetToken (L372)`](../backend/prisma/schema.prisma#L372).
   - Cụm Catalog: [`Category (L30)`](../backend/prisma/schema.prisma#L30), [`CategorySlugRedirect (L51)`](../backend/prisma/schema.prisma#L51), [`CategoryAttribute (L70)`](../backend/prisma/schema.prisma#L70), [`Product (L86)`](../backend/prisma/schema.prisma#L86), [`ProductSlugRedirect (L61)`](../backend/prisma/schema.prisma#L61), [`ProductRelated (L125)`](../backend/prisma/schema.prisma#L125), [`ProductVariant (L138)`](../backend/prisma/schema.prisma#L138), [`ProductImage (L157)`](../backend/prisma/schema.prisma#L157).
   - Cụm Thương mại & Kho: [`Cart (L232)`](../backend/prisma/schema.prisma#L232), [`CartItem (L244)`](../backend/prisma/schema.prisma#L244), [`Order (L257)`](../backend/prisma/schema.prisma#L257), [`OrderItem (L295)`](../backend/prisma/schema.prisma#L295), [`InventoryMovement (L393)`](../backend/prisma/schema.prisma#L393).
   - Cụm Nội dung & CRM: [`BlogPost (L182)`](../backend/prisma/schema.prisma#L182), [`GalleryItem (L206)`](../backend/prisma/schema.prisma#L206), [`ContactMessage (L220)`](../backend/prisma/schema.prisma#L220), [`QuoteRequest (L321)`](../backend/prisma/schema.prisma#L321), [`SiteSetting (L361)`](../backend/prisma/schema.prisma#L361).
   - Cụm Đánh giá & Bản tin: [`ProductReview (L522)`](../backend/prisma/schema.prisma#L522), [`NewsletterSubscriber (L426)`](../backend/prisma/schema.prisma#L426), [`NewsletterCampaign (L462)`](../backend/prisma/schema.prisma#L462), [`NewsletterDelivery (L489)`](../backend/prisma/schema.prisma#L489).
5. [`backend/prisma/migrations/`](../backend/prisma/migrations) — xem các migration bổ sung `CHECK` tồn kho, khóa ngoại `Restrict/Cascade`, và composite index.
6. [`backend/scripts/localDbGuard.ts`](../backend/scripts/localDbGuard.ts) — hàm [`assertLocalDatabase (L9)`](../backend/scripts/localDbGuard.ts#L9) chặn script seed chạy nhầm lên DB production.

**Test viết ngay:**
- [`backend/test/seed.guard.test.ts`](../backend/test/seed.guard.test.ts) — đảm bảo guard chặn DB non-local.
- [`backend/test/db/schema.constraints.test.ts`](../backend/test/db/schema.constraints.test.ts) — kiểm tra ràng buộc `CHECK`, `UNIQUE`, khóa ngoại ở PostgreSQL.

**Mốc kiểm chứng:** `docker compose up -d` → `npx prisma migrate dev` → `npx prisma generate` thành công, không lỗi.  
**Tài liệu đọc kèm:** [ADR-004](./DECISIONS.md), [ADR-033](./DECISIONS.md), [SYSTEM_ARCHITECTURE.md](./architecture/SYSTEM_ARCHITECTURE.md).

---

### Giai đoạn 1: Khung Backend Express, Config, Logging, Error & Hạ tầng Test
*Mục tiêu: Dựng bộ khung server sạch, tách `app.ts` khỏi `bin/www.ts` để test không phải mở port, có envelope response chuẩn, structured logging, graceful shutdown và 2 tầng test (DB-free + Testcontainers).*

**Thứ tự đọc / viết:**
1. [`backend/config/env.ts`](../backend/config/env.ts) — cửa duy nhất đọc `process.env`, xem [`assertProductionConfig (L147)`](../backend/config/env.ts#L147).
2. [`backend/types/express.d.ts`](../backend/types/express.d.ts), [`backend/types/streamifier.d.ts`](../backend/types/streamifier.d.ts) — mở rộng `Express.Request` (`req.user`, `req.brand`) và kiểu cho `streamifier`.
3. [`backend/constants/rateLimit.ts`](../backend/constants/rateLimit.ts) — hạn mức request (user 100, admin 1.000, đặt đơn 20/giờ).
4. [`backend/utils/ApiError.ts`](../backend/utils/ApiError.ts) — lớp lỗi chuẩn kèm HTTP status, error code, details.
5. [`backend/utils/ApiResponse.ts`](../backend/utils/ApiResponse.ts) — hàm [`sendSuccess (L13)`](../backend/utils/ApiResponse.ts#L13) trả về phong bì `{ data, meta, error: null }`.
6. [`backend/utils/asyncHandler.ts`](../backend/utils/asyncHandler.ts) — bọc controller async tự động chuyển lỗi về `errorHandler`.
7. [`backend/utils/logger.ts`](../backend/utils/logger.ts) — logger `pino` che header nhạy cảm (`authorization`, `cookie`, `x-internal-secret`).
8. [`backend/utils/lifecycle.ts`](../backend/utils/lifecycle.ts) — cờ `isShuttingDown` và theo dõi background job khi tắt server.
9. [`backend/utils/pagination.ts`](../backend/utils/pagination.ts) — hàm [`parsePagination (L24)`](../backend/utils/pagination.ts#L24) có trần an toàn.
10. [`backend/services/prisma.ts`](../backend/services/prisma.ts) — singleton `PrismaClient` với `@prisma/adapter-pg`, pool & `statement_timeout`.
11. [`backend/middlewares/requestLogger.ts`](../backend/middlewares/requestLogger.ts) — log đầu pipeline, gán/chuyển tiếp `X-Request-Id`.
12. [`backend/middlewares/rateLimitKeys.ts`](../backend/middlewares/rateLimitKeys.ts) — tính bucket theo `user:<sub>` hoặc `ip:<ip>`, kiểm tra `X-Internal-Secret` & `X-Client-IP`.
13. [`backend/middlewares/validate.ts`](../backend/middlewares/validate.ts) — đọc lỗi `express-validator`, trả `422 VALIDATION_ERROR` (bỏ `value` để không lộ mật khẩu).
14. [`backend/middlewares/notFound.ts`](../backend/middlewares/notFound.ts), [`backend/middlewares/errorHandler.ts`](../backend/middlewares/errorHandler.ts) — xử lý 404 và format mọi lỗi (ẩn stack trace ở production, lỗi lock DB → 503).
15. [`backend/routes/index.ts`](../backend/routes/index.ts) — router tổng gắn 13 sub-router dưới `/api/v1`.
16. [`backend/app.ts`](../backend/app.ts) — lắp ráp đúng thứ tự middleware: xem [`apiLimiter (L89)`](../backend/app.ts#L89), [`/health/ready (L139)`](../backend/app.ts#L139), [`/uploads (L160)`](../backend/app.ts#L160), [`/api/v1 (L172)`](../backend/app.ts#L172).
17. [`backend/bin/www.ts`](../backend/bin/www.ts) — khởi chạy server, bật 5 worker nền và [`shutdown (L39)`](../backend/bin/www.ts#L39) khi nhận `SIGTERM`/`SIGINT`.
18. **Hạ tầng test:**
    - DB-free: [`backend/vitest.config.ts`](../backend/vitest.config.ts), [`backend/test/setup.ts`](../backend/test/setup.ts), [`backend/test/helpers.ts`](../backend/test/helpers.ts), [`backend/test/helpers/tokens.ts`](../backend/test/helpers/tokens.ts).
    - DB Testcontainers: [`backend/vitest.db.config.ts`](../backend/vitest.db.config.ts), [`backend/test/db/global-setup.ts`](../backend/test/db/global-setup.ts), [`backend/test/db/setup.ts`](../backend/test/db/setup.ts).
    - DB Helpers: [`backend/test/db/helpers/db.ts`](../backend/test/db/helpers/db.ts), [`backend/test/db/helpers/http.ts`](../backend/test/db/helpers/http.ts), [`backend/test/db/helpers/factories.ts`](../backend/test/db/helpers/factories.ts), [`backend/test/db/helpers/concurrency.ts`](../backend/test/db/helpers/concurrency.ts), [`backend/test/db/helpers/metrics.ts`](../backend/test/db/helpers/metrics.ts), [`backend/test/db/helpers/reviews.ts`](../backend/test/db/helpers/reviews.ts).

**Test viết ngay:**
- [`backend/test/config.production.test.ts`](../backend/test/config.production.test.ts), [`backend/test/http.basics.test.ts`](../backend/test/http.basics.test.ts), [`backend/test/health.ready.test.ts`](../backend/test/health.ready.test.ts), [`backend/test/lifecycle.test.ts`](../backend/test/lifecycle.test.ts), [`backend/test/logging.test.ts`](../backend/test/logging.test.ts).
- [`backend/test/ratelimit.test.ts`](../backend/test/ratelimit.test.ts), [`backend/test/ratelimit.keys.test.ts`](../backend/test/ratelimit.keys.test.ts), [`backend/test/ratelimit.admin.test.ts`](../backend/test/ratelimit.admin.test.ts), [`backend/test/db/smoke.test.ts`](../backend/test/db/smoke.test.ts).

**Mốc kiểm chứng:** `npm run typecheck`, `npm test`, `curl http://localhost:4000/health/ready` trả `{"status":"ready"}`.  
**Tài liệu đọc kèm:** [ADR-002](./DECISIONS.md), [ADR-005](./DECISIONS.md), [ADR-006](./DECISIONS.md), [ADR-019](./DECISIONS.md), [ADR-030](./DECISIONS.md).

---

### Giai đoạn 2: Xác thực (Auth), Phân quyền (RBAC), Refresh Token Rotation & Email SMTP
*Mục tiêu: Đăng ký, đăng nhập, cấp Access Token 15 phút + Refresh Token 7 ngày (SHA-256, rotation, reuse detection), quên/đặt lại mật khẩu qua SMTP.*

**Thứ tự đọc / viết:**
1. [`backend/services/jwt.service.ts`](../backend/services/jwt.service.ts) — ký và xác thực Access Token JWT.
2. [`backend/services/token.service.ts`](../backend/services/token.service.ts) — sinh Refresh Token, hash SHA-256, [`rotateRefreshToken (L46)`](../backend/services/token.service.ts#L46) & reuse detection (khóa dòng `User` chống race).
3. [`backend/services/email.service.ts`](../backend/services/email.service.ts) — gửi email qua `nodemailer` SMTP (dev in log).
4. [`backend/middlewares/authenticate.ts`](../backend/middlewares/authenticate.ts) — bắt buộc Bearer JWT hợp lệ, gắn `req.user`.
5. [`backend/middlewares/optionalAuthenticate.ts`](../backend/middlewares/optionalAuthenticate.ts) — có token thì gắn `req.user`, không có vẫn cho đi tiếp.
6. [`backend/middlewares/requireRole.ts`](../backend/middlewares/requireRole.ts) — kiểm tra quyền (`admin`).
7. [`backend/controllers/auth.controller.ts`](../backend/controllers/auth.controller.ts) — đọc từng luồng: [`register (L29)`](../backend/controllers/auth.controller.ts#L29), [`login (L76)`](../backend/controllers/auth.controller.ts#L76), [`refresh (L103)`](../backend/controllers/auth.controller.ts#L103), [`resetPassword (L191)`](../backend/controllers/auth.controller.ts#L191).
8. [`backend/routes/auth.route.ts`](../backend/routes/auth.route.ts) — validate chặt + rate limit theo IP và theo email (50 lần login sai/15p, 5 lần reset/giờ).
9. [`backend/scripts/seedAdmin.ts`](../backend/scripts/seedAdmin.ts) — tạo tài khoản admin đầu tiên.
10. [`backend/workers/pruneRefreshTokens.ts`](../backend/workers/pruneRefreshTokens.ts) — worker dọn refresh token hết hạn > 30 ngày.

**Test viết ngay:**
- [`backend/test/jwt.property.test.ts`](../backend/test/jwt.property.test.ts), [`backend/test/auth.validation.test.ts`](../backend/test/auth.validation.test.ts), [`backend/test/authz.test.ts`](../backend/test/authz.test.ts), [`backend/test/ratelimit.auth.test.ts`](../backend/test/ratelimit.auth.test.ts), [`backend/test/email.service.test.ts`](../backend/test/email.service.test.ts).
- [`backend/test/db/auth.test.ts`](../backend/test/db/auth.test.ts), [`backend/test/db/auth.reset.test.ts`](../backend/test/db/auth.reset.test.ts), [`backend/test/db/session.race.test.ts`](../backend/test/db/session.race.test.ts).

**Mốc kiểm chứng:** Đăng ký → đăng nhập → `/auth/me` → refresh nhận cặp mới → dùng lại refresh token cũ bị thu hồi sạch phiên; quên mật khẩu → đặt lại → phiên cũ trả 401.  
**Tài liệu đọc kèm:** [AUTHENTICATION.md](./security/AUTHENTICATION.md), [AUTH_FLOW_PSEUDOCODE.md](./security/AUTH_FLOW_PSEUDOCODE.md), [ADR-020](./DECISIONS.md), [ADR-034](./DECISIONS.md).

---

### Giai đoạn 3: Cây Danh mục (3 tầng), Brand Isolation & Upload Ảnh Cloudinary
*Mục tiêu: Xây cây danh mục cha-con tối đa 3 tầng, tách phạm vi theo `X-Brand-Slug`, lưu slug cũ để redirect 308, và upload ảnh an toàn lên Cloudinary.*

**Thứ tự đọc / viết:**
1. [`backend/utils/categoryTree.ts`](../backend/utils/categoryTree.ts) — duyệt cây trong bộ nhớ (`categorySubtreeIds`, kiểm tra vòng lặp & độ sâu `MAX_CATEGORY_DEPTH`).
2. [`backend/services/categoryScope.service.ts`](../backend/services/categoryScope.service.ts) — đọc cả bảng danh mục bằng 1 query để gom cây con.
3. [`backend/middlewares/resolveBrand.ts`](../backend/middlewares/resolveBrand.ts) — đọc `X-Brand-Slug`, phân giải nhánh danh mục của shop vào `req.brand`.
4. [`backend/services/categoryAdmin.service.ts`](../backend/services/categoryAdmin.service.ts) — tạo/sửa/di chuyển/xoá danh mục (khóa danh mục gốc chống tạo vòng), ghi `CategorySlugRedirect`.
5. [`backend/controllers/category.controller.ts`](../backend/controllers/category.controller.ts), [`backend/routes/category.route.ts`](../backend/routes/category.route.ts) — API public cây danh mục, resolve slug cũ, và CRUD admin + thuộc tính `CategoryAttribute`.
6. Seed cây danh mục: [`backend/scripts/categoryTree.ts`](../backend/scripts/categoryTree.ts), [`backend/scripts/seedCategoryTree.ts`](../backend/scripts/seedCategoryTree.ts), [`backend/scripts/migrateDemoCategories.ts`](../backend/scripts/migrateDemoCategories.ts).
7. **Hệ thống Upload ảnh:** [`backend/utils/imageType.ts`](../backend/utils/imageType.ts) (magic bytes), [`backend/utils/imageUrl.ts`](../backend/utils/imageUrl.ts) (chặn URL lạ), [`backend/middlewares/upload.ts`](../backend/middlewares/upload.ts) (`multer` memory 15MB), [`backend/controllers/upload.controller.ts`](../backend/controllers/upload.controller.ts), [`backend/routes/upload.route.ts`](../backend/routes/upload.route.ts).

**Test viết ngay:**
- [`backend/test/categoryTree.test.ts`](../backend/test/categoryTree.test.ts), [`backend/test/categoryTree.plan.test.ts`](../backend/test/categoryTree.plan.test.ts), [`backend/test/categories.admin.validation.test.ts`](../backend/test/categories.admin.validation.test.ts), [`backend/test/imageType.test.ts`](../backend/test/imageType.test.ts), [`backend/test/upload.integration.test.ts`](../backend/test/upload.integration.test.ts).
- [`backend/test/db/category.tree.test.ts`](../backend/test/db/category.tree.test.ts), [`backend/test/db/category.scope.query.test.ts`](../backend/test/db/category.scope.query.test.ts), [`backend/test/db/category.admin.test.ts`](../backend/test/db/category.admin.test.ts), [`backend/test/db/category.race.test.ts`](../backend/test/db/category.race.test.ts), [`backend/test/db/category.seed.test.ts`](../backend/test/db/category.seed.test.ts).

**Mốc kiểm chứng:** `npm run seed:category-tree -- --apply`, gọi `GET /api/v1/categories`, đổi slug danh mục → `/categories/resolve/<oldSlug>` trả slug mới; upload thử 1 ảnh lên Cloudinary.  
**Tài liệu đọc kèm:** [MULTI_TENANT_BRAND_ISOLATION.md](./architecture/MULTI_TENANT_BRAND_ISOLATION.md), [ADR-016](./DECISIONS.md), [ADR-017](./DECISIONS.md).

---

### Giai đoạn 4: Catalog Sản phẩm, Biến thể, Tìm kiếm không dấu & Sổ kho Inventory Ledger
*Mục tiêu: Quản lý sản phẩm + biến thể + ảnh, cột dẫn xuất `searchName` & `minPrice`, "Thường mua kèm", và sổ cái tồn kho `InventoryMovement` bất biến.*

**Thứ tự đọc / viết:**
1. [`backend/constants/product.ts`](../backend/constants/product.ts), [`backend/constants/inventory.ts`](../backend/constants/inventory.ts) — trạng thái sản phẩm, `MAX_DB_INT`, các lý do biến động kho.
2. [`backend/utils/searchText.ts`](../backend/utils/searchText.ts) — bỏ dấu tiếng Việt (`toSearchText`) và `escapeLike`.
3. [`backend/services/catalog.service.ts`](../backend/services/catalog.service.ts) — `lockProduct` và đồng bộ `minPrice` / `searchName` trong cùng transaction.
4. [`backend/services/inventory.service.ts`](../backend/services/inventory.service.ts) — **trái tim sổ kho**: đọc lần lượt [`recordOpening (L39)`](../backend/services/inventory.service.ts#L39), [`claimForSale (L60)`](../backend/services/inventory.service.ts#L60), [`sellReserved (L88)`](../backend/services/inventory.service.ts#L88), [`restockCancelled (L110)`](../backend/services/inventory.service.ts#L110), [`adjustStockByAdmin (L135)`](../backend/services/inventory.service.ts#L135).
5. [`backend/services/productAdmin.service.ts`](../backend/services/productAdmin.service.ts) — kiểm soát theo shop, chặn xóa biến thể đang giữ hàng, lưu gộp sản phẩm + biến thể trong 1 transaction, ghi `ProductSlugRedirect`.
6. [`backend/services/productRelated.service.ts`](../backend/services/productRelated.service.ts) — tối đa 4 sản phẩm "Thường mua kèm" một chiều.
7. [`backend/controllers/product.controller.ts`](../backend/controllers/product.controller.ts), [`backend/routes/product.route.ts`](../backend/routes/product.route.ts) — API public (list/filter/sort/search/detail/resolve) và admin (CRUD, variants, images, related, stock movements).
8. [`backend/scripts/petshopCatalog.ts`](../backend/scripts/petshopCatalog.ts), [`backend/scripts/seedPetshop.ts`](../backend/scripts/seedPetshop.ts) — seed sản phẩm mẫu local.

**Test viết ngay:**
- [`backend/test/searchText.test.ts`](../backend/test/searchText.test.ts), [`backend/test/products.validation.test.ts`](../backend/test/products.validation.test.ts), [`backend/test/api.public.test.ts`](../backend/test/api.public.test.ts).
- [`backend/test/db/catalog.search.test.ts`](../backend/test/db/catalog.search.test.ts), [`backend/test/db/catalog.query.test.ts`](../backend/test/db/catalog.query.test.ts), [`backend/test/db/product.admin.test.ts`](../backend/test/db/product.admin.test.ts), [`backend/test/db/product.save.test.ts`](../backend/test/db/product.save.test.ts), [`backend/test/db/product.related.test.ts`](../backend/test/db/product.related.test.ts).
- [`backend/test/db/inventory.test.ts`](../backend/test/db/inventory.test.ts), [`backend/test/db/stock.isolation.test.ts`](../backend/test/db/stock.isolation.test.ts), [`backend/test/db/seed.petshop.test.ts`](../backend/test/db/seed.petshop.test.ts).

**Mốc kiểm chứng:** `npm run db:seed:petshop`, tìm không dấu (`?q=pate meo`), sort theo giá (`minPrice`), điều chỉnh kho `ADJUST`/`STOCKTAKE` và kiểm chứng `SUM(delta) == stockQuantity`.  
**Tài liệu đọc kèm:** [INVENTORY_LEDGER.md](./orders-inventory/INVENTORY_LEDGER.md), [FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md](./features/FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md), [ADR-007](./DECISIONS.md), [ADR-011](./DECISIONS.md), [ADR-018](./DECISIONS.md), [ADR-026](./DECISIONS.md), [ADR-031](./DECISIONS.md).

---

### Giai đoạn 5: Giỏ hàng, Đặt hàng (COD & Chuyển khoản), Chống Race & Worker hết hạn đơn
*Mục tiêu: Xây luồng thương mại lõi chịu tải đồng thời — không bán khống, không deadlock, chống bấm đúp bằng `Idempotency-Key`, state machine trạng thái đơn & hoàn tiền, tự động hoàn kho đơn quá hạn 24h.*

**Thứ tự đọc / viết:**
1. [`backend/constants/order.ts`](../backend/constants/order.ts) — `ORDER_STATUS`, `PAYMENT_METHOD`, `PAYMENT_STATUS` (gồm `REFUND_PENDING`, `REFUNDED`), bảng chuyển trạng thái `ORDER_TRANSITIONS`.
2. [`backend/utils/orderCode.ts`](../backend/utils/orderCode.ts) — sinh mã đơn `NP-YYMMDD-XXXXXX` + retry khi trùng mã.
3. [`backend/utils/orderItems.ts`](../backend/utils/orderItems.ts) — `inLockOrder` (sắp xếp khóa theo `variantId` triệt tiêu deadlock) và `hasProduct`.
4. [`backend/controllers/cart.controller.ts`](../backend/controllers/cart.controller.ts), [`backend/routes/cart.route.ts`](../backend/routes/cart.route.ts) — giỏ hàng theo `(userId, brandSlug)`, tối đa 50 dòng, trả cảnh báo tồn kho thật.
5. [`backend/controllers/order.controller.ts`](../backend/controllers/order.controller.ts), [`backend/routes/order.route.ts`](../backend/routes/order.route.ts) — đọc kỹ từng hàm trong controller:
   - [`assertTransition (L33)`](../backend/controllers/order.controller.ts#L33) — kiểm tra máy trạng thái đơn hàng.
   - [`createOrder (L55)`](../backend/controllers/order.controller.ts#L55) — khóa dòng `Cart`, kiểm tra `Idempotency-Key`, tính giá từ DB, trừ kho (COD) hoặc giữ chỗ (Chuyển khoản).
   - [`listMyOrders (L208)`](../backend/controllers/order.controller.ts#L208), [`getMyOrder (L234)`](../backend/controllers/order.controller.ts#L234) — tra cứu đơn của khách (chống IDOR).
   - [`adminList (L268)`](../backend/controllers/order.controller.ts#L268) — lọc & tìm đơn theo mã, SĐT (`regexp_replace`), tên/email.
   - [`confirmPayment (L323)`](../backend/controllers/order.controller.ts#L323), [`cancelOrder (L393)`](../backend/controllers/order.controller.ts#L393), [`markRefunded (L461)`](../backend/controllers/order.controller.ts#L461), [`updateFulfilmentStatus (L489)`](../backend/controllers/order.controller.ts#L489).
6. [`backend/workers/releaseExpiredOrders.ts`](../backend/workers/releaseExpiredOrders.ts) — xem [`releaseExpiredOrders (L23)`](../backend/workers/releaseExpiredOrders.ts#L23) quét mỗi 15 phút, conditional `UPDATE` hủy đơn quá hạn 24h & nhả hàng giữ chỗ.

**Test viết ngay:**
- [`backend/test/db/cart.test.ts`](../backend/test/db/cart.test.ts), [`backend/test/db/commerce.query.test.ts`](../backend/test/db/commerce.query.test.ts), [`backend/test/db/commerce.gaps.test.ts`](../backend/test/db/commerce.gaps.test.ts).
- [`backend/test/db/order.checkout.test.ts`](../backend/test/db/order.checkout.test.ts), [`backend/test/db/order.edge-cases.test.ts`](../backend/test/db/order.edge-cases.test.ts), [`backend/test/db/order.idempotency.test.ts`](../backend/test/db/order.idempotency.test.ts), [`backend/test/db/order.integrity.test.ts`](../backend/test/db/order.integrity.test.ts), [`backend/test/db/order.search.test.ts`](../backend/test/db/order.search.test.ts), [`backend/test/db/order.status.test.ts`](../backend/test/db/order.status.test.ts).
- [`backend/test/db/order.race.test.ts`](../backend/test/db/order.race.test.ts) (6 cấp độ L0 → L5 kiểm tra 7 bất biến dữ liệu), [`backend/test/db/deleted.midread.test.ts`](../backend/test/db/deleted.midread.test.ts).

**Mốc kiểm chứng:** Toàn bộ `order.*` + `cart` + `deleted.midread` pass 100%, không lỗi 500 hay âm kho khi đặt hàng đồng thời.  
**Tài liệu đọc kèm:** [CONCURRENCY_AND_STOCK_CONTROL.md](./orders-inventory/CONCURRENCY_AND_STOCK_CONTROL.md), [ORDER_IDEMPOTENCY.md](./orders-inventory/ORDER_IDEMPOTENCY.md), [TRANSACTION_ANALYSIS.md](./orders-inventory/TRANSACTION_ANALYSIS.md), [01-STOREFRONT-MUA-SAM-DON-HANG.md](./system-flows/01-STOREFRONT-MUA-SAM-DON-HANG.md), [05-ADMIN-DON-HANG-VA-KHO.md](./system-flows/05-ADMIN-DON-HANG-VA-KHO.md).

---

### Giai đoạn 6: Các phân hệ Backend bổ sung (CMS, Blog, Gallery, Leads, Reviews & Newsletter)
*Mục tiêu: Hoàn thiện toàn bộ nội dung, chăm sóc khách hàng, đánh giá người mua thật và bản tin email.*

**6A. CMS Settings, Blog & Gallery**
1. [`backend/controllers/setting.controller.ts`](../backend/controllers/setting.controller.ts), [`backend/routes/setting.route.ts`](../backend/routes/setting.route.ts) — đọc/lưu `SiteSetting` theo batch transaction.
2. [`backend/controllers/blog.controller.ts`](../backend/controllers/blog.controller.ts), [`backend/routes/blog.route.ts`](../backend/routes/blog.route.ts) — CRUD bài viết, khóa slug khi đã đăng (`409 SLUG_LOCKED`), hẹn giờ đăng.
3. [`backend/controllers/gallery.controller.ts`](../backend/controllers/gallery.controller.ts), [`backend/routes/gallery.route.ts`](../backend/routes/gallery.route.ts) — CRUD thư viện ảnh, lọc theo cây danh mục.

**6B. Liên hệ & Yêu cầu tư vấn báo giá (Leads)**
1. [`backend/utils/publicForm.ts`](../backend/utils/publicForm.ts) — chống spam / honeypot / chuẩn hóa form công khai.
2. [`backend/controllers/contact.controller.ts`](../backend/controllers/contact.controller.ts), [`backend/routes/contact.route.ts`](../backend/routes/contact.route.ts).
3. [`backend/controllers/quoteRequest.controller.ts`](../backend/controllers/quoteRequest.controller.ts), [`backend/routes/quoteRequest.route.ts`](../backend/routes/quoteRequest.route.ts) — dùng `optionalAuthenticate`, chỉ nhận sản phẩm đang bán đúng shop, admin chốt đơn nhập `finalAmount`.

**6C. Đánh giá Người mua thật (Verified Reviews) + Worker dọn ảnh mồ côi**
1. [`backend/constants/review.ts`](../backend/constants/review.ts).
2. [`backend/services/review.service.ts`](../backend/services/review.service.ts) — kiểm tra đơn `COMPLETED`, 1 đánh giá / `(productId, userId)`.
3. [`backend/services/reviewModeration.service.ts`](../backend/services/reviewModeration.service.ts) — duyệt/ẩn bằng optimistic lock (`updatedAt`) + cập nhật `reviewCount` & `ratingSum` trên `Product`.
4. [`backend/services/reviewImageCleanup.service.ts`](../backend/services/reviewImageCleanup.service.ts), [`backend/workers/cleanupReviewImages.ts`](../backend/workers/cleanupReviewImages.ts) — dọn ảnh mồ côi `reviews/` > 24h trên Cloudinary (chỉ production).
5. [`backend/controllers/review.controller.ts`](../backend/controllers/review.controller.ts), [`backend/routes/review.route.ts`](../backend/routes/review.route.ts) — upload ảnh đánh giá bỏ EXIF.

**6D. Bản tin Email (Double Opt-in + Chiến dịch Brevo SMTP + Workers)**
1. [`backend/constants/newsletter.ts`](../backend/constants/newsletter.ts), [`backend/utils/csv.ts`](../backend/utils/csv.ts) (xuất CSV chống CSV injection).
2. [`backend/services/newsletter.service.ts`](../backend/services/newsletter.service.ts) — double opt-in, bằng chứng Nghị định 13/2023, hủy bằng SHA-256 token & RFC 8058.
3. [`backend/services/newsletterEmail.service.ts`](../backend/services/newsletterEmail.service.ts) — render Markdown sang HTML an toàn kèm inline CSS cho email.
4. [`backend/services/newsletterCampaign.service.ts`](../backend/services/newsletterCampaign.service.ts) — CRUD chiến dịch, hẹn giờ, hủy, gửi thử.
5. [`backend/services/newsletterSend.service.ts`](../backend/services/newsletterSend.service.ts) — xem [`runNewsletterTick (L474)`](../backend/services/newsletterSend.service.ts#L474): claim theo lô, loại người vừa hủy nhận tin, giới hạn hạn mức ngày, cứu email kẹt.
6. [`backend/controllers/newsletter.controller.ts`](../backend/controllers/newsletter.controller.ts), [`backend/controllers/newsletterCampaign.controller.ts`](../backend/controllers/newsletterCampaign.controller.ts), [`backend/routes/newsletter.route.ts`](../backend/routes/newsletter.route.ts).
7. [`backend/workers/purgePendingSubscribers.ts`](../backend/workers/purgePendingSubscribers.ts), [`backend/workers/sendNewsletters.ts`](../backend/workers/sendNewsletters.ts).

**Test viết ngay:**
- Unit: [`backend/test/input.hardening.test.ts`](../backend/test/input.hardening.test.ts), [`backend/test/csv.test.ts`](../backend/test/csv.test.ts), [`backend/test/config.newsletter.test.ts`](../backend/test/config.newsletter.test.ts), [`backend/test/newsletter.test.ts`](../backend/test/newsletter.test.ts), [`backend/test/newsletterEmail.test.ts`](../backend/test/newsletterEmail.test.ts), [`backend/test/newsletterReady.test.ts`](../backend/test/newsletterReady.test.ts), [`backend/test/reviewImage.test.ts`](../backend/test/reviewImage.test.ts), [`backend/test/reviewImageCleanup.test.ts`](../backend/test/reviewImageCleanup.test.ts).
- DB Content & Hardening: [`backend/test/db/content.admin.test.ts`](../backend/test/db/content.admin.test.ts), [`backend/test/db/content.posts.test.ts`](../backend/test/db/content.posts.test.ts), [`backend/test/db/gallery.admin.test.ts`](../backend/test/db/gallery.admin.test.ts), [`backend/test/db/input.hardening.test.ts`](../backend/test/db/input.hardening.test.ts).
- DB Reviews: [`backend/test/db/review.test.ts`](../backend/test/db/review.test.ts), [`backend/test/db/review.admin.test.ts`](../backend/test/db/review.admin.test.ts), [`backend/test/db/review.race.test.ts`](../backend/test/db/review.race.test.ts), [`backend/test/db/review.followup.test.ts`](../backend/test/db/review.followup.test.ts), [`backend/test/db/review.leftovers.test.ts`](../backend/test/db/review.leftovers.test.ts), [`backend/test/db/reviewImageCleanup.test.ts`](../backend/test/db/reviewImageCleanup.test.ts).
- DB Newsletter: [`backend/test/db/newsletter.test.ts`](../backend/test/db/newsletter.test.ts), [`backend/test/db/newsletter.campaign.api.test.ts`](../backend/test/db/newsletter.campaign.api.test.ts), [`backend/test/db/newsletter.campaign.send.test.ts`](../backend/test/db/newsletter.campaign.send.test.ts), [`backend/test/db/newsletter.campaign.race.test.ts`](../backend/test/db/newsletter.campaign.race.test.ts).

**Mốc kiểm chứng:** Chạy toàn bộ backend: `npm run typecheck` (0 lỗi), `npm test` (437/437), `npm run test:db` (628/628).  
**Tài liệu đọc kèm:** Tập `02`, `03`, `04`, `07`, `08`, `09`, `10` trong [docs/system-flows/README.md](./system-flows/README.md), [ADR-021 đến ADR-028](./DECISIONS.md).

---

## PHẦN II — FRONTEND (NEXT.JS 16 APP ROUTER + REACT 19 + TAILWIND CSS 4)

### Giai đoạn 7: Nền móng Frontend, API Client, SEO nền, Security Headers & UI dùng chung
*Mục tiêu: Dựng khung Next.js 16 sạch chuẩn SEO/Mobile-first, kết nối Server Component tới Backend qua `fetch` có cache Next.js, chuẩn hóa kiểu dữ liệu và UI primitive.*

**Thứ tự đọc / viết:**
1. Cấu hình dự án: [`frontend-petshop/package.json`](../frontend-petshop/package.json), [`frontend-petshop/tsconfig.json`](../frontend-petshop/tsconfig.json), [`frontend-petshop/.env.example`](../frontend-petshop/.env.example), [`frontend-petshop/vitest.config.ts`](../frontend-petshop/vitest.config.ts), [`frontend-petshop/eslint.config.mjs`](../frontend-petshop/eslint.config.mjs), [`frontend-petshop/postcss.config.mjs`](../frontend-petshop/postcss.config.mjs), [`frontend-petshop/app/globals.css`](../frontend-petshop/app/globals.css).
2. [`frontend-petshop/lib/securityHeaders.ts`](../frontend-petshop/lib/securityHeaders.ts), [`frontend-petshop/next.config.ts`](../frontend-petshop/next.config.ts) — header bảo mật, CSP Report-Only, `images.remotePatterns`, tự động `noindex` ngoài production.
3. [`frontend-petshop/lib/site.ts`](../frontend-petshop/lib/site.ts), [`frontend-petshop/lib/brand.ts`](../frontend-petshop/lib/brand.ts) — `SITE_NAME` ("Woofle & Meowcaron"), `BRAND_SLUG`, `siteUrl()`, logo `public/brand/`.
4. [`frontend-petshop/lib/types.ts`](../frontend-petshop/lib/types.ts) — toàn bộ type TypeScript dùng chung cho storefront & admin.
5. [`frontend-petshop/lib/apiClient.ts`](../frontend-petshop/lib/apiClient.ts) — xem [`apiFetch (L63)`](../frontend-petshop/lib/apiClient.ts#L63) (timeout 75s cho Render Free, gắn `X-Internal-Secret` ở server, tận dụng Next Data Cache + tags).
6. **Tiện ích nền tảng:**
   - Chung: [`frontend-petshop/lib/storefront.ts`](../frontend-petshop/lib/storefront.ts), [`frontend-petshop/lib/pagination.ts`](../frontend-petshop/lib/pagination.ts), [`frontend-petshop/lib/vnTime.ts`](../frontend-petshop/lib/vnTime.ts), [`frontend-petshop/lib/safePath.ts`](../frontend-petshop/lib/safePath.ts), [`frontend-petshop/lib/forms.ts`](../frontend-petshop/lib/forms.ts).
   - Markdown & JSON-LD an toàn: [`frontend-petshop/lib/sanitize.ts`](../frontend-petshop/lib/sanitize.ts), [`frontend-petshop/lib/markdown.ts`](../frontend-petshop/lib/markdown.ts), [`frontend-petshop/lib/excerpt.ts`](../frontend-petshop/lib/excerpt.ts), [`frontend-petshop/lib/jsonLd.ts`](../frontend-petshop/lib/jsonLd.ts).
7. **Lớp SEO:** [`frontend-petshop/lib/seo/categoryCrumbs.ts`](../frontend-petshop/lib/seo/categoryCrumbs.ts), [`frontend-petshop/lib/seo/structuredData.ts`](../frontend-petshop/lib/seo/structuredData.ts), [`frontend-petshop/lib/seo/robots.ts`](../frontend-petshop/lib/seo/robots.ts), [`frontend-petshop/lib/seo/sitemap.ts`](../frontend-petshop/lib/seo/sitemap.ts), [`frontend-petshop/components/seo/JsonLd.tsx`](../frontend-petshop/components/seo/JsonLd.tsx).
8. **Data fetching Services cho Server Component:** [`frontend-petshop/services/catalog.ts`](../frontend-petshop/services/catalog.ts), [`frontend-petshop/services/content.ts`](../frontend-petshop/services/content.ts).
9. **UI Primitives (`components/ui/`):** [`frontend-petshop/components/ui/Breadcrumb.tsx`](../frontend-petshop/components/ui/Breadcrumb.tsx), [`frontend-petshop/components/ui/Chevron.tsx`](../frontend-petshop/components/ui/Chevron.tsx), [`frontend-petshop/components/ui/EmptyState.tsx`](../frontend-petshop/components/ui/EmptyState.tsx), [`frontend-petshop/components/ui/ErrorNotice.tsx`](../frontend-petshop/components/ui/ErrorNotice.tsx), [`frontend-petshop/components/ui/FormAlert.tsx`](../frontend-petshop/components/ui/FormAlert.tsx), [`frontend-petshop/components/ui/Honeypot.tsx`](../frontend-petshop/components/ui/Honeypot.tsx), [`frontend-petshop/components/ui/Pagination.tsx`](../frontend-petshop/components/ui/Pagination.tsx), [`frontend-petshop/components/ui/QuantityStepper.tsx`](../frontend-petshop/components/ui/QuantityStepper.tsx), [`frontend-petshop/components/ui/SectionHeading.tsx`](../frontend-petshop/components/ui/SectionHeading.tsx), [`frontend-petshop/components/ui/StickyActionBar.tsx`](../frontend-petshop/components/ui/StickyActionBar.tsx), [`frontend-petshop/components/ui/TextField.tsx`](../frontend-petshop/components/ui/TextField.tsx).
10. **Trang lõi hệ thống (`app/`):** [`frontend-petshop/app/layout.tsx`](../frontend-petshop/app/layout.tsx), [`frontend-petshop/app/not-found.tsx`](../frontend-petshop/app/not-found.tsx), [`frontend-petshop/app/error.tsx`](../frontend-petshop/app/error.tsx), [`frontend-petshop/app/global-error.tsx`](../frontend-petshop/app/global-error.tsx), [`frontend-petshop/app/robots.ts`](../frontend-petshop/app/robots.ts), [`frontend-petshop/app/sitemap.ts`](../frontend-petshop/app/sitemap.ts).
11. **Helper test frontend:** [`frontend-petshop/test/helpers/render.ts`](../frontend-petshop/test/helpers/render.ts).

**Test viết ngay:**
- [`frontend-petshop/test/apiClient.test.ts`](../frontend-petshop/test/apiClient.test.ts), [`frontend-petshop/test/storefront.test.ts`](../frontend-petshop/test/storefront.test.ts), [`frontend-petshop/test/safePath.test.ts`](../frontend-petshop/test/safePath.test.ts), [`frontend-petshop/test/forms.test.ts`](../frontend-petshop/test/forms.test.ts), [`frontend-petshop/test/focusError.test.ts`](../frontend-petshop/test/focusError.test.ts), [`frontend-petshop/test/vnTime.test.ts`](../frontend-petshop/test/vnTime.test.ts), [`frontend-petshop/test/markdown.test.ts`](../frontend-petshop/test/markdown.test.ts), [`frontend-petshop/test/jsonLd.test.ts`](../frontend-petshop/test/jsonLd.test.ts), [`frontend-petshop/test/seo.test.ts`](../frontend-petshop/test/seo.test.ts), [`frontend-petshop/test/organization.seo.test.ts`](../frontend-petshop/test/organization.seo.test.ts), [`frontend-petshop/test/hardening.test.ts`](../frontend-petshop/test/hardening.test.ts).

**Mốc kiểm chứng:** `npm run typecheck`, `npm run lint`, pass bộ test nền tảng; kiểm tra 404 tiếng Việt, `/robots.txt`, `/sitemap.xml`.  
**Tài liệu đọc kèm:** [.claude/rules/seo.md](../.claude/rules/seo.md), [.claude/rules/mobile-ui.md](../.claude/rules/mobile-ui.md), [ADR-001](./DECISIONS.md), [ADR-008](./DECISIONS.md), [ADR-022](./DECISIONS.md), [ADR-023](./DECISIONS.md), [ADR-032](./DECISIONS.md).

---

### Giai đoạn 8: Lớp BFF (Backend-for-Frontend) & Cookie httpOnly
*Mục tiêu: Giữ toàn bộ token trong cookie `httpOnly` (`__Host-` ở production), chống CSRF theo `Origin`, gom refresh token qua Web Locks, và bảo vệ route riêng bằng `proxy.ts`.*

**Thứ tự đọc / viết:**
1. [`frontend-petshop/lib/bff/cookies.ts`](../frontend-petshop/lib/bff/cookies.ts) — đọc/ghi/xóa cookie `httpOnly` (`maxAge: 0` giữ đúng thuộc tính cho `__Host-`).
2. [`frontend-petshop/lib/bff/origin.ts`](../frontend-petshop/lib/bff/origin.ts) — kiểm tra `Origin` chống CSRF cho mọi request ghi.
3. [`frontend-petshop/lib/bff/clientIp.ts`](../frontend-petshop/lib/bff/clientIp.ts) — lấy IP thật của khách chuyển qua `X-Client-IP`.
4. [`frontend-petshop/lib/bff/privatePaths.ts`](../frontend-petshop/lib/bff/privatePaths.ts) — các đường dẫn cần đăng nhập (`/tai-khoan`, `/dat-hang`, `/admin/*`).
5. [`frontend-petshop/lib/bff/session.ts`](../frontend-petshop/lib/bff/session.ts) — xem [`proxy (L248)`](../frontend-petshop/lib/bff/session.ts#L248) chuyển tiếp request từ Next sang Express.
6. [`frontend-petshop/lib/bff/revalidate.ts`](../frontend-petshop/lib/bff/revalidate.ts) — kiểm tra quyền admin từ cookie trước khi `revalidateTag`.
7. [`frontend-petshop/lib/bff/adminPaths.ts`](../frontend-petshop/lib/bff/adminPaths.ts) — allowlist path cho relay `/api/admin/[...path]`.
8. [`frontend-petshop/lib/server/bff.ts`](../frontend-petshop/lib/server/bff.ts) — nối `cookies()`/`headers()` của Next với lõi BFF (`server-only`).
9. [`frontend-petshop/lib/bffClient.ts`](../frontend-petshop/lib/bffClient.ts) — xem [`sharedRefresh (L107)`](../frontend-petshop/lib/bffClient.ts#L107) và [`bffFetch (L115)`](../frontend-petshop/lib/bffClient.ts#L115).
10. [`frontend-petshop/proxy.ts`](../frontend-petshop/proxy.ts) — xem [`proxy (L15)`](../frontend-petshop/proxy.ts#L15) chặn người chưa đăng nhập (bỏ qua prefetch).
11. **Toàn bộ Route Handlers BFF (`app/api/`):**
    - Auth: [`frontend-petshop/app/api/auth/register/route.ts`](../frontend-petshop/app/api/auth/register/route.ts), [`frontend-petshop/app/api/auth/login/route.ts`](../frontend-petshop/app/api/auth/login/route.ts), [`frontend-petshop/app/api/auth/logout/route.ts`](../frontend-petshop/app/api/auth/logout/route.ts), [`frontend-petshop/app/api/auth/me/route.ts`](../frontend-petshop/app/api/auth/me/route.ts), [`frontend-petshop/app/api/auth/refresh/route.ts`](../frontend-petshop/app/api/auth/refresh/route.ts), [`frontend-petshop/app/api/auth/forgot-password/route.ts`](../frontend-petshop/app/api/auth/forgot-password/route.ts), [`frontend-petshop/app/api/auth/reset-password/route.ts`](../frontend-petshop/app/api/auth/reset-password/route.ts).
    - Commerce: [`frontend-petshop/app/api/cart/route.ts`](../frontend-petshop/app/api/cart/route.ts), [`frontend-petshop/app/api/cart/items/route.ts`](../frontend-petshop/app/api/cart/items/route.ts), [`frontend-petshop/app/api/cart/items/[id]/route.ts`](../frontend-petshop/app/api/cart/items/%5Bid%5D/route.ts), [`frontend-petshop/app/api/orders/route.ts`](../frontend-petshop/app/api/orders/route.ts), [`frontend-petshop/app/api/orders/[code]/route.ts`](../frontend-petshop/app/api/orders/%5Bcode%5D/route.ts).
    - Public forms & Reviews: [`frontend-petshop/app/api/quote-requests/route.ts`](../frontend-petshop/app/api/quote-requests/route.ts), [`frontend-petshop/app/api/contact/route.ts`](../frontend-petshop/app/api/contact/route.ts), [`frontend-petshop/app/api/newsletter/subscribe/route.ts`](../frontend-petshop/app/api/newsletter/subscribe/route.ts), [`frontend-petshop/app/api/newsletter/confirm/route.ts`](../frontend-petshop/app/api/newsletter/confirm/route.ts), [`frontend-petshop/app/api/newsletter/unsubscribe/route.ts`](../frontend-petshop/app/api/newsletter/unsubscribe/route.ts), [`frontend-petshop/app/api/reviews/route.ts`](../frontend-petshop/app/api/reviews/route.ts), [`frontend-petshop/app/api/reviews/[id]/route.ts`](../frontend-petshop/app/api/reviews/%5Bid%5D/route.ts), [`frontend-petshop/app/api/reviews/eligibility/route.ts`](../frontend-petshop/app/api/reviews/eligibility/route.ts), [`frontend-petshop/app/api/reviews/images/route.ts`](../frontend-petshop/app/api/reviews/images/route.ts), [`frontend-petshop/app/api/reviews/mine/route.ts`](../frontend-petshop/app/api/reviews/mine/route.ts).
    - Admin Relay & Revalidate: [`frontend-petshop/app/api/admin/[...path]/route.ts`](../frontend-petshop/app/api/admin/%5B...path%5D/route.ts), [`frontend-petshop/app/api/revalidate/route.ts`](../frontend-petshop/app/api/revalidate/route.ts).

**Test viết ngay:**
- [`frontend-petshop/test/bff.test.ts`](../frontend-petshop/test/bff.test.ts), [`frontend-petshop/test/bffClient.test.ts`](../frontend-petshop/test/bffClient.test.ts), [`frontend-petshop/test/privatePaths.test.ts`](../frontend-petshop/test/privatePaths.test.ts), [`frontend-petshop/test/adminPaths.test.ts`](../frontend-petshop/test/adminPaths.test.ts), [`frontend-petshop/test/revalidate.test.ts`](../frontend-petshop/test/revalidate.test.ts).

**Mốc kiểm chứng:** Đăng nhập qua `/api/auth/login` → nhận cookie `httpOnly`, JSON không chứa token; vào `/tai-khoan` khi chưa đăng nhập bị chuyển thẳng sang `/dang-nhap`.  
**Tài liệu đọc kèm:** [ADR-010](./DECISIONS.md), [ADR-029](./DECISIONS.md).

---

### Giai đoạn 9: Khung giao diện Storefront & Trang chủ
*Mục tiêu: Hoàn thiện Header, Mega Menu, Mobile Drawer, Footer, Bottom Tab Bar và Trang chủ động lấy cấu hình từ admin.*

**Thứ tự đọc / viết:**
1. **Lib giao diện trang chủ & menu:** [`frontend-petshop/lib/categoryTree.ts`](../frontend-petshop/lib/categoryTree.ts), [`frontend-petshop/lib/megaMenu.ts`](../frontend-petshop/lib/megaMenu.ts), [`frontend-petshop/lib/categoryCircles.ts`](../frontend-petshop/lib/categoryCircles.ts), [`frontend-petshop/lib/heroSlides.ts`](../frontend-petshop/lib/heroSlides.ts), [`frontend-petshop/lib/settings.ts`](../frontend-petshop/lib/settings.ts), [`frontend-petshop/lib/useMediaState.ts`](../frontend-petshop/lib/useMediaState.ts).
2. **Layout Components (`components/layout/`):** [`frontend-petshop/components/layout/navLinks.ts`](../frontend-petshop/components/layout/navLinks.ts), [`frontend-petshop/components/layout/Logo.tsx`](../frontend-petshop/components/layout/Logo.tsx), [`frontend-petshop/components/layout/AnnouncementBar.tsx`](../frontend-petshop/components/layout/AnnouncementBar.tsx), [`frontend-petshop/components/layout/MegaMenuPanel.tsx`](../frontend-petshop/components/layout/MegaMenuPanel.tsx), [`frontend-petshop/components/layout/MegaMenu.tsx`](../frontend-petshop/components/layout/MegaMenu.tsx), [`frontend-petshop/components/layout/MainNav.tsx`](../frontend-petshop/components/layout/MainNav.tsx), [`frontend-petshop/components/layout/MobileMenu.tsx`](../frontend-petshop/components/layout/MobileMenu.tsx), [`frontend-petshop/components/layout/SiteHeader.tsx`](../frontend-petshop/components/layout/SiteHeader.tsx), [`frontend-petshop/components/layout/NewsletterForm.tsx`](../frontend-petshop/components/layout/NewsletterForm.tsx), [`frontend-petshop/components/layout/CommunityBand.tsx`](../frontend-petshop/components/layout/CommunityBand.tsx), [`frontend-petshop/components/layout/SiteFooter.tsx`](../frontend-petshop/components/layout/SiteFooter.tsx), [`frontend-petshop/components/layout/BottomNav.tsx`](../frontend-petshop/components/layout/BottomNav.tsx), [`frontend-petshop/components/layout/StoreChrome.tsx`](../frontend-petshop/components/layout/StoreChrome.tsx).
3. **Home Components (`components/home/`):** [`frontend-petshop/components/home/Hero.tsx`](../frontend-petshop/components/home/Hero.tsx), [`frontend-petshop/components/home/HeroSlider.tsx`](../frontend-petshop/components/home/HeroSlider.tsx), [`frontend-petshop/components/home/CategoryScroller.tsx`](../frontend-petshop/components/home/CategoryScroller.tsx), [`frontend-petshop/components/home/CategoryRow.tsx`](../frontend-petshop/components/home/CategoryRow.tsx), [`frontend-petshop/components/home/PromoCards.tsx`](../frontend-petshop/components/home/PromoCards.tsx), [`frontend-petshop/components/home/FeaturedProducts.tsx`](../frontend-petshop/components/home/FeaturedProducts.tsx), [`frontend-petshop/components/home/FeatureStrip.tsx`](../frontend-petshop/components/home/FeatureStrip.tsx), [`frontend-petshop/components/home/LatestPosts.tsx`](../frontend-petshop/components/home/LatestPosts.tsx), [`frontend-petshop/components/home/TrustStrip.tsx`](../frontend-petshop/components/home/TrustStrip.tsx).
4. [`frontend-petshop/app/page.tsx`](../frontend-petshop/app/page.tsx) — Server Component tải song song dữ liệu trang chủ và nhúng `Organization` + `WebSite` JSON-LD.

**Test viết ngay:**
- [`frontend-petshop/test/categoryTree.test.ts`](../frontend-petshop/test/categoryTree.test.ts), [`frontend-petshop/test/megaMenu.test.ts`](../frontend-petshop/test/megaMenu.test.ts), [`frontend-petshop/test/heroSlides.test.ts`](../frontend-petshop/test/heroSlides.test.ts), [`frontend-petshop/test/settings.test.ts`](../frontend-petshop/test/settings.test.ts).

**Mốc kiểm chứng:** Mở `/` ở 320 / 360 / 390 / 768 / 1024px — không cuộn ngang, menu mobile & mega menu mượt, đúng 1 `<h1>`.  
**Tài liệu đọc kèm:** [HERO_BANNER.md](./features/HERO_BANNER.md), [ADR-014](./DECISIONS.md), [ADR-016](./DECISIONS.md).

---

### Giai đoạn 10: Luồng mua sắm Public hoàn chỉnh (Catalog → Giỏ → Checkout → Tài khoản)
*Mục tiêu: Khách duyệt danh mục, tìm kiếm, xem chi tiết sản phẩm + biến thể + mua kèm + đánh giá, đăng ký/đăng nhập, thêm giỏ, đặt COD/Chuyển khoản và theo dõi đơn.*

**Thứ tự đọc / viết:**
1. **Lib tính năng:** [`frontend-petshop/lib/catalogParams.ts`](../frontend-petshop/lib/catalogParams.ts), [`frontend-petshop/lib/bundle.ts`](../frontend-petshop/lib/bundle.ts), [`frontend-petshop/lib/cart.ts`](../frontend-petshop/lib/cart.ts), [`frontend-petshop/lib/orders.ts`](../frontend-petshop/lib/orders.ts), [`frontend-petshop/lib/reviews.ts`](../frontend-petshop/lib/reviews.ts), [`frontend-petshop/lib/imageShrink.ts`](../frontend-petshop/lib/imageShrink.ts).
2. **Auth Forms & Pages:**
   - Components: [`frontend-petshop/components/auth/LoginForm.tsx`](../frontend-petshop/components/auth/LoginForm.tsx), [`frontend-petshop/components/auth/RegisterForm.tsx`](../frontend-petshop/components/auth/RegisterForm.tsx), [`frontend-petshop/components/auth/ForgotPasswordForm.tsx`](../frontend-petshop/components/auth/ForgotPasswordForm.tsx), [`frontend-petshop/components/auth/ResetPasswordForm.tsx`](../frontend-petshop/components/auth/ResetPasswordForm.tsx).
   - Pages: [`frontend-petshop/app/dang-nhap/page.tsx`](../frontend-petshop/app/dang-nhap/page.tsx), [`frontend-petshop/app/dang-ky/page.tsx`](../frontend-petshop/app/dang-ky/page.tsx), [`frontend-petshop/app/quen-mat-khau/page.tsx`](../frontend-petshop/app/quen-mat-khau/page.tsx), [`frontend-petshop/app/dat-lai-mat-khau/page.tsx`](../frontend-petshop/app/dat-lai-mat-khau/page.tsx).
3. **Cart Context & Pages:**
   - [`frontend-petshop/components/cart/CartProvider.tsx`](../frontend-petshop/components/cart/CartProvider.tsx) — xem [`reload (L85)`](../frontend-petshop/components/cart/CartProvider.tsx#L85) (bỏ qua response về muộn) và [`addItems (L125)`](../frontend-petshop/components/cart/CartProvider.tsx#L125) (thêm combo chỉ tải lại giỏ 1 lần cuối).
   - Components & Page: [`frontend-petshop/components/cart/CartLink.tsx`](../frontend-petshop/components/cart/CartLink.tsx), [`frontend-petshop/components/cart/AccountControl.tsx`](../frontend-petshop/components/cart/AccountControl.tsx), [`frontend-petshop/components/cart/AddToCart.tsx`](../frontend-petshop/components/cart/AddToCart.tsx), [`frontend-petshop/components/cart/CartLineItem.tsx`](../frontend-petshop/components/cart/CartLineItem.tsx), [`frontend-petshop/components/cart/CartView.tsx`](../frontend-petshop/components/cart/CartView.tsx), [`frontend-petshop/app/gio-hang/page.tsx`](../frontend-petshop/app/gio-hang/page.tsx).
4. **Catalog, Search, Product Detail & Reviews:**
   - Search & Product components: [`frontend-petshop/components/search/SearchForm.tsx`](../frontend-petshop/components/search/SearchForm.tsx), [`frontend-petshop/components/product/CardAction.tsx`](../frontend-petshop/components/product/CardAction.tsx), [`frontend-petshop/components/product/ProductCard.tsx`](../frontend-petshop/components/product/ProductCard.tsx), [`frontend-petshop/components/product/ProductGrid.tsx`](../frontend-petshop/components/product/ProductGrid.tsx), [`frontend-petshop/components/product/SortLinks.tsx`](../frontend-petshop/components/product/SortLinks.tsx), [`frontend-petshop/components/product/ProductGallery.tsx`](../frontend-petshop/components/product/ProductGallery.tsx), [`frontend-petshop/components/product/VariantPicker.tsx`](../frontend-petshop/components/product/VariantPicker.tsx), [`frontend-petshop/components/product/SpecTable.tsx`](../frontend-petshop/components/product/SpecTable.tsx), [`frontend-petshop/components/product/BuyingPromises.tsx`](../frontend-petshop/components/product/BuyingPromises.tsx), [`frontend-petshop/components/product/FrequentlyBought.tsx`](../frontend-petshop/components/product/FrequentlyBought.tsx).
   - Reviews components: [`frontend-petshop/components/reviews/Stars.tsx`](../frontend-petshop/components/reviews/Stars.tsx), [`frontend-petshop/components/reviews/ReviewItem.tsx`](../frontend-petshop/components/reviews/ReviewItem.tsx), [`frontend-petshop/components/reviews/ReviewList.tsx`](../frontend-petshop/components/reviews/ReviewList.tsx), [`frontend-petshop/components/reviews/ReviewForm.tsx`](../frontend-petshop/components/reviews/ReviewForm.tsx), [`frontend-petshop/components/reviews/WriteReview.tsx`](../frontend-petshop/components/reviews/WriteReview.tsx), [`frontend-petshop/components/reviews/ReviewSection.tsx`](../frontend-petshop/components/reviews/ReviewSection.tsx).
   - Pages: [`frontend-petshop/app/san-pham/page.tsx`](../frontend-petshop/app/san-pham/page.tsx), [`frontend-petshop/app/san-pham/[slug]/page.tsx`](../frontend-petshop/app/san-pham/%5Bslug%5D/page.tsx) (xem [`ProductPage (L81)`](../frontend-petshop/app/san-pham/%5Bslug%5D/page.tsx#L81)), [`frontend-petshop/app/danh-muc/[slug]/page.tsx`](../frontend-petshop/app/danh-muc/%5Bslug%5D/page.tsx), [`frontend-petshop/app/tim-kiem/page.tsx`](../frontend-petshop/app/tim-kiem/page.tsx).
5. **Checkout, Orders & Account:**
   - Order & Account components: [`frontend-petshop/components/orders/useBff.ts`](../frontend-petshop/components/orders/useBff.ts), [`frontend-petshop/components/orders/SignInRedirect.tsx`](../frontend-petshop/components/orders/SignInRedirect.tsx), [`frontend-petshop/components/orders/OrderStatusBadge.tsx`](../frontend-petshop/components/orders/OrderStatusBadge.tsx), [`frontend-petshop/components/orders/OrderItems.tsx`](../frontend-petshop/components/orders/OrderItems.tsx), [`frontend-petshop/components/orders/BankTransferBox.tsx`](../frontend-petshop/components/orders/BankTransferBox.tsx), [`frontend-petshop/components/orders/OrderDetailView.tsx`](../frontend-petshop/components/orders/OrderDetailView.tsx), [`frontend-petshop/components/checkout/CheckoutView.tsx`](../frontend-petshop/components/checkout/CheckoutView.tsx), [`frontend-petshop/components/account/AccountView.tsx`](../frontend-petshop/components/account/AccountView.tsx).
   - Pages: [`frontend-petshop/app/dat-hang/page.tsx`](../frontend-petshop/app/dat-hang/page.tsx), [`frontend-petshop/app/tai-khoan/page.tsx`](../frontend-petshop/app/tai-khoan/page.tsx), [`frontend-petshop/app/tai-khoan/don-hang/[code]/page.tsx`](../frontend-petshop/app/tai-khoan/don-hang/%5Bcode%5D/page.tsx).

**Test viết ngay:**
- [`frontend-petshop/test/catalogParams.test.ts`](../frontend-petshop/test/catalogParams.test.ts), [`frontend-petshop/test/catalog.seo.test.ts`](../frontend-petshop/test/catalog.seo.test.ts), [`frontend-petshop/test/bundle.test.ts`](../frontend-petshop/test/bundle.test.ts), [`frontend-petshop/test/cart.test.ts`](../frontend-petshop/test/cart.test.ts), [`frontend-petshop/test/authCart.test.ts`](../frontend-petshop/test/authCart.test.ts), [`frontend-petshop/test/checkoutView.test.ts`](../frontend-petshop/test/checkoutView.test.ts), [`frontend-petshop/test/orders.test.ts`](../frontend-petshop/test/orders.test.ts), [`frontend-petshop/test/reviews.test.ts`](../frontend-petshop/test/reviews.test.ts), [`frontend-petshop/test/reviewForm.test.ts`](../frontend-petshop/test/reviewForm.test.ts), [`frontend-petshop/test/imageShrink.test.ts`](../frontend-petshop/test/imageShrink.test.ts), [`frontend-petshop/test/lateAnswers.test.ts`](../frontend-petshop/test/lateAnswers.test.ts), [`frontend-petshop/test/fewerRequests.test.ts`](../frontend-petshop/test/fewerRequests.test.ts).

**Mốc kiểm chứng:** Chạy đủ luồng ở 360px & desktop: đăng ký → xem danh mục → chọn biến thể → thêm combo "Thường mua kèm" → giỏ → đặt COD & Chuyển khoản → xem đơn ở `/tai-khoan` → đánh giá đơn hoàn tất.  
**Tài liệu đọc kèm:** [ADR-009](./DECISIONS.md), [ADR-012](./DECISIONS.md), [ADR-026](./DECISIONS.md), [ADR-027](./DECISIONS.md).

---

### Giai đoạn 11: Các trang Nội dung & Chuyển đổi Public (Blog, Gallery, Báo giá, Liên hệ, Chính sách, Bản tin)
*Mục tiêu: Hoàn thiện toàn bộ nội dung SEO/AEO/GEO và các kênh chuyển đổi khách hàng.*

**Thứ tự đọc / viết:**
1. **Blog:** [`frontend-petshop/lib/blog.ts`](../frontend-petshop/lib/blog.ts), [`frontend-petshop/components/blog/TopicBadge.tsx`](../frontend-petshop/components/blog/TopicBadge.tsx), [`frontend-petshop/components/blog/TopicChips.tsx`](../frontend-petshop/components/blog/TopicChips.tsx), [`frontend-petshop/components/blog/PostMeta.tsx`](../frontend-petshop/components/blog/PostMeta.tsx), [`frontend-petshop/components/blog/FeaturedPost.tsx`](../frontend-petshop/components/blog/FeaturedPost.tsx), [`frontend-petshop/components/blog/PostCard.tsx`](../frontend-petshop/components/blog/PostCard.tsx), [`frontend-petshop/components/blog/TableOfContents.tsx`](../frontend-petshop/components/blog/TableOfContents.tsx), [`frontend-petshop/components/blog/RelatedProducts.tsx`](../frontend-petshop/components/blog/RelatedProducts.tsx), [`frontend-petshop/app/blog/layout.tsx`](../frontend-petshop/app/blog/layout.tsx), [`frontend-petshop/app/blog/page.tsx`](../frontend-petshop/app/blog/page.tsx), [`frontend-petshop/app/blog/[slug]/page.tsx`](../frontend-petshop/app/blog/%5Bslug%5D/page.tsx).
2. **Gallery:** [`frontend-petshop/components/gallery/GalleryGrid.tsx`](../frontend-petshop/components/gallery/GalleryGrid.tsx), [`frontend-petshop/app/gallery/layout.tsx`](../frontend-petshop/app/gallery/layout.tsx), [`frontend-petshop/app/gallery/page.tsx`](../frontend-petshop/app/gallery/page.tsx).
3. **Tư vấn báo giá:** [`frontend-petshop/lib/quoteList.ts`](../frontend-petshop/lib/quoteList.ts), [`frontend-petshop/components/quote/AskQuoteButton.tsx`](../frontend-petshop/components/quote/AskQuoteButton.tsx), [`frontend-petshop/components/quote/QuoteView.tsx`](../frontend-petshop/components/quote/QuoteView.tsx), [`frontend-petshop/app/tu-van-bao-gia/page.tsx`](../frontend-petshop/app/tu-van-bao-gia/page.tsx).
4. **Liên hệ, Giới thiệu & Chính sách:** [`frontend-petshop/components/contact/ContactForm.tsx`](../frontend-petshop/components/contact/ContactForm.tsx), [`frontend-petshop/components/content/ContentPageView.tsx`](../frontend-petshop/components/content/ContentPageView.tsx), [`frontend-petshop/app/lien-he/page.tsx`](../frontend-petshop/app/lien-he/page.tsx), [`frontend-petshop/app/gioi-thieu/page.tsx`](../frontend-petshop/app/gioi-thieu/page.tsx), [`frontend-petshop/app/chinh-sach/[slug]/page.tsx`](../frontend-petshop/app/chinh-sach/%5Bslug%5D/page.tsx).
5. **Xác nhận & Huỷ nhận bản tin:** [`frontend-petshop/lib/newsletter.ts`](../frontend-petshop/lib/newsletter.ts), [`frontend-petshop/components/newsletter/ConfirmSubscription.tsx`](../frontend-petshop/components/newsletter/ConfirmSubscription.tsx), [`frontend-petshop/components/newsletter/UnsubscribeButton.tsx`](../frontend-petshop/components/newsletter/UnsubscribeButton.tsx), [`frontend-petshop/app/xac-nhan-dang-ky/page.tsx`](../frontend-petshop/app/xac-nhan-dang-ky/page.tsx), [`frontend-petshop/app/huy-dang-ky/page.tsx`](../frontend-petshop/app/huy-dang-ky/page.tsx).

**Test viết ngay:**
- [`frontend-petshop/test/blog.test.ts`](../frontend-petshop/test/blog.test.ts), [`frontend-petshop/test/blog.seo.test.ts`](../frontend-petshop/test/blog.seo.test.ts), [`frontend-petshop/test/quoteList.test.ts`](../frontend-petshop/test/quoteList.test.ts), [`frontend-petshop/test/contactForm.test.ts`](../frontend-petshop/test/contactForm.test.ts), [`frontend-petshop/test/newsletter.test.ts`](../frontend-petshop/test/newsletter.test.ts).

**Mốc kiểm chứng:** Đọc bài viết có mục lục + `BlogPosting` JSON-LD; mở lightbox gallery; gửi yêu cầu báo giá; đăng ký → xác nhận → hủy nhận bản tin.  
**Tài liệu đọc kèm:** [ADR-013](./DECISIONS.md), [ADR-015](./DECISIONS.md), [ADR-021](./DECISIONS.md).

---

### Giai đoạn 12: Cổng quản trị Admin Portal (`/admin/*`)
*Mục tiêu: Xây toàn bộ công cụ vận hành shop cho chủ cửa hàng — dùng chung phiên BFF `httpOnly` qua `/api/admin/*`, responsive mobile/desktop, tự động `revalidateTag` sau khi lưu.*

**12A. Khung Admin, Auth, Upload & Trình soạn thảo Tiptap**
1. [`frontend-petshop/lib/adminAuth.ts`](../frontend-petshop/lib/adminAuth.ts) (xem [`authFetch (L78)`](../frontend-petshop/lib/adminAuth.ts#L78)), [`frontend-petshop/lib/adminRevalidate.ts`](../frontend-petshop/lib/adminRevalidate.ts), [`frontend-petshop/lib/adminUpload.ts`](../frontend-petshop/lib/adminUpload.ts), [`frontend-petshop/lib/adminNav.ts`](../frontend-petshop/lib/adminNav.ts), [`frontend-petshop/lib/richText.ts`](../frontend-petshop/lib/richText.ts).
2. [`frontend-petshop/components/admin/AdminTabs.tsx`](../frontend-petshop/components/admin/AdminTabs.tsx), [`frontend-petshop/components/admin/ImageUploadField.tsx`](../frontend-petshop/components/admin/ImageUploadField.tsx).
3. [`frontend-petshop/components/admin/shell/AdminNavList.tsx`](../frontend-petshop/components/admin/shell/AdminNavList.tsx), [`frontend-petshop/components/admin/shell/AdminShell.tsx`](../frontend-petshop/components/admin/shell/AdminShell.tsx) (xem [`AdminShell (L21)`](../frontend-petshop/components/admin/shell/AdminShell.tsx#L21)).
4. [`frontend-petshop/components/admin/editor/EditorToolbar.tsx`](../frontend-petshop/components/admin/editor/EditorToolbar.tsx), [`frontend-petshop/components/admin/editor/InsertPanels.tsx`](../frontend-petshop/components/admin/editor/InsertPanels.tsx), [`frontend-petshop/components/admin/editor/RichTextEditor.tsx`](../frontend-petshop/components/admin/editor/RichTextEditor.tsx).
5. [`frontend-petshop/app/admin/layout.tsx`](../frontend-petshop/app/admin/layout.tsx), [`frontend-petshop/app/admin/error.tsx`](../frontend-petshop/app/admin/error.tsx), [`frontend-petshop/app/admin/login/page.tsx`](../frontend-petshop/app/admin/login/page.tsx).

**12B. Tổng quan & Vận hành Đơn hàng / Báo giá / Liên hệ / Đánh giá**
1. **Tổng quan:** [`frontend-petshop/lib/adminDashboard.ts`](../frontend-petshop/lib/adminDashboard.ts), [`frontend-petshop/components/admin/dashboard/StatCard.tsx`](../frontend-petshop/components/admin/dashboard/StatCard.tsx), [`frontend-petshop/components/admin/dashboard/Dashboard.tsx`](../frontend-petshop/components/admin/dashboard/Dashboard.tsx), [`frontend-petshop/app/admin/page.tsx`](../frontend-petshop/app/admin/page.tsx).
2. **Đơn hàng:** [`frontend-petshop/lib/adminOrders.ts`](../frontend-petshop/lib/adminOrders.ts), [`frontend-petshop/components/admin/orders/OrdersFilters.tsx`](../frontend-petshop/components/admin/orders/OrdersFilters.tsx), [`frontend-petshop/components/admin/orders/OrdersList.tsx`](../frontend-petshop/components/admin/orders/OrdersList.tsx), [`frontend-petshop/components/admin/orders/OrderDetail.tsx`](../frontend-petshop/components/admin/orders/OrderDetail.tsx), [`frontend-petshop/components/admin/orders/OrdersManager.tsx`](../frontend-petshop/components/admin/orders/OrdersManager.tsx), [`frontend-petshop/app/admin/don-hang/page.tsx`](../frontend-petshop/app/admin/don-hang/page.tsx).
3. **Báo giá:** [`frontend-petshop/lib/adminQuotes.ts`](../frontend-petshop/lib/adminQuotes.ts), [`frontend-petshop/components/admin/quotes/CloseQuoteDialog.tsx`](../frontend-petshop/components/admin/quotes/CloseQuoteDialog.tsx), [`frontend-petshop/components/admin/quotes/QuoteCard.tsx`](../frontend-petshop/components/admin/quotes/QuoteCard.tsx), [`frontend-petshop/components/admin/quotes/QuotesManager.tsx`](../frontend-petshop/components/admin/quotes/QuotesManager.tsx), [`frontend-petshop/app/admin/bao-gia/page.tsx`](../frontend-petshop/app/admin/bao-gia/page.tsx).
4. **Liên hệ:** [`frontend-petshop/lib/adminContacts.ts`](../frontend-petshop/lib/adminContacts.ts), [`frontend-petshop/components/admin/contacts/ContactCard.tsx`](../frontend-petshop/components/admin/contacts/ContactCard.tsx), [`frontend-petshop/components/admin/contacts/ContactsManager.tsx`](../frontend-petshop/components/admin/contacts/ContactsManager.tsx), [`frontend-petshop/app/admin/lien-he/page.tsx`](../frontend-petshop/app/admin/lien-he/page.tsx).
5. **Đánh giá:** [`frontend-petshop/lib/adminReviews.ts`](../frontend-petshop/lib/adminReviews.ts), [`frontend-petshop/components/admin/reviews/ReviewModerationCard.tsx`](../frontend-petshop/components/admin/reviews/ReviewModerationCard.tsx), [`frontend-petshop/components/admin/reviews/ReviewsManager.tsx`](../frontend-petshop/components/admin/reviews/ReviewsManager.tsx), [`frontend-petshop/app/admin/danh-gia/page.tsx`](../frontend-petshop/app/admin/danh-gia/page.tsx).

**12C. Quản trị Catalog (Danh mục & Sản phẩm + Sổ kho)**
1. **Danh mục:** [`frontend-petshop/lib/adminCategories.ts`](../frontend-petshop/lib/adminCategories.ts), [`frontend-petshop/components/admin/categories/adminCategoryApi.ts`](../frontend-petshop/components/admin/categories/adminCategoryApi.ts), [`frontend-petshop/components/admin/categories/AttributeEditor.tsx`](../frontend-petshop/components/admin/categories/AttributeEditor.tsx), [`frontend-petshop/components/admin/categories/CategoryRows.tsx`](../frontend-petshop/components/admin/categories/CategoryRows.tsx), [`frontend-petshop/components/admin/categories/CategoryEditor.tsx`](../frontend-petshop/components/admin/categories/CategoryEditor.tsx), [`frontend-petshop/components/admin/categories/CategoryManager.tsx`](../frontend-petshop/components/admin/categories/CategoryManager.tsx), [`frontend-petshop/app/admin/danh-muc/page.tsx`](../frontend-petshop/app/admin/danh-muc/page.tsx).
2. **Sản phẩm & Sổ kho:**
   - Lib & API helpers: [`frontend-petshop/lib/adminProducts.ts`](../frontend-petshop/lib/adminProducts.ts), [`frontend-petshop/lib/adminStock.ts`](../frontend-petshop/lib/adminStock.ts), [`frontend-petshop/lib/productTemplates.ts`](../frontend-petshop/lib/productTemplates.ts), [`frontend-petshop/components/admin/products/productApi.ts`](../frontend-petshop/components/admin/products/productApi.ts), [`frontend-petshop/components/admin/products/productSave.ts`](../frontend-petshop/components/admin/products/productSave.ts), [`frontend-petshop/components/admin/products/useCategoryData.ts`](../frontend-petshop/components/admin/products/useCategoryData.ts).
   - Form & Sổ kho components: [`frontend-petshop/components/admin/products/AttributeFields.tsx`](../frontend-petshop/components/admin/products/AttributeFields.tsx), [`frontend-petshop/components/admin/products/MarkdownField.tsx`](../frontend-petshop/components/admin/products/MarkdownField.tsx), [`frontend-petshop/components/admin/products/ImageList.tsx`](../frontend-petshop/components/admin/products/ImageList.tsx), [`frontend-petshop/components/admin/products/StockHistory.tsx`](../frontend-petshop/components/admin/products/StockHistory.tsx), [`frontend-petshop/components/admin/products/StockDialog.tsx`](../frontend-petshop/components/admin/products/StockDialog.tsx), [`frontend-petshop/components/admin/products/VariantRows.tsx`](../frontend-petshop/components/admin/products/VariantRows.tsx), [`frontend-petshop/components/admin/products/RelatedPicker.tsx`](../frontend-petshop/components/admin/products/RelatedPicker.tsx), [`frontend-petshop/components/admin/products/ProductSidebar.tsx`](../frontend-petshop/components/admin/products/ProductSidebar.tsx), [`frontend-petshop/components/admin/products/ProductForm.tsx`](../frontend-petshop/components/admin/products/ProductForm.tsx), [`frontend-petshop/components/admin/products/ProductCreate.tsx`](../frontend-petshop/components/admin/products/ProductCreate.tsx), [`frontend-petshop/components/admin/products/ProductEditor.tsx`](../frontend-petshop/components/admin/products/ProductEditor.tsx).
   - Danh sách & Pages: [`frontend-petshop/components/admin/products/ProductsFilters.tsx`](../frontend-petshop/components/admin/products/ProductsFilters.tsx), [`frontend-petshop/components/admin/products/ProductsList.tsx`](../frontend-petshop/components/admin/products/ProductsList.tsx), [`frontend-petshop/components/admin/products/ProductsManager.tsx`](../frontend-petshop/components/admin/products/ProductsManager.tsx), [`frontend-petshop/app/admin/san-pham/page.tsx`](../frontend-petshop/app/admin/san-pham/page.tsx), [`frontend-petshop/app/admin/san-pham/moi/page.tsx`](../frontend-petshop/app/admin/san-pham/moi/page.tsx), [`frontend-petshop/app/admin/san-pham/[id]/page.tsx`](../frontend-petshop/app/admin/san-pham/%5Bid%5D/page.tsx).

**12D. Quản trị Nội dung CMS, Bản tin & Cấu hình Shop**
1. **Bài viết:** [`frontend-petshop/lib/adminPosts.ts`](../frontend-petshop/lib/adminPosts.ts), [`frontend-petshop/components/admin/posts/PostCard.tsx`](../frontend-petshop/components/admin/posts/PostCard.tsx), [`frontend-petshop/components/admin/posts/PostFields.tsx`](../frontend-petshop/components/admin/posts/PostFields.tsx), [`frontend-petshop/components/admin/posts/PostForm.tsx`](../frontend-petshop/components/admin/posts/PostForm.tsx), [`frontend-petshop/components/admin/posts/PostsManager.tsx`](../frontend-petshop/components/admin/posts/PostsManager.tsx), [`frontend-petshop/app/admin/posts/page.tsx`](../frontend-petshop/app/admin/posts/page.tsx), [`frontend-petshop/app/admin/posts/moi/page.tsx`](../frontend-petshop/app/admin/posts/moi/page.tsx), [`frontend-petshop/app/admin/posts/new/page.tsx`](../frontend-petshop/app/admin/posts/new/page.tsx), [`frontend-petshop/app/admin/posts/[id]/page.tsx`](../frontend-petshop/app/admin/posts/%5Bid%5D/page.tsx).
2. **Thư viện ảnh:** [`frontend-petshop/lib/adminGallery.ts`](../frontend-petshop/lib/adminGallery.ts), [`frontend-petshop/components/admin/gallery/GalleryCard.tsx`](../frontend-petshop/components/admin/gallery/GalleryCard.tsx), [`frontend-petshop/components/admin/gallery/GalleryForm.tsx`](../frontend-petshop/components/admin/gallery/GalleryForm.tsx), [`frontend-petshop/components/admin/gallery/GalleryManager.tsx`](../frontend-petshop/components/admin/gallery/GalleryManager.tsx), [`frontend-petshop/app/admin/gallery/page.tsx`](../frontend-petshop/app/admin/gallery/page.tsx), [`frontend-petshop/app/admin/gallery/moi/page.tsx`](../frontend-petshop/app/admin/gallery/moi/page.tsx), [`frontend-petshop/app/admin/gallery/new/page.tsx`](../frontend-petshop/app/admin/gallery/new/page.tsx), [`frontend-petshop/app/admin/gallery/[id]/page.tsx`](../frontend-petshop/app/admin/gallery/%5Bid%5D/page.tsx).
3. **Bản tin & Subscribers:** [`frontend-petshop/lib/adminNewsletter.ts`](../frontend-petshop/lib/adminNewsletter.ts), [`frontend-petshop/components/admin/newsletter/SubscriberCard.tsx`](../frontend-petshop/components/admin/newsletter/SubscriberCard.tsx), [`frontend-petshop/components/admin/newsletter/SubscribersManager.tsx`](../frontend-petshop/components/admin/newsletter/SubscribersManager.tsx), [`frontend-petshop/components/admin/newsletter/FeaturedPicker.tsx`](../frontend-petshop/components/admin/newsletter/FeaturedPicker.tsx), [`frontend-petshop/components/admin/newsletter/CampaignFields.tsx`](../frontend-petshop/components/admin/newsletter/CampaignFields.tsx), [`frontend-petshop/components/admin/newsletter/CampaignForm.tsx`](../frontend-petshop/components/admin/newsletter/CampaignForm.tsx), [`frontend-petshop/components/admin/newsletter/CampaignCard.tsx`](../frontend-petshop/components/admin/newsletter/CampaignCard.tsx), [`frontend-petshop/components/admin/newsletter/CampaignReport.tsx`](../frontend-petshop/components/admin/newsletter/CampaignReport.tsx), [`frontend-petshop/components/admin/newsletter/CampaignScreen.tsx`](../frontend-petshop/components/admin/newsletter/CampaignScreen.tsx), [`frontend-petshop/components/admin/newsletter/CampaignsManager.tsx`](../frontend-petshop/components/admin/newsletter/CampaignsManager.tsx), [`frontend-petshop/app/admin/dang-ky-nhan-tin/page.tsx`](../frontend-petshop/app/admin/dang-ky-nhan-tin/page.tsx), [`frontend-petshop/app/admin/ban-tin/page.tsx`](../frontend-petshop/app/admin/ban-tin/page.tsx), [`frontend-petshop/app/admin/ban-tin/moi/page.tsx`](../frontend-petshop/app/admin/ban-tin/moi/page.tsx), [`frontend-petshop/app/admin/ban-tin/[id]/page.tsx`](../frontend-petshop/app/admin/ban-tin/%5Bid%5D/page.tsx).
4. **Cấu hình Shop:** [`frontend-petshop/lib/adminSettings.ts`](../frontend-petshop/lib/adminSettings.ts), [`frontend-petshop/components/admin/settings/Section.tsx`](../frontend-petshop/components/admin/settings/Section.tsx), [`frontend-petshop/components/admin/settings/ImageField.tsx`](../frontend-petshop/components/admin/settings/ImageField.tsx), [`frontend-petshop/components/admin/settings/HeroSlideFields.tsx`](../frontend-petshop/components/admin/settings/HeroSlideFields.tsx), [`frontend-petshop/components/admin/settings/PromoFields.tsx`](../frontend-petshop/components/admin/settings/PromoFields.tsx), [`frontend-petshop/components/admin/settings/CircleFields.tsx`](../frontend-petshop/components/admin/settings/CircleFields.tsx), [`frontend-petshop/components/admin/settings/MegaMenuFields.tsx`](../frontend-petshop/components/admin/settings/MegaMenuFields.tsx), [`frontend-petshop/components/admin/settings/SettingsEditor.tsx`](../frontend-petshop/components/admin/settings/SettingsEditor.tsx), [`frontend-petshop/app/admin/cau-hinh/page.tsx`](../frontend-petshop/app/admin/cau-hinh/page.tsx).

**Test viết ngay:**
- [`frontend-petshop/test/adminAuth.test.ts`](../frontend-petshop/test/adminAuth.test.ts), [`frontend-petshop/test/adminNav.test.ts`](../frontend-petshop/test/adminNav.test.ts), [`frontend-petshop/test/adminUpload.test.ts`](../frontend-petshop/test/adminUpload.test.ts), [`frontend-petshop/test/richText.test.ts`](../frontend-petshop/test/richText.test.ts), [`frontend-petshop/test/productTemplates.test.ts`](../frontend-petshop/test/productTemplates.test.ts), [`frontend-petshop/test/adminDashboard.test.ts`](../frontend-petshop/test/adminDashboard.test.ts), [`frontend-petshop/test/adminOrders.test.ts`](../frontend-petshop/test/adminOrders.test.ts), [`frontend-petshop/test/adminQuotes.test.ts`](../frontend-petshop/test/adminQuotes.test.ts), [`frontend-petshop/test/adminContacts.test.ts`](../frontend-petshop/test/adminContacts.test.ts), [`frontend-petshop/test/adminReviews.test.ts`](../frontend-petshop/test/adminReviews.test.ts), [`frontend-petshop/test/adminCategories.test.ts`](../frontend-petshop/test/adminCategories.test.ts), [`frontend-petshop/test/adminProducts.test.ts`](../frontend-petshop/test/adminProducts.test.ts), [`frontend-petshop/test/adminSave.test.ts`](../frontend-petshop/test/adminSave.test.ts), [`frontend-petshop/test/adminStock.test.ts`](../frontend-petshop/test/adminStock.test.ts), [`frontend-petshop/test/adminPosts.test.ts`](../frontend-petshop/test/adminPosts.test.ts), [`frontend-petshop/test/adminGallery.test.ts`](../frontend-petshop/test/adminGallery.test.ts), [`frontend-petshop/test/adminNewsletter.test.ts`](../frontend-petshop/test/adminNewsletter.test.ts), [`frontend-petshop/test/adminSettings.test.ts`](../frontend-petshop/test/adminSettings.test.ts).

**Mốc kiểm chứng:** Khách thường bị chặn khỏi `/admin`; đăng nhập admin quản lý sản phẩm (tạo/sửa/kho/ảnh/mua kèm), duyệt đơn, duyệt đánh giá, đăng bài Tiptap và thấy cập nhật ngay trên storefront qua `/api/revalidate`.  
**Tài liệu đọc kèm:** Tập `05`, `06`, `07`, `08`, `09` trong [docs/system-flows/README.md](./system-flows/README.md), [ADR-024](./DECISIONS.md), [ADR-025](./DECISIONS.md), [ADR-029](./DECISIONS.md).

---

### Giai đoạn 13: CI/CD, Hardening & Checklist lên Production
*Mục tiêu: Mọi commit đều được kiểm chứng tự động và đủ chuẩn vận hành thực tế.*

**Thứ tự đọc / viết:**
1. [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) — 3 job song song trên mỗi push/PR:
   - `backend`: `prisma generate` → `typecheck` → `npm test` → `npm run test:db` (Testcontainers).
   - `frontend`: `next typegen` → `typecheck` → `lint` → `npm test`.
   - `build`: PostgreSQL 15 + migrate + seed cây danh mục + chạy backend thật → `next build`.
2. Checklist bảo mật, SEO & Mobile:
   - [docs/seo/seo-mobile-checklist.md](./seo/seo-mobile-checklist.md)
   - [docs/seo/seo_geo_checklist.md](./seo/seo_geo_checklist.md)
   - [docs/DECISIONS.md](./DECISIONS.md) (ADR-001 đến ADR-034)
   - [`.claude/rules/seo.md`](../.claude/rules/seo.md) và [`.claude/rules/mobile-ui.md`](../.claude/rules/mobile-ui.md)

**Mốc kiểm chứng cuối cùng toàn dự án:**
```bash
# Backend
cd backend
npm run typecheck
npm test
npm run test:db

# Frontend (khi backend đang chạy ở cổng 4000)
cd frontend-petshop
npm run typecheck
npm run lint
npm test
npm run build && npm start
```

---

## Tóm tắt nhanh: Thứ tự học / viết rút gọn (Cheat Sheet)

| Tuần / Nhịp | Phần cần hoàn thành | Sản phẩm chạy được |
|---|---|---|
| **Nhịp 1** | Giai đoạn 0 + 1 + 2 | PostgreSQL + Express chạy được, có Auth JWT + Refresh Rotation + Test nền tảng |
| **Nhịp 2** | Giai đoạn 3 + 4 | Cây danh mục 3 tầng + Upload Cloudinary + Catalog sản phẩm + Sổ kho Inventory Ledger |
| **Nhịp 3** | Giai đoạn 5 | Giỏ hàng + Đặt hàng COD/CK chống race + Idempotency + Worker hủy đơn quá hạn |
| **Nhịp 4** | Giai đoạn 7 + 8 + 9 | Next.js + BFF cookie `httpOnly` + SEO/Security Headers + Trang chủ & Mega Menu |
| **Nhịp 5** | Giai đoạn 10 | Full luồng khách mua hàng từ xem sản phẩm đến đặt đơn & quản lý tài khoản |
| **Nhịp 6** | Giai đoạn 6 + 11 | Blog, Gallery, Báo giá, Liên hệ, Chính sách, Đánh giá người mua thật, Bản tin email |
| **Nhịp 7** | Giai đoạn 12 + 13 | Toàn bộ `/admin/*` + Tiptap + CI/CD + Lighthouse & Mobile audit |
