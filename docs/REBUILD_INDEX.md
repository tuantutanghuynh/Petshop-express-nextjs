# BẢN ĐỒ ĐỌC & VIẾT LẠI DỰ ÁN TỪ ĐẦU (REBUILD MASTER INDEX)

> **Dự án:** Woofle & Meowcaron — Siêu thị của chó mèo (Express 5 + Next.js 16 + PostgreSQL 15 / Prisma 7)  
> **Quy mô mã nguồn:** 526 file TypeScript/TSX (95 backend source · 84 backend test · 291 frontend source · 56 frontend test) + Prisma Schema (25 model / enum, 20 migration) + CI GitHub Actions.  
> **Mục tiêu tài liệu:** Chỉ ra **đúng thứ tự ĐỌC để hiểu** và **đúng thứ tự VIẾT LẠI TỪ 0** theo chiều phụ thuộc (file nền viết trước, file gọi nó viết sau), kèm bài test và mốc kiểm chứng cho từng giai đoạn.

---

## Cách dùng tài liệu này

1. **Nếu bạn muốn đọc lại để hiểu toàn bộ dự án:** đi lần lượt từ **Giai đoạn 0 → Giai đoạn 13**, mở từng file theo đúng số thứ tự. Mọi file hiện đã có chú thích tiếng Việt dễ hiểu.
2. **Nếu bạn muốn tự tay viết lại dự án từ đầu:** hoàn thành xong trọn vẹn từng giai đoạn (viết code → viết test của giai đoạn đó → chạy đạt **Mốc kiểm chứng**) rồi mới sang giai đoạn kế tiếp. Tuyệt đối không nhảy cóc sang Frontend khi lõi Backend của tính năng chưa chạy qua test.
3. **Nếu muốn dựng nhanh bản MVP bán hàng lõi trước:** làm **Giai đoạn 0 → 5** (Backend lõi) và **Giai đoạn 7 → 10** (Frontend lõi), sau đó mới bổ sung Giai đoạn 6, 11, 12, 13.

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
1. `backend/package.json`, `backend/tsconfig.json`, `backend/.env.example` — khai báo dependency, TypeScript strict (CommonJS + `tsx`), danh sách biến môi trường mẫu.
2. `backend/docker-compose.yml` — dựng PostgreSQL 15 local trên cổng `5434`.
3. `backend/prisma.config.ts` — cấu hình Prisma 7 đọc `DATABASE_URL` và `DIRECT_URL`.
4. `backend/prisma/schema.prisma` — đọc theo từng cụm model (khi viết lại từ đầu, chỉ cần thêm từng cụm theo giai đoạn thay vì viết 1 lần cả 25 model):
   - Cụm Auth: `User`, `RefreshToken`, `PasswordResetToken`.
   - Cụm Catalog: `Category`, `CategorySlugRedirect`, `CategoryAttribute`, `Product`, `ProductSlugRedirect`, `ProductRelated`, `ProductVariant`, `ProductImage`.
   - Cụm Thương mại & Kho: `Cart`, `CartItem`, `Order`, `OrderItem`, `InventoryMovement`.
   - Cụm Nội dung & CRM: `BlogPost`, `GalleryItem`, `ContactMessage`, `QuoteRequest`, `SiteSetting`.
   - Cụm Đánh giá & Bản tin: `ProductReview`, `NewsletterSubscriber`, `NewsletterCampaign`, `NewsletterDelivery`.
5. `backend/prisma/migrations/` — xem cách viết các migration quan trọng có `CHECK` constraint (tồn kho không âm, `reservedQuantity <= stockQuantity`), khóa ngoại `Restrict/Cascade`, và composite index.
6. `backend/scripts/localDbGuard.ts` — hàm `assertLocalDatabase()` chặn script seed chạy nhầm lên DB production.

**Test viết ngay:**
- `backend/test/seed.guard.test.ts` — đảm bảo guard chặn DB non-local.
- `backend/test/db/schema.constraints.test.ts` — kiểm tra các ràng buộc `CHECK`, `UNIQUE`, khóa ngoại ở tầng PostgreSQL.

**Mốc kiểm chứng:** `docker compose up -d` → `npx prisma migrate dev` → `npx prisma generate` thành công, không lỗi.  
**Tài liệu đọc kèm:** [ADR-004](./DECISIONS.md), [ADR-033](./DECISIONS.md), [SYSTEM_ARCHITECTURE.md](./architecture/SYSTEM_ARCHITECTURE.md).

---

### Giai đoạn 1: Khung Backend Express, Config, Logging, Error & Hạ tầng Test
*Mục tiêu: Dựng bộ khung server sạch, tách `app.ts` khỏi `bin/www.ts` để test không phải mở port, có envelope response chuẩn, structured logging, graceful shutdown và 2 tầng test (DB-free + Testcontainers).*

**Thứ tự đọc / viết:**
1. `backend/config/env.ts` — cửa duy nhất đọc `process.env`, kèm `assertProductionConfig()` chặn khởi động production khi thiếu biến hoặc secret < 32 ký tự.
2. `backend/types/express.d.ts`, `backend/types/streamifier.d.ts` — mở rộng `Express.Request` (`req.user`, `req.brand`) và kiểu cho `streamifier`.
3. `backend/constants/rateLimit.ts` — các hằng số hạn mức request (user thường 100, admin 1.000, đặt đơn 20/giờ).
4. `backend/utils/ApiError.ts` — lớp lỗi chuẩn kèm HTTP status, error code, details.
5. `backend/utils/ApiResponse.ts` — hàm `sendSuccess()` trả về phong bì `{ data, meta, error: null }`.
6. `backend/utils/asyncHandler.ts` — bọc controller async để tự động chuyển lỗi về `errorHandler`.
7. `backend/utils/logger.ts` — logger `pino` che các header nhạy cảm (`authorization`, `cookie`, `x-internal-secret`).
8. `backend/utils/lifecycle.ts` — cờ `isShuttingDown` và theo dõi background job đang chạy khi tắt server.
9. `backend/utils/pagination.ts` — parse `page`, `pageSize` có trần an toàn.
10. `backend/services/prisma.ts` — khởi tạo singleton `PrismaClient` với `@prisma/adapter-pg`, giới hạn pool & `statement_timeout`.
11. `backend/middlewares/requestLogger.ts` — middleware log đầu tiên, gán/chuyển tiếp `X-Request-Id`.
12. `backend/middlewares/rateLimitKeys.ts` — tính bucket rate limit theo `user:<sub>` hoặc `ip:<ip>`, nhận diện `X-Internal-Secret` và `X-Client-IP`.
13. `backend/middlewares/validate.ts` — đọc lỗi `express-validator`, trả `422 VALIDATION_ERROR` (chỉ giữ `type, path, msg, location`, bỏ `value` để không lộ mật khẩu).
14. `backend/middlewares/notFound.ts`, `backend/middlewares/errorHandler.ts` — xử lý 404 và format mọi lỗi (ẩn stack trace ở production, chuyển lỗi lock/quá tải DB sang 503).
15. `backend/routes/index.ts` — router tổng gắn các sub-router dưới `/api/v1`.
16. `backend/app.ts` — lắp ráp đúng thứ tự middleware: `trust proxy` → `requestLogger` → `compression` → `helmet` → `cors` → `apiLimiter` → `X-Robots-Tag` → body parsers (`10mb` riêng cho blog/newsletter, `256kb` cho phần còn lại) → `cookieParser` → `/health` & `/health/ready` → static `/uploads` (có CSP sandbox) → `/api/v1` → `notFound` → `errorHandler`.
17. `backend/bin/www.ts` — entrypoint khởi chạy server, bật các worker nền và lắng nghe `SIGTERM`/`SIGINT` để graceful shutdown.
18. **Hạ tầng test:**
    - `backend/vitest.config.ts`, `backend/test/setup.ts`, `backend/test/helpers.ts`, `backend/test/helpers/tokens.ts`.
    - `backend/vitest.db.config.ts`, `backend/test/db/global-setup.ts`, `backend/test/db/setup.ts`.
    - `backend/test/db/helpers/db.ts`, `http.ts`, `factories.ts`, `concurrency.ts`, `metrics.ts`, `reviews.ts`.

