# TÀI LIỆU KIẾN TRÚC & CẤU TRÚC THƯ MỤC DỰ ÁN PETSHOP
> **Dự án:** Woofle & Meowcaron — Siêu thị của chó mèo (Petshop - Express + Next.js)  
> **Triển khai:** Frontend trên Vercel, backend trên Render, PostgreSQL trên Supabase, ảnh trên Cloudinary  
> **Ngôn ngữ:** TypeScript Strict  
> **Mục tiêu tài liệu:** Giải thích chi tiết cấu trúc thư mục, nhiệm vụ của từng file và lý do tại sao phải có trong kiến trúc hệ thống.

---

## 1. TỔNG QUAN HỆ THỐNG & KIẾN TRÚC PHẦN MỀM

Dự án được xây dựng theo mô hình **Decoupled Architecture (Tách biệt Frontend và Backend)**:
- **Backend (`backend/`):** Xây dựng trên nền tảng **Node.js + Express 5 + TypeScript**, sử dụng **PostgreSQL** thông qua **Prisma ORM**. Đảm nhiệm toàn bộ nghiệp vụ cốt lõi: bảo mật, xác thực JWT (Rotation + Reuse detection), quản lý catalog sản phẩm, giỏ hàng, đặt hàng (COD / Chuyển khoản với cơ chế giữ hàng), quản lý kho theo mô hình sổ cái (Inventory Ledger), bài viết blog, gallery và CMS quản trị.
- **Frontend (`frontend-petshop/`):** Xây dựng trên **Next.js 16 (App Router) + React 19 + Tailwind CSS 4**, kết hợp tối ưu giữa **Server Components (SSR / SSG)** để đạt điểm SEO tối đa và **Client Components** cho các tương tác người dùng. Next.js đồng thời là **BFF (Backend-for-Frontend)**: trình duyệt (cả khách lẫn admin) không gọi thẳng Express mà gọi route handler `/api/*` của Next (`frontend-petshop/app/api/**`); BFF giữ token trong cookie `httpOnly` và chuyển tiếp sang Express (ADR-010, ADR-029 trong [`docs/DECISIONS.md`](../DECISIONS.md)).

```mermaid
graph TD
    Client["Client Browser / Mobile"] -->|"HTTPS / Pages"| NextFE["Frontend: Next.js 16 (App Router)"]
    Client -->|"fetch /api/* (cookie httpOnly)"| BFF["Next.js BFF: app/api/** (khách + relay admin)"]
    NextFE -->|"Server Component: apiFetch + X-Internal-Secret"| ExpressBE["Backend: Express 5 API (/api/v1)"]
    BFF -->|"Bearer token + X-Internal-Secret + X-Client-IP + X-Brand-Slug"| ExpressBE
    ExpressBE -->|"Prisma Client (Driver Adapter)"| Postgres[("PostgreSQL Database")]
    ExpressBE -->|"Upload Media"| Cloudinary["Cloudinary CDN"]
    Worker["5 Background Workers (trong process backend)"] -->|"Hoàn kho đơn hết hạn, gửi bản tin, dọn dữ liệu"| Postgres
```

---

## 2. CHI TIẾT CẤU TRÚC THƯ MỤC BACKEND (`backend/`)

Toàn bộ mã nguồn backend tuân theo nguyên tắc phân tầng rõ ràng (Layered Architecture): **Route (Validate) ➔ Middleware ➔ Controller ➔ Service ➔ Prisma ORM ➔ Database**.

```
backend/
├── bin/                       # Điểm khởi chạy server
│   └── www.ts
├── config/                    # Quản lý cấu hình & biến môi trường
│   └── env.ts
├── app.ts                     # Cấu hình Express app và pipeline middleware
├── routes/                    # Định tuyến API & validation đầu vào
├── controllers/               # Điều phối request/response và logic giao tiếp
├── services/                  # Nghiệp vụ lõi (Prisma, JWT, Token, Sổ kho)
├── middlewares/               # Tiền/hậu xử lý request (Auth, Rate limit, Error...)
├── constants/                 # Hằng số hệ thống, state machine đơn hàng & kho
├── utils/                     # Tiện ích bổ trợ (Envelope response, ApiError...)
├── workers/                   # Background tasks chạy nền
├── types/                     # Khai báo TypeScript mở rộng
├── prisma/                    # Schema dữ liệu & lịch sử migration
│   ├── schema.prisma
│   └── migrations/
├── scripts/                   # Script tiện ích dòng lệnh (seed admin, cây danh mục, catalog demo)
├── test/                      # Hệ thống kiểm thử tự động (Unit & Integration)
├── public/uploads/            # Ảnh cũ tải lên trước khi chuyển sang Cloudinary (chỉ còn phục vụ đọc)
├── docker-compose.yml         # Container chạy PostgreSQL cục bộ
├── prisma.config.ts           # Cấu hình kết nối cho Prisma CLI
├── vitest.config.ts           # Cấu hình test DB-free
├── vitest.db.config.ts        # Cấu hình test tương tác DB thật
├── package.json               # Quản lý thư viện phụ thuộc
└── tsconfig.json              # Cấu hình biên dịch TypeScript
```

---

### 2.1. Thư mục `bin/` — Entrypoint khởi chạy ứng dụng
- **`bin/www.ts`**:
  - **Nhiệm vụ:** Là file thực thi chính khi chạy lệnh `npm start` hoặc `npm run dev`. File này gọi `assertProductionConfig()` (production thiếu biến môi trường bắt buộc hoặc secret ngắn hơn 32 ký tự thì từ chối khởi động), import đối tượng `app` từ `app.ts`, đọc biến cổng `port` từ `config/env.ts`, gọi `app.listen()` để mở cổng lắng nghe HTTP request, đồng thời kích hoạt 5 background worker: `startExpiredOrderSweeper()`, `startPendingSubscriberPurge()`, `startNewsletterSender()`, `startRefreshTokenPruning()`, `startReviewImageCleanup()` (xem mục 2.10).
  - **Graceful shutdown:** Khi nhận `SIGTERM` / `SIGINT`, `/health/ready` chuyển sang 503, các worker dừng, server ngừng nhận kết nối mới, chờ request và job đang chạy (`utils/lifecycle.ts`) rồi `prisma.$disconnect()`; quá 15 giây (`SHUTDOWN_GRACE_MS`) thì thoát cưỡng bức.
  - **Tại sao phải có?** Tách biệt việc "khởi chạy tiến trình lắng nghe cổng mạng" (`bin/www.ts`) ra khỏi việc "định nghĩa và cấu hình ứng dụng" (`app.ts`). Điều này cho phép các file test (`supertest`) có thể import trực tiếp `app` để kiểm thử API mà không làm mở cổng mạng thật, tránh xung đột cổng khi test.

---

### 2.2. Thư mục `config/` — Cổng đọc biến môi trường tập trung
- **`config/env.ts`**:
  - **Nhiệm vụ:** Đọc biến môi trường từ `process.env` (sử dụng thư viện `dotenv`), gán giá trị mặc định an toàn nếu cần (như `port: 4000`), và xuất (export) ra các hằng số typed rõ ràng: `port`, `databaseUrl`, `dbPoolMax`, `jwtAccessSecret`, `internalApiSecret`, `cloudinary`, `isProduction`, `isDevelopment`, `logLevel`, `siteUrl`, `smtp`, `newsletterMail`, cùng hàm `assertProductionConfig()`. (Refresh token là chuỗi ngẫu nhiên opaque nên không có secret riêng. Ngoại lệ còn đọc thẳng `process.env`: `FRONTEND_URLS` / `FRONTEND_ORIGIN_PATTERN` trong `app.ts`.)
  - **Tại sao phải có?** Đây là cổng duy nhất (Single Gateway) kết nối giữa biến môi trường và toàn bộ mã nguồn backend. 
    1. Giúp tránh việc rải rác `process.env.ABC` khắp dự án làm khó kiểm soát.
    2. Phát hiện lỗi sớm: trên production, nếu thiếu các biến quan trọng (như `DATABASE_URL`, `JWT_ACCESS_SECRET`, `INTERNAL_API_SECRET`, `FRONTEND_URLS`, Cloudinary, SMTP) hoặc secret quá ngắn, `assertProductionConfig()` báo lỗi ngay khi khởi động (chỉ nêu tên biến, không in giá trị) thay vì chạy trong tình trạng bảo mật lỏng lẻo.