**Test viết ngay:**
- `backend/test/config.production.test.ts` — fail-fast khi thiếu env hoặc secret ngắn ở production.
- `backend/test/http.basics.test.ts`, `backend/test/health.ready.test.ts`, `backend/test/lifecycle.test.ts`, `backend/test/logging.test.ts`.
- `backend/test/ratelimit.test.ts`, `backend/test/ratelimit.keys.test.ts`, `backend/test/ratelimit.admin.test.ts`.
- `backend/test/db/smoke.test.ts` — kiểm tra kết nối PostgreSQL thật qua Testcontainers.

**Mốc kiểm chứng:** `npm run typecheck`, `npm test` (các file nền tảng), `curl http://localhost:4000/health/ready` trả `{"status":"ready"}`.  
**Tài liệu đọc kèm:** [ADR-002](./DECISIONS.md), [ADR-005](./DECISIONS.md), [ADR-006](./DECISIONS.md), [ADR-019](./DECISIONS.md), [ADR-030](./DECISIONS.md).

---

### Giai đoạn 2: Xác thực (Auth), Phân quyền (RBAC), Refresh Token Rotation & Email SMTP
*Mục tiêu: Đăng ký, đăng nhập, cấp Access Token 15 phút + Refresh Token 7 ngày (lưu SHA-256, đổi mới mỗi lần dùng, phát hiện dùng lại token cũ để thu hồi toàn bộ phiên), quên/đặt lại mật khẩu qua SMTP.*

**Thứ tự đọc / viết:**
1. `backend/services/jwt.service.ts` — ký và xác thực Access Token (`signAccessToken`, `verifyAccessToken`).
2. `backend/services/token.service.ts` — sinh Refresh Token ngẫu nhiên, hash SHA-256, rotation, reuse detection (khóa dòng `User` chống race).
3. `backend/services/email.service.ts` — gửi email qua `nodemailer` SMTP (dev in ra log, test cho phép thay transport).
4. `backend/middlewares/authenticate.ts` — bắt buộc có Bearer JWT hợp lệ, gắn `req.user`.
5. `backend/middlewares/optionalAuthenticate.ts` — có token thì gắn `req.user`, không có vẫn cho qua (dùng cho quote-request, review công khai).
6. `backend/middlewares/requireRole.ts` — kiểm tra quyền (`admin`).
7. `backend/controllers/auth.controller.ts` — `register` (trong 1 transaction), `login`, `refresh`, `logout`, `me`, `requestPasswordReset`, `resetPassword` (thu hồi mọi phiên cũ).
8. `backend/routes/auth.route.ts` — validate chặt + rate limit theo IP và theo email (50 lần login sai/15p, 5 lần xin reset/giờ).
9. `backend/scripts/seedAdmin.ts` — tạo tài khoản admin đầu tiên.
10. `backend/workers/pruneRefreshTokens.ts` — worker dọn refresh token đã hết hạn quá 30 ngày.

**Test viết ngay:**
- `backend/test/jwt.property.test.ts` (property-based test với `fast-check`).
- `backend/test/auth.validation.test.ts`, `backend/test/authz.test.ts`, `backend/test/ratelimit.auth.test.ts`, `backend/test/email.service.test.ts`.
- `backend/test/db/auth.test.ts`, `backend/test/db/auth.reset.test.ts`, `backend/test/db/session.race.test.ts` (test race khi refresh/reset đồng thời).

**Mốc kiểm chứng:** Đăng ký → đăng nhập → gọi `/auth/me` → refresh nhận cặp token mới → dùng lại refresh token cũ bị thu hồi sạch phiên; quên mật khẩu → đặt lại mật khẩu → phiên cũ trả 401.  
**Tài liệu đọc kèm:** [AUTHENTICATION.md](./security/AUTHENTICATION.md), [AUTH_FLOW_PSEUDOCODE.md](./security/AUTH_FLOW_PSEUDOCODE.md), [ADR-020](./DECISIONS.md), [ADR-034](./DECISIONS.md).

---

### Giai đoạn 3: Cây Danh mục (3 tầng), Brand Isolation & Upload Ảnh Cloudinary
*Mục tiêu: Xây cây danh mục cha-con tối đa 3 tầng, tách phạm vi theo `X-Brand-Slug`, lưu slug cũ để redirect 308, và upload ảnh an toàn lên Cloudinary (kiểm magic bytes, bỏ EXIF).*

**Thứ tự đọc / viết:**
1. `backend/utils/categoryTree.ts` — duyệt cây danh mục trong bộ nhớ (`categorySubtreeIds`, kiểm tra vòng lặp & độ sâu `MAX_CATEGORY_DEPTH`).
2. `backend/services/categoryScope.service.ts` — đọc cả bảng danh mục trong 1 query để gom toàn bộ ID con của một slug.
3. `backend/middlewares/resolveBrand.ts` — đọc header `X-Brand-Slug`, phân giải danh mục gốc và tập danh mục con gán vào `req.brand`.
4. `backend/services/categoryAdmin.service.ts` — tạo/sửa/di chuyển nhánh/xoá danh mục (khóa danh mục gốc chống race tạo vòng), tự động ghi `CategorySlugRedirect` khi đổi slug.
5. `backend/controllers/category.controller.ts`, `backend/routes/category.route.ts` — API public cây danh mục, resolve slug cũ, và CRUD admin + thuộc tính động `CategoryAttribute`.
6. `backend/scripts/categoryTree.ts`, `backend/scripts/seedCategoryTree.ts`, `backend/scripts/migrateDemoCategories.ts` — định nghĩa & seed cây 46 danh mục thú cưng (hỗ trợ dry-run và `--apply`).
7. **Hệ thống Upload ảnh:**
   - `backend/utils/imageType.ts` — kiểm tra magic bytes (chỉ nhận JPEG/PNG/WebP thật, chặn GIF và file giả mạo).
   - `backend/utils/imageUrl.ts` — kiểm tra URL ảnh hợp lệ (`https://` hoặc `/uploads/...`).
   - `backend/middlewares/upload.ts` — `multer` memory storage (trần 15MB, lỗi vượt trần trả 413).
   - `backend/controllers/upload.controller.ts`, `backend/routes/upload.route.ts` — stream buffer lên Cloudinary.

**Test viết ngay:**
- `backend/test/categoryTree.test.ts`, `backend/test/categoryTree.plan.test.ts`, `backend/test/categories.admin.validation.test.ts`.
- `backend/test/imageType.test.ts`, `backend/test/upload.integration.test.ts`.
- `backend/test/db/category.tree.test.ts`, `backend/test/db/category.scope.query.test.ts`, `backend/test/db/category.admin.test.ts`, `backend/test/db/category.race.test.ts`, `backend/test/db/category.seed.test.ts`.

**Mốc kiểm chứng:** Chạy `npm run seed:category-tree -- --apply`, gọi `GET /api/v1/categories`, đổi slug 1 danh mục và xác nhận `/categories/resolve/<oldSlug>` trả slug mới; upload thử 1 ảnh thật lên Cloudinary.  
**Tài liệu đọc kèm:** [MULTI_TENANT_BRAND_ISOLATION.md](./architecture/MULTI_TENANT_BRAND_ISOLATION.md), [ADR-016](./DECISIONS.md), [ADR-017](./DECISIONS.md).

---

### Giai đoạn 4: Catalog Sản phẩm, Biến thể, Tìm kiếm không dấu & Sổ kho Inventory Ledger
*Mục tiêu: Quản lý sản phẩm + nhiều biến thể + nhiều ảnh, cột dẫn xuất `searchName` & `minPrice` cho tìm kiếm/sắp xếp nhanh, "Thường mua kèm", và sổ cái tồn kho `InventoryMovement` bất biến.*

**Thứ tự đọc / viết:**
1. `backend/constants/product.ts`, `backend/constants/inventory.ts` — trạng thái sản phẩm, `MAX_DB_INT`, các lý do biến động kho (`OPENING`, `PURCHASE`, `DAMAGED`, `RETURN`, `OTHER`, `STOCKTAKE`, `SALE`, `CANCEL_RESTOCK`).
2. `backend/utils/searchText.ts` — chuyển tiếng Việt có dấu sang không dấu (`toSearchText`) và escape ký tự wildcard `LIKE`.
3. `backend/services/catalog.service.ts` — khóa dòng sản phẩm (`lockProduct`) và cập nhật lại `minPrice` / `searchName` trong cùng transaction.
4. `backend/services/inventory.service.ts` — **trái tim quản lý kho**: mọi thay đổi `stockQuantity` đi qua đây và ghi 1 dòng `InventoryMovement` trong cùng transaction (`recordOpening`, `claimForSale`, `recordSale`, `sellReserved`, `restockCancelled`, `adjustStockByAdmin`).
5. `backend/services/productAdmin.service.ts` — kiểm soát sản phẩm/biến thể theo shop, chặn xóa biến thể đang có hàng giữ chỗ (`VARIANT_HAS_PENDING_ORDERS`), lưu gộp sản phẩm + biến thể trong 1 transaction (`PATCH /products/:id/with-variants`), sắp xếp lại ảnh, ghi `ProductSlugRedirect`.
6. `backend/services/productRelated.service.ts` — quản lý tối đa 4 sản phẩm "Thường mua kèm" một chiều, cùng shop.
7. `backend/controllers/product.controller.ts`, `backend/routes/product.route.ts` — API public (list/filter/sort/search/detail/resolve slug) và API admin (CRUD, variants, images, related, stock movements).
8. `backend/scripts/petshopCatalog.ts`, `backend/scripts/seedPetshop.ts` — seed dữ liệu sản phẩm mẫu cho máy dev.

**Test viết ngay:**
- `backend/test/searchText.test.ts`, `backend/test/products.validation.test.ts`, `backend/test/api.public.test.ts`.
- `backend/test/db/catalog.search.test.ts`, `backend/test/db/catalog.query.test.ts`.
- `backend/test/db/product.admin.test.ts`, `backend/test/db/product.save.test.ts`, `backend/test/db/product.related.test.ts`.
- `backend/test/db/inventory.test.ts`, `backend/test/db/stock.isolation.test.ts`, `backend/test/db/seed.petshop.test.ts`.

**Mốc kiểm chứng:** Chạy `npm run db:seed:petshop`, tìm kiếm không dấu (`?q=pate meo`), sort theo giá (`minPrice`), điều chỉnh kho `ADJUST` / `STOCKTAKE` và kiểm chứng `SUM(delta) == stockQuantity`.  
**Tài liệu đọc kèm:** [INVENTORY_LEDGER.md](./orders-inventory/INVENTORY_LEDGER.md), [FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md](./features/FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md), [ADR-007](./DECISIONS.md), [ADR-011](./DECISIONS.md), [ADR-018](./DECISIONS.md), [ADR-026](./DECISIONS.md), [ADR-031](./DECISIONS.md).

---

### Giai đoạn 5: Giỏ hàng, Đặt hàng (COD & Chuyển khoản), Chống Race & Worker hết hạn đơn
*Mục tiêu: Xây luồng thương mại lõi chịu tải đồng thời — không bán khống (oversell), không deadlock, chống bấm đúp bằng `Idempotency-Key`, state machine trạng thái đơn & hoàn tiền, tự động hoàn kho đơn chuyển khoản quá hạn 24h.*