---

### 2.3. File `app.ts` — Lắp ráp ứng dụng Express
- **`app.ts`**:
  - **Nhiệm vụ:** Khởi tạo instance Express (`const app = express()`), thiết lập thứ tự thực thi chuẩn mực của các middleware toàn cục:
    1. `app.set('trust proxy', 1)`: Tin cậy reverse proxy (như Vercel/Render) để đọc chính xác IP thực của client từ header `X-Forwarded-For`.
    2. `requestLogger`: Log mỗi request bằng `pino-http` với request ID (trả về header `X-Request-Id`), đặt đầu tiên để cả request bị rate limit / CORS từ chối cũng được log.
    3. `compression()`: Gzip nén dữ liệu phản hồi giúp tối ưu băng thông.
    4. `helmet()`: Bổ sung các header bảo mật chuẩn (HSTS, chống clickjacking, XSS), cấu hình `crossOriginResourcePolicy: { policy: 'cross-origin' }` để frontend tải được ảnh từ backend.
    5. `cors(corsOptions)`: Kiểm soát whitelist tên miền được phép gọi API (`FRONTEND_URLS`, tuỳ chọn `FRONTEND_ORIGIN_PATTERN` cho preview), origin lạ nhận phản hồi không có header CORS (ADR-005).
    6. `apiLimiter` (`express-rate-limit`) cho `/api/`: 100 req / 15 phút, 1 000 cho token admin hợp lệ (`constants/rateLimit.ts`, ADR-019), phân luồng theo User ID hoặc IP (`apiRateLimitKey`), miễn trừ cho request render trang của server Next.js qua `isServerRenderRequest`.
    7. `X-Robots-Tag: noindex, nofollow`: Ngăn bot tìm kiếm index các API endpoint JSON thô.
    8. `express.json`, `express.urlencoded`, `cookieParser()`: Parse body request. Mặc định giới hạn 256KB; riêng `/api/v1/blog` và `/api/v1/newsletter/campaigns` cho 10MB (nội dung rich text có ảnh) — ADR-030.
    9. `app.get('/health')`: Liveness probe; `app.get('/health/ready')`: Readiness probe (503 khi đang tắt hoặc DB không trả lời).
    10. `express.static` cho `/uploads`: Phục vụ ảnh cũ trong `public/uploads`, kèm CSP `sandbox` để file không chạy được script.
    11. `app.use('/api/v1', routes)`: Gắn toàn bộ router nghiệp vụ.
    12. `notFound` và `errorHandler`: Bắt lỗi 404 và chuẩn hoá định dạng lỗi trả về.
  - **Tại sao phải có?** Thứ tự middleware trong Express quyết định sống còn đến luồng xử lý và bảo mật. Đặt sai vị trí (ví dụ `notFound` nằm trước `routes` hoặc `errorHandler` nằm trước router) sẽ làm hệ thống hỏng toàn bộ.

---

### 2.4. Thư mục `routes/` — Định tuyến API & Xác thực đầu vào (Validation)
Mỗi module nghiệp vụ đều có một file route riêng, prefix đường dẫn theo chuẩn RESTful `/api/v1/...`:
- **`routes/index.ts`**: Router tổng, gộp tất cả các sub-router (`auth`, `categories`, `products`, `cart`, `orders`, `settings`, `quote-requests`, `blog`, `uploads`, `gallery`, `contact`, `newsletter`, `reviews`).
- **`routes/auth.route.ts`**: Đăng ký, đăng nhập, refresh token, logout, yêu cầu cấp lại mật khẩu, đặt lại mật khẩu mới. Sử dụng `express-validator` để kiểm tra độ dài mật khẩu, định dạng email. Có limiter theo IP (10 lần / 15 phút) và theo email (50 lần đăng nhập sai / 15 phút, 5 lần xin link đặt lại / giờ — ADR-034).
- **`routes/product.route.ts`**: Lấy danh sách sản phẩm (có lọc, phân trang, tìm kiếm), chi tiết sản phẩm theo slug, và các route quản trị viên: tạo, sửa, xoá sản phẩm, biến thể, ảnh và **điều chỉnh tồn kho / kiểm kê kho**.
- **`routes/category.route.ts`**: Danh mục phân cấp cha - con và quản lý thuộc tính động (`CategoryAttribute`).
- **`routes/cart.route.ts`**: Thao tác giỏ hàng của người dùng (yêu cầu đăng nhập và header `X-Brand-Slug`).
- **`routes/order.route.ts`**: Tạo đơn hàng (Checkout COD / Chuyển khoản với `Idempotency-Key`), tra cứu đơn hàng, huỷ đơn và chuyển trạng thái đơn (Admin).
- **`routes/quoteRequest.route.ts`**: Nhận yêu cầu tư vấn báo giá từ khách vãng lai (không bắt buộc đăng nhập, có rate-limit riêng chống spam).
- **`routes/blog.route.ts`**: Quản lý bài viết kiến thức thú cưng (SEO blog), danh mục bài viết, draft và publish.
- **`routes/gallery.route.ts`**: Quản lý thư viện hình ảnh thực tế của thú cưng / cửa hàng.
- **`routes/contact.route.ts`**: Tiếp nhận tin nhắn liên hệ từ khách hàng (chống spam bằng rate-limit).
- **`routes/setting.route.ts`**: Cấu hình các banner, hero image động cho trang chủ (CMS).
- **`routes/upload.route.ts`**: Endpoint upload file hình ảnh (admin) lên Cloudinary.
- **`routes/newsletter.route.ts`**: Đăng ký / xác nhận / huỷ nhận tin (double opt-in, ADR-021), quản lý người đăng ký và chiến dịch bản tin `/newsletter/campaigns` (ADR-025) cho admin.
- **`routes/review.route.ts`**: Đánh giá sản phẩm (ADR-027): xem công khai, kiểm tra điều kiện, tải ảnh đánh giá, viết / sửa đánh giá, và nhóm route `/admin` để duyệt / ẩn / phản hồi.
- **Tại sao phải có tầng Routes riêng?** Tách biệt việc "đón nhận request + kiểm tra tính hợp lệ của dữ liệu (Validation)" ra khỏi "logic xử lý nghiệp vụ (Controller)". Nếu dữ liệu sai định dạng (ví dụ thiếu email, sai định dạng UUID), request sẽ bị chặn ngay tại route với mã `422 VALIDATION_ERROR` mà không tốn tài nguyên chạy vào tầng controller hay query database.

---