**Thứ tự đọc / viết:**
1. `backend/constants/order.ts` — `ORDER_STATUS`, `PAYMENT_METHOD`, `PAYMENT_STATUS` (gồm `REFUND_PENDING`, `REFUNDED`), bảng chuyển trạng thái `ORDER_TRANSITIONS`, `PAYMENT_WINDOW_HOURS = 24`.
2. `backend/utils/orderCode.ts` — sinh mã đơn `NP-YYMMDD-XXXXXX` + retry khi trùng mã (`withFreshCode`).
3. `backend/utils/orderItems.ts` — sắp xếp dòng hàng theo `variantId` (`inLockOrder`) để mọi giao dịch luôn khóa biến thể cùng một thứ tự (triệt tiêu deadlock) và lọc dòng có sản phẩm bị xóa giữa chừng (`hasProduct`).
4. `backend/controllers/cart.controller.ts`, `backend/routes/cart.route.ts` — đọc/thêm/sửa/xóa giỏ hàng theo `(userId, brandSlug)`, giới hạn 50 dòng, trả cảnh báo tồn kho thật.
5. `backend/controllers/order.controller.ts`, `backend/routes/order.route.ts` — trọng tâm hệ thống:
   - `createOrder`: khóa dòng `Cart` (`FOR UPDATE`) → kiểm tra `Idempotency-Key` → tính lại giá từ DB → kiểm tra tràn `MAX_DB_INT` → COD trừ kho ngay (`claimForSale` + `recordSale`), chuyển khoản chỉ tăng `reservedQuantity` → tạo `Order` + `OrderItem` → xóa giỏ.
   - `listMyOrders`, `getOrderDetail` (chống IDOR: chỉ chủ đơn hoặc admin).
   - `adminList` (tìm mã đơn, SĐT bỏ ký tự lạ bằng `regexp_replace`, tên/email).
   - `confirmPayment` (`sellReserved`), `cancelOrder` (hoàn kho / nhả giữ chỗ / chuyển `REFUND_PENDING`), `markRefunded`, `updateOrderStatus` (`assertTransition` + conditional `UPDATE`).
6. `backend/workers/releaseExpiredOrders.ts` — quét mỗi 15 phút, dùng conditional `UPDATE` để hủy từng đơn chuyển khoản quá hạn và nhả `reservedQuantity` an toàn (một đơn lỗi không chặn các đơn khác).

**Test viết ngay:**
- `backend/test/db/cart.test.ts`, `backend/test/db/commerce.query.test.ts`, `backend/test/db/commerce.gaps.test.ts`.
- `backend/test/db/order.checkout.test.ts`, `backend/test/db/order.edge-cases.test.ts`, `backend/test/db/order.idempotency.test.ts`, `backend/test/db/order.integrity.test.ts`, `backend/test/db/order.search.test.ts`, `backend/test/db/order.status.test.ts`.
- `backend/test/db/order.race.test.ts` (6 cấp độ L0 → L5 kiểm tra 7 bất biến dữ liệu), `backend/test/db/deleted.midread.test.ts`.

**Mốc kiểm chứng:** Toàn bộ bộ test `order.*` + `cart` + `deleted.midread` pass 100%, không có lỗi 500 hay âm kho khi bắn đồng thời hàng chục request.  
**Tài liệu đọc kèm:** [CONCURRENCY_AND_STOCK_CONTROL.md](./orders-inventory/CONCURRENCY_AND_STOCK_CONTROL.md), [ORDER_IDEMPOTENCY.md](./orders-inventory/ORDER_IDEMPOTENCY.md), [TRANSACTION_ANALYSIS.md](./orders-inventory/TRANSACTION_ANALYSIS.md), [01-STOREFRONT-MUA-SAM-DON-HANG.md](./system-flows/01-STOREFRONT-MUA-SAM-DON-HANG.md), [05-ADMIN-DON-HANG-VA-KHO.md](./system-flows/05-ADMIN-DON-HANG-VA-KHO.md).

---

### Giai đoạn 6: Các phân hệ Backend bổ sung (CMS, Blog, Gallery, Leads, Reviews & Newsletter)
*Mục tiêu: Hoàn thiện toàn bộ phần nội dung, chăm sóc khách hàng, đánh giá người mua thật và email marketing.*

Viết độc lập theo 5 cụm nhỏ:

**6A. CMS Settings, Blog & Gallery**
1. `backend/controllers/setting.controller.ts`, `backend/routes/setting.route.ts` — đọc/lưu cấu hình động `SiteSetting` theo batch transaction.
2. `backend/controllers/blog.controller.ts`, `backend/routes/blog.route.ts` — CRUD bài viết, khóa slug khi đã xuất bản (`409 SLUG_LOCKED`), hẹn giờ đăng qua `publishedAt`.
3. `backend/controllers/gallery.controller.ts`, `backend/routes/gallery.route.ts` — CRUD thư viện ảnh, lọc theo cây danh mục.

**6B. Liên hệ & Yêu cầu tư vấn báo giá (Leads)**
1. `backend/utils/publicForm.ts` — tiện ích chống spam / chuẩn hóa form công khai (honeypot, rate limit theo IP thật).
2. `backend/controllers/contact.controller.ts`, `backend/routes/contact.route.ts`.
3. `backend/controllers/quoteRequest.controller.ts`, `backend/routes/quoteRequest.route.ts` — dùng `optionalAuthenticate`, chỉ nhận sản phẩm đang bán của đúng shop, admin chốt đơn nhập `finalAmount`.

**6C. Đánh giá từ người đã mua (Verified Reviews) + Worker dọn ảnh mồ côi**
1. `backend/constants/review.ts`.
2. `backend/services/review.service.ts` — kiểm tra điều kiện đã có đơn `COMPLETED` chứa sản phẩm đó, cho viết/sửa 1 đánh giá mỗi `(productId, userId)`.
3. `backend/services/reviewModeration.service.ts` — duyệt/ẩn bằng optimistic lock (`updatedAt`) + cập nhật `reviewCount` & `ratingSum` trên `Product` trong cùng transaction.
4. `backend/services/reviewImageCleanup.service.ts`, `backend/workers/cleanupReviewImages.ts` — quét thư mục `reviews/` trên Cloudinary, xóa ảnh mồ côi > 24h (chỉ chạy production).
5. `backend/controllers/review.controller.ts`, `backend/routes/review.route.ts` — kèm upload ảnh đánh giá đã mã hóa lại bỏ EXIF.