### 2.5. Thư mục `controllers/` — Tầng điều phối nghiệp vụ
Chứa các controller tương ứng với từng resource:
- **`controllers/auth.controller.ts`**: Mã hoá mật khẩu bằng `bcryptjs`, cấp phát access token và refresh token, quản lý phiên đăng nhập, thu hồi token khi người dùng logout.
- **`controllers/product.controller.ts`**: Thực hiện truy vấn danh mục sản phẩm kết hợp sort, filter, phân trang; tạo mã SKU duy nhất, kết hợp với `inventory.service.ts` để ghi sổ kho ban đầu (`OPENING`) khi tạo biến thể mới.
- **`controllers/category.controller.ts`**: Quản lý cây danh mục (hỗ trợ mô hình đa thương hiệu root category).
- **`controllers/cart.controller.ts`**: Tính toán giỏ hàng, cập nhật số lượng từng biến thể theo người dùng và brand.
- **`controllers/order.controller.ts`**: Trọng tâm thương mại điện tử:
  - Tự động sinh mã đơn hàng thân thiện `NP-YYMMDD-XXXXXX` (`utils/orderCode.ts`).
  - Tính toán lại toàn bộ đơn giá từ DB (không tin giá client gửi lên).
  - Áp dụng state machine kiểm tra chuyển trạng thái hợp lệ (`assertTransition`).
  - Hỗ trợ `Idempotency-Key` chống việc người dùng bấm đặt hàng 2 lần liên tiếp bị trừ kho hoặc tạo 2 đơn trùng nhau.
- **`controllers/quoteRequest.controller.ts`**: Lưu thông tin khách yêu cầu tư vấn gọi điện chốt đơn; quản lý trạng thái `NEW`, `CONTACTED`, `CLOSED` và lưu số tiền chốt thực tế (`finalAmount`).
- **`controllers/blog.controller.ts` & `gallery.controller.ts`**: CRUD bài viết và ảnh thư viện phục vụ nội dung truyền thông và SEO.
- **`controllers/contact.controller.ts` & `setting.controller.ts`**: Quản lý phản hồi khách hàng và cấu hình CMS website.
- **`controllers/upload.controller.ts`**: Đẩy file từ buffer trong RAM lên Cloudinary thông qua stream (không còn ghi file vào `public/uploads`).
- **`controllers/newsletter.controller.ts` & `newsletterCampaign.controller.ts`**: Đăng ký nhận tin (gửi email xác nhận / chào mừng) và CRUD, hẹn giờ, huỷ, gửi thử chiến dịch bản tin.
- **`controllers/review.controller.ts`**: Đánh giá sản phẩm phía khách và admin, tải ảnh đánh giá (kiểm magic bytes, bỏ EXIF qua Cloudinary).
- **Tại sao phải có?** Đóng vai trò là cầu nối: nhận dữ liệu đã xác thực từ router, gọi các service tương ứng, bọc toàn bộ bằng `asyncHandler` để bắt ngoại lệ bất đồng bộ, và định dạng kết quả trả về qua `sendSuccess`.

---

### 2.6. Thư mục `services/` — Nghiệp vụ lõi phức tạp & Trừu tượng hoá
- **`services/prisma.ts`**:
  - Khởi tạo duy nhất một Prisma Client có tích hợp Driver Adapter `@prisma/adapter-pg`.
  - **Tại sao?** Tái sử dụng một connection pool duy nhất trong toàn ứng dụng, tránh rò rỉ kết nối (connection leak) vào PostgreSQL.
- **`services/jwt.service.ts`**:
  - Ký và xác thực Access Token JWT (TTL ngắn: 15 phút) bằng `signAccessToken` / `verifyAccessToken`. Refresh token không phải JWT (xem `token.service.ts`).
  - **Tại sao?** Access token sống ngắn để hạn chế rủi ro lộ token, nhúng `{ sub: userId, role }` trực tiếp vào payload để middleware phân quyền không cần truy vấn lại database mỗi request.
- **`services/token.service.ts`**:
  - Quản lý vòng đời Refresh Token trong Database: phát hành chuỗi ngẫu nhiên cryptographic 80 ký tự hex, lưu trữ dạng hash **SHA-256**, thực hiện **Rotation (Đổi token mới mỗi lần làm mới phiên)** và **Reuse Detection (Phát hiện dùng lại token cũ)**.
  - **Tại sao?** Nếu một refresh token cũ đã bị thu hồi mà lại được gửi lên, hệ thống phát hiện phiên này có thể đã bị đánh cắp và ngay lập tức thu hồi toàn bộ các session của tài khoản đó để bảo vệ người dùng.
- **`services/inventory.service.ts`**:
  - Dịch vụ quản lý kho chuyên biệt theo kiến trúc **Sổ cái tồn kho (Inventory Ledger - ADR-007)**.
  - Mọi thao tác đổi hàng tồn thực tế (`stockQuantity`) đều ghi một dòng lịch sử vào bảng `InventoryMovement` trong cùng transaction: `recordOpening`, `claimForSale` (trừ kho khi đặt COD), `recordSale`, `sellReserved` (khi đơn chuyển khoản được xác nhận thanh toán), `restockCancelled` (khi đơn đã trừ kho bị huỷ), `adjustStockByAdmin` (admin tăng/giảm tồn theo delta — `ADJUST` — hoặc kiểm kê theo số đếm thực tế — `STOCKTAKE`).
  - **Tại sao?** Ngăn chặn hoàn toàn hiện tượng race condition (bán vượt số tồn khi nhiều người mua cùng lúc) bằng cách dùng SQL `UPDATE "ProductVariant" SET "stockQuantity" = "stockQuantity" - quantity WHERE id = ... AND "stockQuantity" - "reservedQuantity" >= quantity`, đồng thời đảm bảo nguyên tắc kiểm toán: tổng delta luôn bằng đúng tồn kho hiện tại.
- **Các service khác:**
  - `catalog.service.ts` (`lockProduct`, `refreshMinPrice`), `productAdmin.service.ts` (giới hạn theo shop: `productInShop`, `variantInShop`, `assertNothingHeld`...), `productRelated.service.ts` ("Thường mua kèm", ADR-026).
  - `categoryAdmin.service.ts` (quản lý cây danh mục, slug redirect 308), `categoryScope.service.ts` (`categoryScopeIds`: gom cây con của một danh mục).
  - `review.service.ts`, `reviewModeration.service.ts`, `reviewImageCleanup.service.ts` (đánh giá, kiểm duyệt, dọn ảnh mồ côi — ADR-027/028).
  - `newsletter.service.ts`, `newsletterCampaign.service.ts`, `newsletterSend.service.ts`, `newsletterEmail.service.ts` (đăng ký nhận tin, chiến dịch, gửi theo lô, render email — ADR-021/025/033).
  - `email.service.ts` (gửi email đặt lại mật khẩu / xác nhận nhận tin qua SMTP, ADR-020).

---