**6D. Bản tin Email (Double Opt-in + Chiến dịch Brevo SMTP + Workers)**
1. `backend/constants/newsletter.ts`, `backend/utils/csv.ts` (xuất CSV chống CSV injection).
2. `backend/services/newsletter.service.ts` — đăng ký 2 bước (double opt-in), lưu bằng chứng đồng ý Nghị định 13/2023, hủy nhận tin bằng SHA-256 token & RFC 8058 one-click.
3. `backend/services/newsletterEmail.service.ts` — render Markdown sang HTML an toàn (`marked` + `sanitize-html`) kèm style inline cho email.
4. `backend/services/newsletterCampaign.service.ts` — CRUD chiến dịch, hẹn giờ, hủy, gửi thử, kiểm tra cấu hình Brevo (`409 NEWSLETTER_NOT_CONFIGURED`).
5. `backend/services/newsletterSend.service.ts` — claim theo lô có điều kiện, loại bỏ người vừa hủy nhận tin, giới hạn hạn mức ngày, cứu email kẹt > 10p, giữ nguyên tổng khi hủy.
6. `backend/controllers/newsletter.controller.ts`, `backend/controllers/newsletterCampaign.controller.ts`, `backend/routes/newsletter.route.ts`.
7. `backend/workers/purgePendingSubscribers.ts`, `backend/workers/sendNewsletters.ts`.

**Test viết ngay:**
- `backend/test/input.hardening.test.ts`, `backend/test/csv.test.ts`, `backend/test/config.newsletter.test.ts`, `backend/test/newsletter.test.ts`, `backend/test/newsletterEmail.test.ts`, `backend/test/newsletterReady.test.ts`, `backend/test/reviewImage.test.ts`, `backend/test/reviewImageCleanup.test.ts`.
- `backend/test/db/content.admin.test.ts`, `backend/test/db/content.posts.test.ts`, `backend/test/db/gallery.admin.test.ts`, `backend/test/db/input.hardening.test.ts`.
- `backend/test/db/review.test.ts`, `backend/test/db/review.admin.test.ts`, `backend/test/db/review.race.test.ts`, `backend/test/db/review.followup.test.ts`, `backend/test/db/review.leftovers.test.ts`, `backend/test/db/reviewImageCleanup.test.ts`.
- `backend/test/db/newsletter.test.ts`, `backend/test/db/newsletter.campaign.api.test.ts`, `backend/test/db/newsletter.campaign.send.test.ts`, `backend/test/db/newsletter.campaign.race.test.ts`.

**Mốc kiểm chứng:** Chạy toàn bộ backend: `npm run typecheck` (0 lỗi), `npm test` (437/437), `npm run test:db` (628/628).  
**Tài liệu đọc kèm:** Tập `02`, `03`, `04`, `07`, `08`, `09`, `10` trong [docs/system-flows/](./system-flows/README.md), [ADR-021 đến ADR-028](./DECISIONS.md).

---

## PHẦN II — FRONTEND (NEXT.JS 16 APP ROUTER + REACT 19 + TAILWIND CSS 4)

### Giai đoạn 7: Nền móng Frontend, API Client, SEO nền, Security Headers & UI dùng chung
*Mục tiêu: Dựng khung Next.js 16 sạch chuẩn SEO/Mobile-first, kết nối Server Component tới Backend qua `fetch` có cache Next.js, chuẩn hóa kiểu dữ liệu và các UI primitive tái sử dụng.*

**Thứ tự đọc / viết:**
1. `frontend-petshop/package.json`, `tsconfig.json`, `vitest.config.ts`, `app/globals.css` (token màu + Tailwind v4).
2. `frontend-petshop/lib/securityHeaders.ts`, `frontend-petshop/next.config.ts` — header bảo mật (`X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, CSP Report-Only), `images.remotePatterns`, tự động gắn `X-Robots-Tag: noindex` khi `APP_ENV !== 'production'`.
3. `frontend-petshop/lib/site.ts`, `frontend-petshop/lib/brand.ts` — `SITE_NAME` ("Woofle & Meowcaron"), `BRAND_SLUG`, `siteUrl()` (bắt buộc có `NEXT_PUBLIC_SITE_URL` khi build production), đường dẫn logo trong `public/brand/`.
4. `frontend-petshop/lib/types.ts` — toàn bộ type TypeScript dùng chung cho storefront & admin.
5. `frontend-petshop/lib/apiClient.ts` — `apiFetch<T>` bọc `fetch` gốc (timeout 75s cho Render Free, gắn `X-Internal-Secret` ở server để bỏ qua rate limit, tận dụng Data Cache + tags của Next.js).
6. **Tiện ích nền tảng (`lib/`):**
   - `storefront.ts` (format VND, xử lý URL ảnh, tính tồn kho/giảm giá biến thể), `pagination.ts`, `vnTime.ts`, `safePath.ts` (chặn open redirect ở `?next=`), `forms.ts` (validate form & focus ô lỗi đầu tiên).
   - `sanitize.ts`, `markdown.ts`, `excerpt.ts` — render Markdown sang HTML an toàn bằng `marked` + `sanitize-html` (ADR-022).
   - `jsonLd.ts` — escape `<` chống XSS khi nhúng JSON-LD.
7. **Lớp SEO (`lib/seo/` & `components/seo/`):**
   - `lib/seo/categoryCrumbs.ts`, `lib/seo/structuredData.ts` (`Organization`, `WebSite`, `Product` + `Offer` + `aggregateRating`, `BlogPosting`, `BreadcrumbList`), `lib/seo/robots.ts`, `lib/seo/sitemap.ts`.
   - `components/seo/JsonLd.tsx`.
8. **Data fetching Services cho Server Component:**
   - `services/catalog.ts` (danh mục, cây danh mục, sản phẩm, tìm kiếm, đánh giá, resolve slug).
   - `services/content.ts` (blog, gallery, settings, thông tin shop, trang chính sách).
9. **UI Primitives (`components/ui/`):**
   - `Breadcrumb.tsx`, `Chevron.tsx`, `EmptyState.tsx`, `ErrorNotice.tsx`, `FormAlert.tsx`, `Honeypot.tsx`, `Pagination.tsx`, `QuantityStepper.tsx`, `SectionHeading.tsx`, `StickyActionBar.tsx`, `TextField.tsx`.
10. **Trang lõi hệ thống (`app/`):**
    - `app/layout.tsx` (font `Be_Vietnam_Pro` subset `vietnamese`, `viewport`, metadata mặc định).
    - `app/not-found.tsx`, `app/error.tsx`, `app/global-error.tsx` (trang lỗi tiếng Việt thân thiện, có nút thử lại).
    - `app/robots.ts`, `app/sitemap.ts`.
11. **Helper test frontend:** `frontend-petshop/test/helpers/render.ts`.

**Test viết ngay:**
- `apiClient.test.ts`, `storefront.test.ts`, `safePath.test.ts`, `forms.test.ts`, `focusError.test.ts`, `vnTime.test.ts`.
- `markdown.test.ts`, `jsonLd.test.ts`, `seo.test.ts`, `organization.seo.test.ts`, `hardening.test.ts`.

**Mốc kiểm chứng:** `npm run typecheck`, `npm run lint`, chạy pass các test nền tảng; mở `/` hoặc URL sai thấy trang 404 tiếng Việt; xem `/robots.txt` và `/sitemap.xml`.  
**Tài liệu đọc kèm:** [.claude/rules/seo.md](../.claude/rules/seo.md), [.claude/rules/mobile-ui.md](../.claude/rules/mobile-ui.md), [ADR-001](./DECISIONS.md), [ADR-008](./DECISIONS.md), [ADR-022](./DECISIONS.md), [ADR-023](./DECISIONS.md), [ADR-032](./DECISIONS.md).

---

### Giai đoạn 8: Lớp BFF (Backend-for-Frontend) & Cookie httpOnly
*Mục tiêu: Giữ toàn bộ JWT/Refresh Token trong cookie `httpOnly` (`__Host-` ở production), chống CSRF bằng kiểm tra `Origin`, gom refresh token trong 1 tab và giữa nhiều tab (`navigator.locks`), và bảo vệ route riêng bằng `proxy.ts`.*

**Thứ tự đọc / viết:**
1. `frontend-petshop/lib/bff/cookies.ts` — đọc/ghi/xóa cookie `httpOnly` (xóa bằng `maxAge: 0` giữ đúng thuộc tính để cookie `__Host-` thực sự bị xóa).
2. `frontend-petshop/lib/bff/origin.ts` — kiểm tra `Origin` trùng `NEXT_PUBLIC_SITE_URL` cho mọi request ghi (POST/PATCH/PUT/DELETE).
3. `frontend-petshop/lib/bff/clientIp.ts` — trích xuất IP thật của khách để chuyển tiếp qua `X-Client-IP`.
4. `frontend-petshop/lib/bff/privatePaths.ts` — danh sách đường dẫn cần đăng nhập (`/tai-khoan`, `/dat-hang`, `/admin/*` trừ `/admin/login`).
5. `frontend-petshop/lib/bff/session.ts` — hàm `proxy()` cốt lõi chuyển tiếp request từ Next sang Express (gắn Bearer token từ cookie, `X-Internal-Secret`, `X-Client-IP`, `X-Brand-Slug`, `X-Request-Id`), xử lý login/refresh/logout.
6. `frontend-petshop/lib/bff/revalidate.ts` — kiểm tra quyền admin từ cookie trước khi gọi `revalidateTag`.
7. `frontend-petshop/lib/bff/adminPaths.ts` — allowlist đường dẫn cho relay `/api/admin/[...path]` (chặn path traversal `.` / `..`).
8. `frontend-petshop/lib/server/bff.ts` — lớp nối `cookies()`/`headers()` của Next với `lib/bff/session.ts` (`server-only`).
9. `frontend-petshop/lib/bffClient.ts` — hàm `bffFetch` cho trình duyệt + `sharedRefresh()` dùng chung giữa storefront và admin.
10. `frontend-petshop/proxy.ts` — chặn người chưa có cookie phiên ngay từ tầng proxy (bỏ qua prefetch để tránh lỗi cache redirect).
11. **Toàn bộ Route Handlers BFF (`frontend-petshop/app/api/`):**
    - Auth: `auth/register`, `auth/login`, `auth/logout`, `auth/me`, `auth/refresh`, `auth/forgot-password`, `auth/reset-password`.
    - Commerce: `cart/route.ts`, `cart/items/route.ts`, `cart/items/[id]/route.ts`, `orders/route.ts`, `orders/[code]/route.ts`.
    - Public forms & Reviews: `quote-requests/route.ts`, `contact/route.ts`, `newsletter/{subscribe,confirm,unsubscribe}/route.ts`, `reviews/{route,[id],eligibility,images,mine}/route.ts`.
    - Admin & Cache: `admin/[...path]/route.ts`, `revalidate/route.ts`.

**Test viết ngay:**
- `bff.test.ts`, `bffClient.test.ts`, `privatePaths.test.ts`, `adminPaths.test.ts`, `revalidate.test.ts`.

**Mốc kiểm chứng:** Đăng nhập qua `/api/auth/login` → thấy cookie `httpOnly` trên trình duyệt, JSON trả về không chứa token; mở `/tai-khoan` khi chưa đăng nhập bị chuyển thẳng sang `/dang-nhap`.  
**Tài liệu đọc kèm:** [ADR-010](./DECISIONS.md), [ADR-029](./DECISIONS.md).

---

### Giai đoạn 9: Khung giao diện Storefront & Trang chủ
*Mục tiêu: Hoàn thiện bộ khung điều hướng (Header, Mega Menu, Mobile Drawer, Footer, Bottom Tab Bar) và Trang chủ động lấy cấu hình từ admin (Hero Slider, vòng danh mục, CTKM, sản phẩm & bài viết nổi bật).*

**Thứ tự đọc / viết:**
1. `frontend-petshop/lib/categoryTree.ts`, `megaMenu.ts`, `categoryCircles.ts`, `heroSlides.ts`, `settings.ts`, `useMediaState.ts`.
2. **Layout Components (`components/layout/`):**
   - `navLinks.ts`, `Logo.tsx`, `AnnouncementBar.tsx`, `MegaMenuPanel.tsx`, `MegaMenu.tsx`, `MainNav.tsx`, `MobileMenu.tsx`, `SiteHeader.tsx`.
   - `NewsletterForm.tsx`, `CommunityBand.tsx`, `SiteFooter.tsx`, `BottomNav.tsx`.
   - `StoreChrome.tsx` (bọc toàn bộ storefront ở `app/layout.tsx`, tự ẩn khi ở `/admin/*`).
3. **Home Components (`components/home/`):**
   - `Hero.tsx`, `HeroSlider.tsx` (tự chạy 6s, dừng khi hover/focus/tab ẩn, tôn trọng reduced motion, 1 `<h1>`, CLS = 0).
   - `CategoryScroller.tsx`, `CategoryRow.tsx`, `PromoCards.tsx`, `FeaturedProducts.tsx`, `FeatureStrip.tsx`, `LatestPosts.tsx`, `TrustStrip.tsx`.
4. `frontend-petshop/app/page.tsx` — Server Component tải song song sản phẩm, bài viết, danh mục, cấu hình hero/CTKM và nhúng `Organization` + `WebSite` JSON-LD.

**Test viết ngay:**
- `categoryTree.test.ts`, `megaMenu.test.ts`, `heroSlides.test.ts`, `settings.test.ts`.

**Mốc kiểm chứng:** Mở `/` ở 320px, 360px, 390px, 768px, 1024px — không cuộn ngang, menu mobile & mega menu desktop hoạt động mượt, có đúng 1 `<h1>`.  
**Tài liệu đọc kèm:** [HERO_BANNER.md](./features/HERO_BANNER.md), [ADR-014](./DECISIONS.md), [ADR-016](./DECISIONS.md).

---

### Giai đoạn 10: Luồng mua sắm Public hoàn chỉnh (Catalog → Giỏ → Checkout → Tài khoản)
*Mục tiêu: Khách có thể duyệt danh mục, tìm kiếm, xem chi tiết sản phẩm + biến thể + mua kèm + đánh giá, đăng ký/đăng nhập, thêm giỏ, đặt COD/Chuyển khoản và theo dõi đơn hàng.*

**Thứ tự đọc / viết:**
1. **Lib tính năng:** `lib/catalogParams.ts`, `lib/bundle.ts`, `lib/cart.ts`, `lib/orders.ts`, `lib/reviews.ts`, `lib/imageShrink.ts` (nén ảnh đánh giá ở trình duyệt giữ nền trong suốt PNG, trần 4MB).
2. **Auth Pages & Forms:**
   - `components/auth/{LoginForm,RegisterForm,ForgotPasswordForm,ResetPasswordForm}.tsx`.
   - `app/{dang-nhap,dang-ky,quen-mat-khau,dat-lai-mat-khau}/page.tsx`.
3. **Cart Context & Components:**
   - `components/cart/{CartProvider,CartLink,AccountControl,AddToCart,CartLineItem,CartView}.tsx` (chú ý cơ chế bỏ qua response về muộn bằng `newest` ref và `addItems` chỉ tải lại giỏ 1 lần ở cuối).
   - `app/gio-hang/page.tsx`.
4. **Catalog, Search & Product Detail:**
   - `components/search/SearchForm.tsx`.
   - `components/product/{CardAction,ProductCard,ProductGrid,SortLinks,ProductGallery,VariantPicker,SpecTable,BuyingPromises,FrequentlyBought}.tsx`.
   - `components/reviews/{Stars,ReviewItem,ReviewList,ReviewForm,WriteReview,ReviewSection}.tsx`.
   - `app/san-pham/page.tsx`, `app/san-pham/[slug]/page.tsx` (ISR + redirect 308 slug cũ), `app/danh-muc/[slug]/page.tsx` (redirect 308 slug cũ, lọc thương hiệu), `app/tim-kiem/page.tsx`.
5. **Checkout, Orders & Account:**
   - `components/orders/{useBff,SignInRedirect,OrderStatusBadge,OrderItems,BankTransferBox,OrderDetailView}.tsx`.
   - `components/checkout/CheckoutView.tsx` (sinh `Idempotency-Key`, giữ nháp địa chỉ khi quay lại sửa giỏ hàng hết hàng).
   - `components/account/AccountView.tsx` (tải song song thông tin khách & danh sách đơn có phân trang).
   - `app/dat-hang/page.tsx`, `app/tai-khoan/page.tsx`, `app/tai-khoan/don-hang/[code]/page.tsx`.

**Test viết ngay:**
- `catalogParams.test.ts`, `catalog.seo.test.ts`, `bundle.test.ts`, `cart.test.ts`, `authCart.test.ts`, `checkoutView.test.ts`, `orders.test.ts`.
- `reviews.test.ts`, `reviewForm.test.ts`, `imageShrink.test.ts`, `lateAnswers.test.ts`, `fewerRequests.test.ts`.

**Mốc kiểm chứng:** Thử toàn bộ luồng thật trên trình duyệt ở 360px & desktop: đăng ký → xem danh mục → chọn biến thể → thêm combo "Thường mua kèm" → vào giỏ → đặt hàng COD & Chuyển khoản → xem chi tiết đơn trong `/tai-khoan` → viết đánh giá cho đơn đã hoàn tất.  
**Tài liệu đọc kèm:** [ADR-009](./DECISIONS.md), [ADR-012](./DECISIONS.md), [ADR-026](./DECISIONS.md), [ADR-027](./DECISIONS.md).

---

### Giai đoạn 11: Các trang Nội dung & Chuyển đổi Public (Blog, Gallery, Báo giá, Liên hệ, Chính sách, Bản tin)
*Mục tiêu: Hoàn thiện toàn bộ phần nội dung SEO/AEO/GEO và kênh thu thập khách hàng tiềm năng.*

**Thứ tự đọc / viết:**
1. **Blog:** `lib/blog.ts` → `components/blog/{TopicBadge,TopicChips,PostMeta,FeaturedPost,PostCard,TableOfContents,RelatedProducts}.tsx` → `app/blog/{layout,page,[slug]/page}.tsx`.
2. **Gallery:** `components/gallery/GalleryGrid.tsx` (masonry + lightbox quản lý focus) → `app/gallery/{layout,page}.tsx`.
3. **Tư vấn báo giá:** `lib/quoteList.ts` → `components/quote/{AskQuoteButton,QuoteView}.tsx` → `app/tu-van-bao-gia/page.tsx`.
4. **Liên hệ, Giới thiệu & Chính sách:** `components/contact/ContactForm.tsx`, `components/content/ContentPageView.tsx` → `app/lien-he/page.tsx`, `app/gioi-thieu/page.tsx`, `app/chinh-sach/[slug]/page.tsx`.
5. **Xác nhận & Huỷ nhận bản tin:** `lib/newsletter.ts` → `components/newsletter/{ConfirmSubscription,UnsubscribeButton}.tsx` → `app/xac-nhan-dang-ky/page.tsx`, `app/huy-dang-ky/page.tsx` (`noindex`, `no-referrer`).

**Test viết ngay:**
- `blog.test.ts`, `blog.seo.test.ts`, `quoteList.test.ts`, `contactForm.test.ts`, `newsletter.test.ts`.

**Mốc kiểm chứng:** Xem bài viết có mục lục + JSON-LD `BlogPosting`; mở lightbox gallery bằng bàn phím/chuột; thêm món vào "Nhờ tư vấn" rồi gửi báo giá; thử đăng ký → xác nhận → hủy nhận bản tin.  
**Tài liệu đọc kèm:** [ADR-013](./DECISIONS.md), [ADR-015](./DECISIONS.md), [ADR-021](./DECISIONS.md).

---

### Giai đoạn 12: Cổng quản trị Admin Portal (`/admin/*`)
*Mục tiêu: Xây dựng toàn bộ công cụ vận hành shop cho chủ cửa hàng — dùng chung phiên BFF httpOnly qua `/api/admin/*`, hỗ trợ mobile lẫn desktop (thẻ trên mobile, bảng trên desktop), và tự động `revalidateTag` sau khi lưu.*

**Thứ tự đọc / viết:**

**12A. Khung Admin, Auth, Upload & Trình soạn thảo Tiptap**
1. `lib/adminAuth.ts` (`authFetch` gọi `/api/admin/*` + `sharedRefresh()`), `lib/adminRevalidate.ts`, `lib/adminUpload.ts` (nén ảnh trước khi gửi qua relay 4MB), `lib/adminNav.ts`, `lib/richText.ts`.
2. `components/admin/AdminTabs.tsx`, `components/admin/ImageUploadField.tsx`.
3. `components/admin/shell/{AdminNavList,AdminShell}.tsx` (chờ `/auth/me` xác nhận `role === 'admin'` mới render, hiện badge số lượng chờ xử lý).
4. `components/admin/editor/{EditorToolbar,InsertPanels,RichTextEditor}.tsx` (Tiptap 3 lưu Markdown, tự chuyển sang chế độ Markdown nếu bài có bảng/HTML).
5. `app/admin/{layout,error,login/page}.tsx`.

**12B. Tổng quan & Vận hành Đơn hàng / Báo giá / Liên hệ / Đánh giá**
1. **Tổng quan:** `lib/adminDashboard.ts` → `components/admin/dashboard/{StatCard,Dashboard}.tsx` → `app/admin/page.tsx`.
2. **Đơn hàng:** `lib/adminOrders.ts` → `components/admin/orders/{OrdersFilters,OrdersList,OrderDetail,OrdersManager}.tsx` (xác nhận tiền, giao hàng, hoàn tất, hủy, đánh dấu đã hoàn tiền) → `app/admin/don-hang/page.tsx`.
3. **Báo giá:** `lib/adminQuotes.ts` → `components/admin/quotes/{CloseQuoteDialog,QuoteCard,QuotesManager}.tsx` → `app/admin/bao-gia/page.tsx`.
4. **Liên hệ:** `lib/adminContacts.ts` → `components/admin/contacts/{ContactCard,ContactsManager}.tsx` → `app/admin/lien-he/page.tsx`.
5. **Đánh giá:** `lib/adminReviews.ts` → `components/admin/reviews/{ReviewModerationCard,ReviewsManager}.tsx` → `app/admin/danh-gia/page.tsx`.

**12C. Quản trị Catalog (Danh mục & Sản phẩm + Tồn kho)**
1. **Danh mục:** `lib/adminCategories.ts` → `components/admin/categories/{adminCategoryApi,AttributeEditor,CategoryRows,CategoryEditor,CategoryManager}.tsx` → `app/admin/danh-muc/page.tsx`.
2. **Sản phẩm & Sổ kho:** `lib/adminProducts.ts`, `lib/adminStock.ts`, `lib/productTemplates.ts` (khung mô tả Thức ăn / Phụ kiện) → `components/admin/products/{productApi,productSave,useCategoryData,AttributeFields,MarkdownField,ImageList,StockHistory,StockDialog,VariantRows,RelatedPicker,ProductSidebar,ProductForm,ProductCreate,ProductEditor,ProductsFilters,ProductsList,ProductsManager}.tsx` → `app/admin/san-pham/{page,moi/page,[id]/page}.tsx`.

**12D. Quản trị Nội dung CMS, Bản tin & Cấu hình Shop**
1. **Bài viết:** `lib/adminPosts.ts` → `components/admin/posts/{PostCard,PostFields,PostForm,PostsManager}.tsx` → `app/admin/posts/{page,moi/page,new/page,[id]/page}.tsx`.
2. **Thư viện ảnh:** `lib/adminGallery.ts` → `components/admin/gallery/{GalleryCard,GalleryForm,GalleryManager}.tsx` → `app/admin/gallery/{page,moi/page,new/page,[id]/page}.tsx`.
3. **Bản tin & Subscribers:** `lib/adminNewsletter.ts` → `components/admin/newsletter/{SubscriberCard,SubscribersManager,FeaturedPicker,CampaignFields,CampaignForm,CampaignCard,CampaignReport,CampaignScreen,CampaignsManager}.tsx` → `app/admin/dang-ky-nhan-tin/page.tsx`, `app/admin/ban-tin/{page,moi/page,[id]/page}.tsx`.
4. **Cấu hình Shop:** `lib/adminSettings.ts` → `components/admin/settings/{Section,ImageField,HeroSlideFields,PromoFields,CircleFields,MegaMenuFields,SettingsEditor}.tsx` → `app/admin/cau-hinh/page.tsx`.

**Test viết ngay:**
- `adminAuth.test.ts`, `adminNav.test.ts`, `adminUpload.test.ts`, `richText.test.ts`, `productTemplates.test.ts`.
- `adminDashboard.test.ts`, `adminOrders.test.ts`, `adminQuotes.test.ts`, `adminContacts.test.ts`, `adminReviews.test.ts`.
- `adminCategories.test.ts`, `adminProducts.test.ts`, `adminSave.test.ts`, `adminStock.test.ts`.
- `adminPosts.test.ts`, `adminGallery.test.ts`, `adminNewsletter.test.ts`, `adminSettings.test.ts`.

**Mốc kiểm chứng:** Tài khoản khách bị đá khỏi `/admin`; đăng nhập admin quản lý được sản phẩm (tạo/sửa/điều chỉnh kho/sắp ảnh/mua kèm), duyệt đơn, duyệt đánh giá, đăng bài Tiptap và thấy thay đổi hiện ngay trên storefront nhờ `/api/revalidate`.  
**Tài liệu đọc kèm:** Tập `05`, `06`, `07`, `08`, `09` trong [docs/system-flows/](./system-flows/README.md), [ADR-024](./DECISIONS.md), [ADR-025](./DECISIONS.md), [ADR-029](./DECISIONS.md).

---

### Giai đoạn 13: CI/CD, Hardening & Checklist lên Production
*Mục tiêu: Đảm bảo mọi commit đều được kiểm chứng tự động và đủ chuẩn vận hành thực tế.*

**Thứ tự đọc / viết:**
1. `.github/workflows/ci.yml` — 3 job song song trên mỗi push/PR:
   - `backend`: `prisma generate` → `typecheck` → `npm test` → `npm run test:db` (Testcontainers).
   - `frontend`: `next typegen` → `typecheck` → `lint` → `npm test`.
   - `build`: khởi chạy PostgreSQL 15 + migrate + seed cây danh mục + chạy backend thật → `next build`.
2. Kiểm tra checklist bảo mật & SEO/Mobile:
   - [docs/seo/seo-mobile-checklist.md](./seo/seo-mobile-checklist.md)
   - [docs/seo/seo_geo_checklist.md](./seo/seo_geo_checklist.md)
   - [docs/DECISIONS.md](./DECISIONS.md) (ADR-001 đến ADR-034)
   - `.claude/rules/seo.md` và `.claude/rules/mobile-ui.md`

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