### 2.7. Thư mục `middlewares/` — Các lớp lọc xử lý
- **`authenticate.ts`**: Kiểm tra header `Authorization: Bearer <token>` (do BFF Next.js gắn từ cookie), giải mã JWT và gán `{ id, role }` vào `req.user`.
- **`optionalAuthenticate.ts`**: Tương tự `authenticate` nhưng không bắt buộc, nếu có token thì gán thông tin, nếu không có thì vẫn cho đi tiếp (dùng cho các route cho phép cả khách vãng lai lẫn người đăng nhập).
- **`requireRole.ts`**: Kiểm tra quyền truy cập (Role-Based Access Control - RBAC), chặn người dùng thông thường vào các API của `admin`.
- **`resolveBrand.ts`**: Đọc header `X-Brand-Slug`, xác thực danh mục gốc và phân giải cây danh mục con gán vào `req.brand` để phân tách dữ liệu đa thương hiệu (Gốm sứ / Petshop).
- **`rateLimitKeys.ts`**: Xác định bucket rate limit thông minh (`apiRateLimitKey`, `apiRateLimitFor`, `ipBucket`): nếu có JWT hợp lệ thì đếm theo `user:<id>`, nếu ẩn danh thì đếm theo IP (với request do BFF chuyển tiếp thì lấy IP khách từ `X-Client-IP`, chỉ khi kèm đúng secret). Hàm `isTrustedServerRequest` kiểm tra `X-Internal-Secret` bằng so sánh hằng thời gian (`timingSafeEqual`); `isServerRenderRequest` (có secret, không có `X-Client-IP`) bỏ qua giới hạn chung cho request render trang của server Next.js.
- **`requestLogger.ts`**: Log request bằng `pino-http`, gán request ID (nhận hoặc sinh `X-Request-Id`) và che các header nhạy cảm.
- **`validate.ts`**: Đọc kết quả từ `express-validator`, nếu có lỗi thì gom lại và throw `ApiError(422, 'VALIDATION_ERROR')`.
- **`upload.ts`**: Cấu hình `multer` với memory storage (lưu buffer trong RAM) để sẵn sàng stream lên Cloudinary, kiểm tra định dạng (jpeg/png/webp) và kích thước ảnh.
- **`notFound.ts`**: Đón bắt mọi URL không khớp với bất kỳ router nào, ném ra lỗi 404 chuẩn.
- **`errorHandler.ts`**: Middleware bắt lỗi cuối cùng của Express. Chuyển đổi mọi lỗi (kể cả lỗi hệ thống không lường trước) về phong bì chuẩn `{ data: null, meta: null, error: { code, message, details } }`, ẩn hoàn toàn stack trace ở môi trường production.
- **Tại sao phải có?** Đảm bảo tính nhất quán (Consistency) và an toàn (Security) xuyên suốt mọi request. Các controller chỉ tập trung làm đúng nhiệm vụ nghiệp vụ mà không cần lặp lại logic xác thực, phân quyền hay bắt lỗi.

---

### 2.8. Thư mục `utils/` — Các tiện ích dùng chung
- **`ApiResponse.ts`**: Hàm `sendSuccess` định dạng chuẩn cấu trúc phản hồi API `{ data, meta, error: null }`.
- **`ApiError.ts`**: Class kế thừa `Error`, mang theo mã HTTP status, error code định danh (như `INVALID_CREDENTIALS`, `OUT_OF_STOCK`) và chi tiết mảng lỗi.
- **`asyncHandler.ts`**: Wrapper bọc ngoài các hàm async controller để tự động chuyển `catch(err)` sang `next(err)` cho Express, giúp code không phải viết `try/catch` lặp đi lặp lại.
- **`pagination.ts`**: Hàm `parsePagination` xử lý tham số phân trang `page`, `pageSize`, giới hạn trần an toàn (`maxPageSize`), tính toán `skip` và `take` cho Prisma.
- **`logger.ts`**: Logger `pino` duy nhất của backend (JSON ở production, dạng dễ đọc ở dev), che `Authorization`, cookie, `X-Internal-Secret`.
- **`lifecycle.ts`**: Trạng thái shutdown (`markShuttingDown`, `isShuttingDown`) và theo dõi job nền đang chạy (`trackJob`, `waitForJobs`).
- **`categoryTree.ts`** (`categorySubtreeIds`, `MAX_CATEGORY_DEPTH`), **`orderCode.ts`** (`generateOrderCode`, `withFreshCode`), **`orderItems.ts`** (`inLockOrder`: thứ tự khoá biến thể chống deadlock), **`searchText.ts`** (`toSearchText`: tìm kiếm không dấu, `escapeLike`), **`imageType.ts`** (`detectImageType`: kiểm magic bytes), **`imageUrl.ts`**, **`publicForm.ts`**, **`csv.ts`** (xuất CSV người đăng ký).
- **Tại sao phải có?** Tránh lặp code (DRY - Don't Repeat Yourself), đảm bảo chuẩn hoá format dữ liệu giao tiếp với Frontend.

---

### 2.9. Thư mục `constants/` — Hằng số & State Machine
- **`order.ts`**: Định nghĩa trạng thái đơn (`PENDING_PAYMENT`, `CONFIRMED`, `PROCESSING`, `COMPLETED`, `CANCELLED`), phương thức thanh toán (`COD`, `BANK_TRANSFER`, `VNPAY`), trạng thái thanh toán (`PENDING`, `PAID`, `UNPAID`, `FAILED`, `EXPIRED`, `REFUND_PENDING`, `REFUNDED` — ADR-031) và **bản đồ chuyển dịch trạng thái hợp lệ (`ORDER_TRANSITIONS`)**. Khai báo thời hạn giữ hàng 24h (`PAYMENT_WINDOW_HOURS = 24`) và chu kỳ quét đơn (`SWEEP_INTERVAL_MINUTES = 15`).
- **`product.ts`**: Trạng thái sản phẩm (`active`, `draft`, `archived`), giới hạn số nguyên lớn nhất của DB.
- **`inventory.ts`**: Các lý do dịch chuyển kho (`OPENING`, `PURCHASE`, `DAMAGED`, `RETURN`, `OTHER`, `STOCKTAKE`, `SALE`, `CANCEL_RESTOCK`).
- **`rateLimit.ts`**: Cửa sổ và hạn mức rate limit chung (`API_RATE_LIMIT`, `ADMIN_API_RATE_LIMIT`), giới hạn tạo đơn mỗi giờ (`ORDER_CREATE_LIMIT_PER_HOUR`).
- **`newsletter.ts`**, **`review.ts`**: Hằng số bản tin (thời hạn link xác nhận, số lần thử gửi, nhịp worker...) và đánh giá (giới hạn nội dung, ảnh, phân trang).
- **Tại sao phải có?** Tránh việc sử dụng chuỗi tự do (magic strings) gây lỗi chính tả âm thầm; đảm bảo toàn bộ hệ thống tuân thủ chặt chẽ cỗ máy trạng thái (state machine).

---

### 2.10. Thư mục `workers/` — Tác vụ chạy nền (Background Tasks)
Có **5 worker**, đều chạy bằng `setInterval` ngay trong process web (khởi động từ `bin/www.ts`), lỗi chỉ được log chứ không làm sập process, và dừng khi graceful shutdown:

| Worker | Hàm khởi động | Chu kỳ | Việc làm |
|---|---|---|---|
| `releaseExpiredOrders.ts` | `startExpiredOrderSweeper` | 15 phút (`SWEEP_INTERVAL_MINUTES`) | Huỷ đơn chuyển khoản quá hạn, nhả hàng giữ chỗ (chi tiết bên dưới). |
| `sendNewsletters.ts` | `startNewsletterSender` | 60 giây (`SEND_TICK_SECONDS`) | Gửi chiến dịch bản tin đến giờ theo lô (`runNewsletterTick`, ADR-025/033). |
| `purgePendingSubscribers.ts` | `startPendingSubscriberPurge` | 60 phút | Xoá đăng ký nhận tin chưa xác nhận sau 7 ngày (`purgePending`). |
| `pruneRefreshTokens.ts` | `startRefreshTokenPruning` | 24 giờ | Xoá refresh token đã hết hạn quá 30 ngày (ADR-033). |
| `cleanupReviewImages.ts` | `startReviewImageCleanup` | 24 giờ | Xoá ảnh đánh giá mồ côi trên Cloudinary; **chỉ chạy ở production** và khi Cloudinary đã cấu hình (ADR-028). |

- **`releaseExpiredOrders.ts`**:
  - **Nhiệm vụ:** Tìm các đơn hàng thanh toán chuyển khoản quá hạn 24 giờ mà khách chưa thanh toán (`orderStatus: PENDING_PAYMENT, expiresAt < now()`). Tự động huỷ đơn (`paymentStatus = EXPIRED`) và giảm số lượng giữ chỗ (`reservedQuantity`) để hàng bán được cho khách khác.
  - Áp dụng kỹ thuật **Conditional UPDATE** (`UPDATE "Order" SET "orderStatus" = 'CANCELLED' WHERE id = ... AND "orderStatus" = 'PENDING_PAYMENT'`) để đảm bảo nếu hệ thống chạy nhiều tiến trình (multi-instance) thì cũng chỉ duy nhất 1 worker xử lý đơn đó, không bao giờ hoàn kho 2 lần làm sai lệch số tồn.
  - **Tại sao phải có?** Khi khách đặt đơn chuyển khoản, hàng sẽ bị giữ chỗ (`reservedQuantity`). Nếu khách đổi ý không thanh toán mà không có worker này giải phóng, hàng sẽ bị treo vĩnh viễn trên hệ thống và báo "hết hàng" với khách khác dù thực tế trong kho vẫn còn.

---

### 2.11. Thư mục `prisma/` — Mô hình dữ liệu & Migration
- **`schema.prisma`**:
  - File định nghĩa toàn bộ cấu trúc bảng (Models) và quan hệ: `User`, `Category`, `CategorySlugRedirect`, `ProductSlugRedirect`, `CategoryAttribute`, `Product`, `ProductRelated`, `ProductVariant`, `ProductImage`, `RefreshToken`, `BlogPost`, `GalleryItem`, `ContactMessage`, `Cart`, `CartItem`, `Order`, `OrderItem`, `QuoteRequest`, `SiteSetting`, `PasswordResetToken`, `InventoryMovement`, `NewsletterSubscriber`, `NewsletterCampaign`, `NewsletterDelivery`, `ProductReview`.
  - Khai báo các composite index chuyên biệt cho truy vấn tốc độ cao: ví dụ `@@index([status, createdAt, id])` cho trang catalog, `@@index([status, publishedAt, id])` cho trang blog.
- **`migrations/`**:
  - Lịch sử thay đổi cơ sở dữ liệu qua từng phiên bản, đảm bảo tính nhất quán giữa các môi trường phát triển (Dev) và sản xuất (Production). Có các migration quan trọng:
    + `20261012120000_baseline_schema_drift`: Đồng bộ toàn bộ các bảng vào hệ thống migration.
    + `20261012120100_add_stock_check_constraints`: Thêm CHECK constraint ở mức DB (`stockQuantity >= 0`, `reservedQuantity >= 0`, `reservedQuantity <= stockQuantity`) làm lưới an toàn vật lý chống lỗi race condition.
    + `20261012120200_add_list_indexes`: Bổ sung index tối ưu truy vấn danh sách.
    + `20261016120000_add_order_idempotency_key`: Bổ sung cột khóa chống lặp đơn hàng.
    + `20261018120000_add_inventory_movements`: Bảng sổ cái kiểm toán kho hàng.
    + `20261019120000_add_product_search_and_min_price`: Cột dẫn xuất `searchName`, `minPrice` cho tìm kiếm không dấu và sắp xếp theo giá (ADR-011).
    + `20261021120000_add_category_slug_redirects`, `20261104120000_add_product_slug_redirects`: Lưu slug cũ để chuyển hướng 308 (ADR-017/018).
    + `20261107120000_add_newsletter_subscribers`, `20261110120000_add_newsletter_campaigns`: Đăng ký nhận tin và chiến dịch bản tin.
    + `20261111120000_add_product_related`, `20261112120000_add_product_reviews`: "Thường mua kèm" và đánh giá sản phẩm.
    + `20261213120000_add_integrity_constraints`: Khoá ngoại / unique bổ sung (ADR-033).
- **`prisma.config.ts`**: File cấu hình cho Prisma CLI phiên bản 7 đọc biến `DATABASE_URL` và `DIRECT_URL`.
- **Tại sao phải có?** Cơ sở dữ liệu là trái tim của hệ thống thương mại điện tử. Quản lý schema bằng code và migration giúp kiểm soát chặt chẽ phiên bản, có thể tái lập môi trường mới chỉ bằng một lệnh và dễ dàng rollback khi có sự cố.

---

### 2.12. Thư mục `test/` — Hệ thống kiểm thử 2 tầng
Hiện có 30 file test DB-free (`npm test`) và 43 file test DB (`npm run test:db`). Một số file tiêu biểu:
- **Tầng DB-Free (chạy siêu nhanh với `vitest`):**
  - `http.basics.test.ts`, `api.public.test.ts`: Test các endpoint công khai.
  - `auth.validation.test.ts`: Test kiểm tra tính hợp lệ của dữ liệu đầu vào.
  - `authz.test.ts`: Test phân quyền truy cập và bảo vệ IDOR.
  - `jwt.property.test.ts`: Test thuộc tính sinh và giải mã JWT sử dụng `fast-check`.
  - `ratelimit.test.ts`, `ratelimit.keys.test.ts`, `ratelimit.auth.test.ts`, `ratelimit.admin.test.ts`: Kiểm tra cơ chế giới hạn tần suất gọi API.
  - `health.ready.test.ts`, `lifecycle.test.ts`, `logging.test.ts`, `config.production.test.ts`: Readiness, graceful shutdown, log có cấu trúc, kiểm tra cấu hình production.
- **Tầng DB Integration & Concurrency (`test/db/`):**
  - Chạy với cơ sở dữ liệu PostgreSQL thật do Testcontainers khởi động (`test/db/global-setup.ts`, `vitest.db.config.ts`).
  - `order.checkout.test.ts`, `order.race.test.ts`: Giả lập hàng chục request mua hàng đồng thời để kiểm chứng không bị âm kho và không tạo thừa đơn.
  - `order.idempotency.test.ts`: Kiểm thử gửi lặp `Idempotency-Key`.
  - `inventory.test.ts`, `stock.isolation.test.ts`: Kiểm thử tính toàn vẹn của sổ kho ledger.
  - `session.race.test.ts`, `review.race.test.ts`, `category.race.test.ts`, `newsletter.campaign.race.test.ts`: Race condition trên refresh token, đánh giá, cây danh mục, gửi bản tin.
  - `cart.test.ts`, `commerce.query.test.ts`, `catalog.query.test.ts`, `content.admin.test.ts`, `schema.constraints.test.ts`.
- **Tại sao phải có?** Hệ thống e-commerce xử lý tiền bạc và tồn kho không thể kiểm thử bằng tay. Bộ test tự động bảo đảm hệ thống không bị hồi quy (regression) khi thêm tính năng mới.

---

### 2.13. Các file cấu hình khác ở Backend
- **`types/express.d.ts`**: Mở rộng kiểu TypeScript cho đối tượng `Express.Request` để nhận diện thuộc tính `req.user` và `req.brand`. Nếu không có file này, TypeScript sẽ báo lỗi khi truy cập các trường do middleware gắn vào.
- **`types/streamifier.d.ts`**: Khai báo kiểu cho thư viện `streamifier` (stream buffer lên Cloudinary).
- **`scripts/seedAdmin.ts`**: Script dòng lệnh tạo tài khoản quản trị viên đầu tiên (admin) với mật khẩu được băm an toàn, phục vụ khởi tạo môi trường ban đầu.
- **`scripts/seedCategoryTree.ts`** + **`scripts/categoryTree.ts`** (`npm run seed:category-tree`, thêm `-- --apply` để ghi): Tạo / cập nhật cây danh mục petshop theo slug, không xoá.
- **`scripts/seedPetshop.ts`** + **`scripts/petshopCatalog.ts`** (`npm run db:seed:petshop`), **`scripts/migrateDemoCategories.ts`**: Dữ liệu demo chỉ cho DB local, được chặn bởi **`scripts/localDbGuard.ts`** (`assertLocalDatabase`).
- **`docker-compose.yml`**: Định nghĩa container PostgreSQL 15 chạy cổng 5434, phục vụ môi trường lập trình độc lập dưới máy local.

---

## 3. CHI TIẾT CẤU TRÚC THƯ MỤC FRONTEND (`frontend-petshop/`)

Frontend được xây dựng bằng **Next.js 16 (App Router)** hướng đến chuẩn **Mobile-First** và tối ưu hoá toàn diện cho **Search Engines & AI Crawlers (SEO / AEO / GEO / AIO / SXO)**.

```
frontend-petshop/
├── app/                           # App Router: Các trang, layout, sitemap, robots
│   ├── api/                       # BFF route handlers (auth, cart, orders, quote-requests, contact,
│   │                              #   newsletter, reviews, revalidate, admin/[...path] relay)
│   ├── admin/                     # Khu vực quản trị (login, san-pham, danh-muc, don-hang, bao-gia,
│   │                              #   danh-gia, posts, gallery, lien-he, cau-hinh, ban-tin, dang-ky-nhan-tin)
│   ├── san-pham/  danh-muc/  tim-kiem/        # Catalog: sản phẩm, danh mục, tìm kiếm
│   ├── gio-hang/  dat-hang/  tai-khoan/       # Giỏ hàng, checkout, tài khoản & đơn hàng của tôi
│   ├── dang-nhap/  dang-ky/  quen-mat-khau/  dat-lai-mat-khau/
│   ├── blog/  gallery/                        # Bài viết kiến thức, thư viện ảnh
│   ├── gioi-thieu/  lien-he/  chinh-sach/  tu-van-bao-gia/
│   ├── xac-nhan-dang-ky/  huy-dang-ky/        # Xác nhận / huỷ nhận bản tin
│   ├── layout.tsx                 # Root layout bọc toàn website
│   ├── page.tsx                   # Trang chủ website
│   ├── error.tsx, global-error.tsx, not-found.tsx
│   ├── globals.css                # CSS toàn cục (Tailwind v4)
│   ├── robots.ts                  # robots.txt sinh từ code (lib/seo/robots.ts)
│   └── sitemap.ts                 # Trình tạo XML Sitemap tự động
├── components/                    # Các UI Components tái sử dụng, chia theo tính năng
│   ├── seo/                       # Component hỗ trợ SEO (JsonLd schema)
│   ├── ui/                        # Breadcrumb, Pagination, TextField, EmptyState...
│   ├── layout/                    # SiteHeader, SiteFooter, MegaMenu, BottomNav...
│   ├── admin/                     # Màn hình quản trị (shell/, products/, orders/, editor/...)
│   └── account/ auth/ blog/ cart/ checkout/ contact/ content/ gallery/ home/
│       newsletter/ orders/ product/ quote/ reviews/ search/
├── lib/                           # Logic thư viện tiện ích phía client & server
│   ├── apiClient.ts               # apiFetch: Server Component gọi Express (cache Next.js, X-Internal-Secret)
│   ├── bffClient.ts               # bffFetch: trình duyệt gọi /api/* của BFF, gom refresh (sharedRefresh)
│   ├── bff/                       # Lõi BFF: session.ts, cookies.ts, origin.ts, clientIp.ts,
│   │                              #   adminPaths.ts, privatePaths.ts, revalidate.ts
│   ├── server/bff.ts              # Nối cookies()/headers() của Next với lõi BFF (server-only)
│   ├── adminAuth.ts               # authFetch cho admin qua /api/admin/* (ADR-029)
│   ├── admin*.ts                  # Logic từng màn hình admin (adminProducts, adminOrders...)
│   ├── seo/                       # structuredData.ts, sitemap.ts, robots.ts, categoryCrumbs.ts
│   ├── site.ts, brand.ts          # Tên thương hiệu, BRAND_SLUG, siteUrl(), logo
│   ├── securityHeaders.ts         # Header bảo mật + CSP Report-Only (ADR-032)
│   ├── jsonLd.ts                  # Xử lý escape JSON-LD chống tấn công XSS
│   ├── markdown.ts, sanitize.ts, excerpt.ts   # Render Markdown an toàn với sanitize-html
│   └── types.ts                   # Định nghĩa TypeScript dùng chung cho toàn bộ UI
├── services/                      # catalog.ts, content.ts: hàm lấy dữ liệu cho trang public
├── proxy.ts                       # Chuyển người chưa đăng nhập khỏi /tai-khoan, /dat-hang, /admin
├── design/                        # Tài nguyên thiết kế, wireframes HTML & tokens
│   ├── wireframes/                # Bản mẫu giao diện tĩnh (HTML/CSS)
│   ├── reference/                 # Ảnh tham khảo (homepage mockup)
│   ├── tokens.css, palette.html, index.html
│   └── README.md
├── public/brand/                  # Logo thương hiệu (svg/png)
├── test/                          # Unit test cho logic frontend (Vitest)
├── next.config.ts                 # Cấu hình Next.js (gắn securityHeaders)
├── package.json                   # Thư viện phụ thuộc
└── tsconfig.json                  # Cấu hình TypeScript
```

---

### 3.1. Thư mục `app/` — Routing & Giao diện người dùng
Sử dụng kiến trúc App Router của Next.js, nơi cấu trúc thư mục phản ánh đường dẫn URL:
- **`app/layout.tsx`**:
  - **Nhiệm vụ:** Root Layout áp dụng cho toàn bộ ứng dụng. Thiết lập cấu trúc HTML chuẩn (`<html lang="vi">`, `<head>`, `<body>`), nạp phông chữ `Be_Vietnam_Pro` qua `next/font`, liên kết file CSS toàn cục `globals.css`, metadata mặc định (title template theo `SITE_NAME`) và khung storefront (`SiteHeader`, `SiteFooter`, `BottomNav`). Organization Schema JSON-LD được chèn ở trang chủ (`app/page.tsx`, `organizationJsonLd`).
  - **Tại sao?** Đảm bảo tính đồng nhất về header, footer, phông chữ và siêu dữ liệu (metadata) trên mọi trang.
- **`app/page.tsx`**:
  - **Nhiệm vụ:** Trang chủ của website "Woofle & Meowcaron". Chạy dưới dạng **Server Component**, lấy sản phẩm mới, bài viết mới nhất và cấu hình banner qua các hàm trong `services/catalog.ts`, `services/content.ts` (bên dưới dùng `apiFetch`).
  - **Tại sao?** Giúp tải dữ liệu cực nhanh ngay từ server, HTML trả về đã có đầy đủ nội dung để Googlebot và AI Crawlers thu thập dữ liệu ngay lập tức mà không cần đợi render phía client.
- **`app/sitemap.ts`**:
  - **Nhiệm vụ:** Tự động tạo file `sitemap.xml` động. Tự động lấy danh sách slug của bài viết, danh mục, sản phẩm để cung cấp sơ đồ trang web chuẩn cho các công cụ tìm kiếm.
  - **Tại sao?** Tối ưu hoá SEO, giúp công cụ tìm kiếm lập chỉ mục các bài viết và sản phẩm mới nhanh nhất.
- **`app/globals.css`**:
  - **Nhiệm vụ:** Nhập Tailwind CSS phiên bản 4 (`@import "tailwindcss";`), thiết lập các biến CSS biến thiên cho màu sắc giao diện theo bảng thiết kế token.
- **`app/blog/` & `app/blog/[slug]/`**:
  - **Nhiệm vụ:** Trang danh sách bài viết blog chia sẻ kiến thức và trang chi tiết bài viết theo đường dẫn động `[slug]`. Tự động trích xuất metadata (OpenGraph, Twitter Cards, Article Schema) và render nội dung bài viết markdown an toàn.
- **`app/gallery/`**:
  - **Nhiệm vụ:** Trang trưng bày bộ sưu tập hình ảnh thực tế của thú cưng, sản phẩm và cửa hàng.
- **`app/gioi-thieu/`, `app/lien-he/`, `app/chinh-sach/[slug]/`**:
  - **Nhiệm vụ:** Các trang thông tin (không dùng route group):
    + `gioi-thieu/page.tsx`: Giới thiệu về thương hiệu "Woofle & Meowcaron".
    + `lien-he/page.tsx`: Form liên hệ trực tiếp cho khách hàng (gửi qua BFF `/api/contact`).
    + `chinh-sach/[slug]/`: Các trang chính sách do chủ shop viết trong admin.
- **`app/api/`** (BFF):
  - **Nhiệm vụ:** Route handler mà trình duyệt gọi thay cho Express: `auth/*` (login, register, refresh, logout, me, forgot / reset password), `cart/*`, `orders/*`, `quote-requests`, `contact`, `newsletter/*`, `reviews/*`, `revalidate`, và relay `admin/[...path]` chỉ cho phép path trong allowlist `lib/bff/adminPaths.ts`.
  - **Tại sao?** Token nằm trong cookie `httpOnly` (JavaScript không đọc được), request ghi phải cùng origin (chống CSRF), chỉ `POST /api/auth/refresh` được xoay refresh token (tránh kích hoạt nhầm Reuse Detection) — ADR-010, ADR-029.
- **`app/admin/`**:
  - **Nhiệm vụ:** Phân hệ quản trị dành riêng cho chủ cửa hàng:
    + `admin/login/page.tsx`: Trang đăng nhập quản trị viên.
    + `admin/san-pham/`, `admin/danh-muc/`: Quản lý sản phẩm, biến thể, tồn kho và cây danh mục.
    + `admin/don-hang/`, `admin/bao-gia/`, `admin/danh-gia/`, `admin/lien-he/`: Đơn hàng, yêu cầu báo giá, kiểm duyệt đánh giá, tin nhắn liên hệ.
    + `admin/posts/`, `admin/gallery/`, `admin/cau-hinh/`: Bài viết (trình soạn thảo Tiptap, ADR-024), thư viện ảnh, cấu hình trang chủ.
    + `admin/ban-tin/`, `admin/dang-ky-nhan-tin/`: Chiến dịch bản tin và danh sách người đăng ký.
  - **Tại sao?** Tách biệt hoàn toàn luồng quản trị với giao diện của khách hàng, sử dụng các client component tương tác cao. `proxy.ts` chuyển người chưa có cookie phiên về `/admin/login`; `AdminShell` hỏi `/auth/me` và chỉ render khi `role === 'admin'`; mọi request admin đi qua `authFetch` (`adminAuth.ts`) tới relay `/api/admin/*`.

---

### 3.2. Thư mục `lib/` — Thư viện tiện ích lõi phía Frontend
- **`lib/apiClient.ts`**:
  - **Nhiệm vụ:** Hàm `apiFetch<T>` bọc quanh `fetch` gốc của trình duyệt/Node.js để giao tiếp với backend, chờ tối đa `BACKEND_TIMEOUT_MS` (75 giây, đủ cho Render Free thức dậy).
  - Tự động đính kèm header `X-Internal-Secret` nếu đang chạy ở môi trường **Server-side (Next.js SSR)**, giúp backend nhận diện đây là server tin cậy và bỏ qua rate limit.
  - **Tại sao không dùng Axios?** Vì Next.js App Router đã mở rộng (monkey-patch) hàm `fetch` gốc để tích hợp cơ chế caching thông minh (`revalidate`, `tags`). Dùng Axios sẽ làm mất toàn bộ tính năng cache hiệu năng cao của Next.js.
- **`lib/adminAuth.ts`**:
  - **Nhiệm vụ:** Cung cấp hàm `authFetch(path, options)` cho ~30 component admin. Từ ADR-029, admin **không còn giữ token trong `localStorage`**: `authFetch` gọi relay `/api/admin<path>` của BFF (token nằm trong cookie `httpOnly`), gặp `ACCESS_EXPIRED` thì làm mới phiên qua `sharedRefresh()` rồi thử lại một lần. `clearLegacyTokens()` xoá token cũ trong `localStorage` còn sót từ bản trước.
- **`lib/bffClient.ts`**:
  - **Nhiệm vụ:** Hàm `bffFetch` cho trình duyệt gọi `/api/*`; `sharedRefresh()` gom việc làm mới token trong một tab (promise dùng chung) và giữa các tab (`navigator.locks`).
  - **Tại sao phải có?** Refresh token chỉ dùng được một lần. Nếu 2 request cùng gửi refresh token cũ lên cùng một lúc, request thứ nhất thành công làm token cũ bị thu hồi; request thứ hai sẽ bị backend coi là "kẻ tấn công đang dùng lại token đã revoke" (Reuse Detection) và lập tức khoá luôn toàn bộ phiên đăng nhập. Việc gom refresh triệt tiêu lỗi này.
- **`lib/bff/` & `lib/server/bff.ts`**:
  - **Nhiệm vụ:** Lõi BFF viết trên một interface cookie jar để test được (`test/bff.test.ts`): `session.ts` (`callBackend` gắn `X-Brand-Slug`, `Idempotency-Key`, `X-Internal-Secret`, `X-Client-IP`, `X-Request-Id`; chỉ `refresh()` được xoay token), `cookies.ts` (cookie `__Host-` + `Secure` ở production, access cookie 14 phút), `origin.ts` (kiểm tra cùng origin), `adminPaths.ts` (allowlist relay admin), `privatePaths.ts` (trang cần đăng nhập, dùng trong `proxy.ts`). `lib/server/bff.ts` (`server-only`) nối với `cookies()` / `headers()` của Next và cung cấp `rejectCrossOrigin`, `toResponse`.
- **`lib/markdown.ts`**:
  - **Nhiệm vụ:** Hàm `renderMarkdown` chuyển đổi cú pháp Markdown của bài viết thành HTML thông qua thư viện `marked`, đồng thời lọc qua `sanitizeHtml` (`lib/sanitize.ts`, dùng `sanitize-html` với allow-list thẻ / thuộc tính — thay cho `isomorphic-dompurify` từ ADR-022) để loại mã độc JavaScript (chống XSS). Hàm `excerptFromContent` (nằm ở `lib/excerpt.ts`, re-export từ `markdown.ts`) tự động tạo mô tả tóm tắt cho thẻ meta description.
  - **Tại sao?** Đảm bảo an toàn tuyệt đối khi hiển thị nội dung phong phú từ CMS mà không sợ bị chèn mã độc.
- **`lib/jsonLd.ts`**:
  - **Nhiệm vụ:** Hàm `serializeJsonLd` tuần tự hoá đối tượng schema thành chuỗi JSON và **mã hoá các ký tự `<, >, &, \u2028, \u2029` thành mã Unicode (`\uXXXX`)**.
  - **Tại sao?** Nếu bài viết có tiêu đề chứa chuỗi `</script><script>alert(1)</script>`, trình duyệt sẽ tưởng là thẻ đóng script và kích hoạt mã độc ngay lập tức. Việc escape sang Unicode vừa an toàn tuyệt đối trước XSS, vừa đảm bảo Googlebot đọc dữ liệu hoàn toàn chính xác.
- **`lib/types.ts`**:
  - **Nhiệm vụ:** Khai báo kiểu TypeScript dùng chung cho toàn bộ giao diện: `BlogPost`, `Product`, `Category`, `ApiEnvelope`, v.v. Giữ cho frontend có định nghĩa dữ liệu đồng nhất với phản hồi từ backend.
- **`lib/site.ts`, `lib/securityHeaders.ts`**:
  - `site.ts`: `SITE_NAME`, `SITE_TAGLINE`, `BRAND_SLUG` (từ `NEXT_PUBLIC_BRAND_SLUG`), `siteUrl()` (từ `NEXT_PUBLIC_SITE_URL`, build production thiếu biến này thì báo lỗi). `securityHeaders.ts`: `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` và CSP ở chế độ `Report-Only` (ADR-032), gắn trong `next.config.ts`.

---

### 3.3. Thư mục `components/` — Tái sử dụng giao diện
- **`components/seo/JsonLd.tsx`**:
  - Component chuyên dụng để render thẻ `<script type="application/ld+json">` an toàn bằng cách dùng `serializeJsonLd`. Giúp các trang nhúng schema Organization, WebSite, Article, Product một cách đơn giản, sạch sẽ.
- **`components/ui/`, `layout/` và các thư mục theo tính năng (`product/`, `cart/`, `checkout/`, `admin/`...)**:
  - Nơi chứa các khối giao diện được phân rã nhỏ: `TextField`, `Pagination`, `SiteHeader`, `SiteFooter`, `ProductCard`, `CheckoutView`... theo chuẩn tái sử dụng.

---

### 3.4. Thư mục `design/` — Wireframes & Design System
- **`design/wireframes/`**:
  - Chứa toàn bộ các file HTML nguyên mẫu độc lập cho từng màn hình: `home.html`, `product.html`, `cart.html`, `checkout.html`, `admin-products.html`, `order-success.html`...
  - **Tại sao phải có?** Giúp hình dung trực quan toàn bộ trải nghiệm người dùng (UX) và kiểm tra layout mobile-first trên trình duyệt trước khi tốn công viết mã React/Next.js.
- **`design/tokens.css` & `design/palette.html`**:
  - Định nghĩa bảng màu chuẩn (màu chủ đạo, màu nền, màu chữ), khoảng cách và typography của thương hiệu "Siêu thị của chó mèo".

---

### 3.5. Thư mục `public/` & `test/` phía Frontend
- **`public/`**:
  - Chỉ còn `brand/`: logo thương hiệu (`logo-ngang.svg`, `logo-icon.svg`...). Không còn `robots.txt` tĩnh: robots.txt sinh từ `app/robots.ts` + `lib/seo/robots.ts` — cho phép mọi bot (cả bot AI, ADR-001), chỉ chặn các trang riêng tư trong `PRIVATE_PATHS` (`/admin`, `/api`, `/gio-hang`, `/dat-hang`, `/tai-khoan`, trang đăng nhập / đăng ký...). Phông chữ tải qua `next/font`.
- **`test/`**:
  - Chứa các file unit test (Vitest) như `apiClient.test.ts`, `adminAuth.test.ts`, `bff.test.ts`, `bffClient.test.ts`, `adminPaths.test.ts`, `jsonLd.test.ts`, `markdown.test.ts`, `seo.test.ts` để kiểm chứng logic chạy đúng ở môi trường cô lập.

---

## 4. CÁC THƯ MỤC KHÁC TRONG DỰ ÁN

- **`docs/`**:
  - **`docs/DECISIONS.md` (Architecture Decision Records - ADR):** Lưu trữ toàn bộ các quyết định kiến trúc quan trọng kèm theo bối cảnh, lý do, các phương án đã loại bỏ và hệ quả (ADR-001 đến ADR-034). Giúp bất kỳ lập trình viên nào khi đọc vào cũng hiểu được căn nguyên vì sao hệ thống lại được thiết kế như vậy.
  - **`docs/PROGRESS.md`:** Nhật ký tiến độ công việc qua từng phiên làm việc.
  - Các thư mục tài liệu: `docs/architecture/` (tài liệu này), `docs/security/`, `docs/orders-inventory/`, `docs/features/`, `docs/system-flows/`, `docs/seo/`, `docs/guides/` (hướng dẫn backend ASP.NET / Django, Flutter), `docs/learning/`, `docs/brand/`, `docs/superpowers/`, `docs/archive/` (spec cũ, `schema.sql`).
- **`.github/workflows/ci.yml`**: GitHub Actions chạy typecheck, test, lint và build (ADR-032).
- **`.claude/`**:
  - Chứa các quy tắc chuyên sâu: `.claude/rules/seo.md` (bộ tiêu chuẩn SEO/AEO/AIO) và `.claude/rules/mobile-ui.md` (bộ tiêu chuẩn giao diện mobile-first).
- **`CLAUDE.md` & `README.md`**:
  - Bản hướng dẫn quy chuẩn lập trình, phân loại task và quy trình kiểm thử bắt buộc của dự án.
- **`ecom-learning/` & `project-docs/`**:
  - Tài liệu bài học tham khảo và ghi chép trong quá trình nghiên cứu xây dựng hệ thống thương mại điện tử.

---

## 5. BẢNG TỔNG KẾT LUỒNG DỮ LIỆU CHÍNH (DATA FLOW)

| Nghiệp vụ | Luồng tương tác giữa Frontend và Backend | Điểm mấu chốt kiến trúc |
|---|---|---|
| **Xem sản phẩm / Blog (SEO)** | Client ➔ Next.js Server Component ➔ gọi backend qua `apiFetch` (kèm `X-Internal-Secret`) ➔ Backend lấy DB ➔ Trả HTML đầy đủ cho Client | Next.js Server không bị chặn Rate-limit; HTML có sẵn dữ liệu giúp bot AI/Googlebot lập chỉ mục ngay lập tức. |
| **Đặt hàng COD** | Trình duyệt ➔ BFF `POST /api/orders` (kèm `Idempotency-Key`) ➔ BFF gắn token từ cookie + `X-Brand-Slug` ➔ Express `POST /api/v1/orders` đọc giỏ hàng trong DB và chạy Transaction | Trừ kho vật lý bằng delta, ghi nhận lịch sử vào sổ kho `InventoryMovement`, không bị trùng đơn khi click đúp. |
| **Đặt hàng Chuyển khoản** | Client ➔ Đặt hàng ➔ Backend tăng `reservedQuantity` (giữ hàng 24h) ➔ Khách thanh toán thì chuyển thành đơn bán, nếu quá hạn thì Worker tự huỷ | Đảm bảo khách có thời gian chuyển khoản mà không bị người khác mua mất; worker chạy nền tự động nhả kho nếu quá hạn. |
| **Tư vấn Báo giá** | Khách vãng lai gửi họ tên + SĐT tại form báo giá ➔ BFF `POST /api/quote-requests` ➔ Express `POST /api/v1/quote-requests` ➔ Nhân viên gọi điện chốt đơn | Không bắt buộc đăng nhập để tối đa tỷ lệ chuyển đổi; lưu đơn giá chốt thực tế (`finalAmount`) riêng biệt. |
| **Admin đăng nhập & CMS** | Admin login qua BFF `/api/auth/login` ➔ Access Token (15p) & Refresh Token (7 ngày) lưu trong cookie `httpOnly` (dùng chung phiên với storefront, ADR-029) ➔ Mọi request admin qua relay `/api/admin/*`, tự làm mới khi gặp `ACCESS_EXPIRED` | `sharedRefresh()` gom việc làm mới (trong tab và giữa các tab) chống kích hoạt nhầm tính năng Reuse Detection; JavaScript không đọc được token. |

---
*Tài liệu được tổng hợp tự động dựa trên mã nguồn thực tế của dự án.*
