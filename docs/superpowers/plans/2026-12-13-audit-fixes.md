# Đối chiếu báo cáo kiểm toán và kế hoạch sửa — 2026-12-13

Nguồn: `FULL_PROJECT_AUDIT_REPORT.md`. Code đối chiếu: commit `b081304`.

Cách kiểm chứng:
- **Chạy thật**: test tạm trên PostgreSQL 15 (Testcontainers) hoặc Chrome trên bản production build ở máy. Đã xoá test tạm và dữ liệu thử.
- **Đọc code**: thấy rõ trong code, chưa chạy tái hiện.

Bối cảnh để xếp mức: 1 shop, 1 admin, 1 instance backend, frontend trên Vercel, gửi bản tin chưa bật.

## 1. Kết quả đối chiếu

### Đúng, đã tái hiện bằng chạy thật

| Mã | Kết quả |
|---|---|
| F-1 | Đăng nhập từ `/dang-nhap?next=/dat-hang` xong vẫn kẹt ở trang đăng nhập; tải lại trang thì vào được |
| F-2 | Mất mạng: admin kẹt mãi ở "Đang kiểm tra đăng nhập…" |
| F-3 | Trang 404 hiện tiếng Anh "This page could not be found" |
| F-4.1c | Hết hàng lúc đặt: form giao hàng biến mất, mất thông tin khách đã gõ |
| S-10 | `?next=%2F%09%2Fexample.com` đưa khách sang example.com sau khi đăng nhập |
| S-11 | Không có CSP, X-Frame-Options, X-Content-Type-Options; có `X-Powered-By: Next.js` |
| S-1 (phần báo giá) | Gửi báo giá với id biến thể của sản phẩm nháp: xem được tên và giá ở `/mine`; nhận cả số lượng 1,5 |
| S-6 | Lỗi 422 khi đăng ký trả lại mật khẩu |
| S-7 | Đặt lại mật khẩu: email lạ trả `INVALID_REQUEST`, email có thật trả `INVALID_TOKEN` |
| S-8 | Khách sửa nội dung, giữ số sao: admin bấm Duyệt thì đăng luôn nội dung chưa đọc |
| S-9 | 500 ở: mật khẩu / refresh token / reset token là object, `settings?keys=a&keys=b`, báo giá `[null]`, tên thông số là số, chốt báo giá 3 tỷ. Liên hệ nhận tin 1MB và email sai. Chốt báo giá `null` thành 0đ. Đơn hàng nhận `fullName` là object |
| T-1 | Ép đúng thứ tự thì còn 1 phiên sống sau khi phát hiện dùng lại token. 100 lần đua tự nhiên: 0 lần |
| T-2 | Một đơn lỗi làm đơn quá hạn khác không được huỷ và hoàn kho |
| T-4 | Xoá biến thể / sản phẩm đang giữ cho đơn chờ chuyển khoản: được; sau đó vẫn xác nhận thanh toán được |
| T-5 | Hai lệnh chuyển danh mục chéo nhau cùng lúc: 30/30 lần tạo vòng; `subtreeHeight` sập trên vòng |
| T-6.1 | Người đã huỷ nhận tin vẫn nhận email của chiến dịch đang gửi |
| T-7 | Cùng Idempotency-Key ở brand khác trả đơn của brand đầu |
| T-9.5 | Huỷ đơn chuyển khoản: `paymentStatus` vẫn là `PENDING` |

### Đúng một phần, hoặc báo cáo nói quá

| Mã | Thực tế |
|---|---|
| T-3 | Chỉ mất khi thêm món **đã có** trong giỏ. Món mới được khoá ngoại giữ lại, không mất |
| T-9.1 | Không sort là đúng, nhưng 25 vòng (6 thao tác đồng thời, 6 biến thể) không deadlock. Vẫn sửa vì chỉ 2 dòng |
| S-1 | Có thật trong code nhưng không phải Critical: hệ thống chỉ có 1 admin, 1 cửa hàng |
| S-3 | Không có `.env` nào trong lịch sử git. File được giữ để chạy migration live. Worker xoá ảnh chỉ chạy ở production |
| S-4 | Vercel ghi đè `X-Forwarded-For` (theo tài liệu Vercel) nên không giả IP được qua web hiện tại. Chỉ thành lỗi khi đổi hosting |
| S-9 (`page` lớn) | Sai: `page=200000000` và `99999999999` đều trả 200, không tràn số |
| T-9.3 | `statement_timeout` 10 giây đã giới hạn cả thời gian chờ khoá. Phần map mã lỗi thành 500 là đúng |
| T-9.4 | Đúng là 49% mã đơn bắt đầu bằng 1, nhưng tra mã luôn lọc theo chủ đơn. Ảnh hưởng thấp |
| T-9.6 | `db push` không xoá CHECK có sẵn; nó chỉ không tạo CHECK trên DB mới (đọc tài liệu / code, chưa chạy) |
| S-13 | Không vượt quyền được: backend vẫn kiểm tra quyền và dữ liệu. Nên siết, mức thấp |
| S-18 (ReDoS) | Regex do chủ shop đặt trong env, khách không điều khiển được |
| S-19 | CSV, cổng Docker, link thiếu `rel`: đúng nhưng ảnh hưởng rất thấp |
| F-6.4 | Tài liệu hiện ghi đúng 24 giờ, không thấy chỗ ghi 2 giờ |

### Đúng theo đọc code, chưa chạy tái hiện
S-2, S-5, S-12, S-14, S-15, S-16, S-17, T-6.2, T-6.3, T-8, F-4.1a, F-4.2, F-4.3, F-4.4, F-5, F-6.1, F-6.2, F-6.3.

### Báo cáo bỏ sót
- **N-1**: ảnh WebP nền trong suốt bị **nền đen** khi admin tải lên (`frontend-petshop/lib/imageShrink.ts`). Đã tái hiện trong Chrome với cùng các bước xử lý.

## 2. Kế hoạch

Mỗi đợt: viết test tái hiện lỗi trước, sửa, chạy typecheck / lint / test / build, kiểm tra trên trình duyệt nếu đụng giao diện, đưa commit để duyệt. Không gộp đợt.

### Đợt 1 — Lỗi khách và admin gặp ngay (frontend, không migration) — đã sửa 2026-12-13
1. **F-1**: `LoginForm`, `RegisterForm` gọi `await reload()` của `useCart()` trước `router.replace(next)`.
2. **S-10**: `safeNext` và `isSafeHref` chặn ký tự điều khiển và `\`, rồi so origin sau khi parse URL. `safeLinkHref` chặn thêm `/\`.
3. **F-4.1**: đặt hàng xong chuyển trang trước rồi mới tải lại giỏ; giữ form khi hết hàng, chỉ khoá nút đặt và hiện cảnh báo.
4. **F-2**: `authFetch` trả lỗi dạng envelope khi mất mạng hoặc server trả HTML; `AdminShell` hiện "Chưa kết nối được máy chủ".
5. **N-1**: ảnh WebP có nền trong suốt giữ WebP (Safari tự xuất PNG); chỉ dùng JPEG khi ảnh không có vùng trong suốt. Ảnh trong suốt vẫn quá 4MB thì báo lỗi rõ.
6. **F-4.2**: thu nhỏ ảnh đánh giá trước khi tải; dùng state mới nhất khi thêm ảnh.
7. Chạy luồng admin trên trình duyệt (đăng nhập, sửa sản phẩm, tải ảnh), rồi push cùng commit `b081304`.

### Đợt 2 — Dữ liệu đầu vào và bảo mật nhỏ (backend, không migration) — đã sửa 2026-12-13
1. **S-6**: `validate.ts` chỉ trả `type, path, msg, location`.
2. **S-9**: kiểm tra kiểu và độ dài cho auth, contact, báo giá, settings, thông số danh mục, địa chỉ giao; số tiền chốt phải là số nguyên trong giới hạn. Body JSON mặc định 256KB, riêng blog và bản tin 10MB.
3. **S-7**: một mã lỗi chung khi đặt lại mật khẩu (sửa cả frontend); so bcrypt với hash giả khi email không tồn tại. Form đăng ký vẫn báo "email đã đăng ký" vì khách cần biết.
4. **S-1 (báo giá)**: chỉ nhận sản phẩm đang bán của đúng brand.
5. **S-5**: ảnh admin kiểm tra magic bytes; Cloudinary chỉ nhận ảnh JPG / PNG / WebP. Bỏ EXIF ảnh đánh giá.
6. **S-2**: `seedAdmin.ts` gọi `assertLocalDatabase` trước khi mở kết nối.
7. **S-16**: giới hạn riêng số lần đặt hàng theo tài khoản.
8. **S-14, S-17**: bỏ `'*': ['style']`; production từ chối secret ngắn; JWT chỉ nhận HS256.

### Đợt 3 — Đơn hàng, kho, transaction (backend, không migration, có race test) — đã sửa 2026-12-13
1. **T-2**: từng đơn có try/catch, giới hạn và thứ tự mỗi lượt, đếm sau khi commit.
2. **T-1**: thu hồi và cấp token mới trong một transaction.
3. **T-3**: `addItem` giữ khoá giỏ trong một transaction; tối đa 50 món khác nhau.
4. **T-4**: từ chối xoá (409) khi còn hàng giữ cho đơn; khoá `Product` trước `ProductVariant`.
5. **S-8**: admin gửi `updatedAt` đã xem khi Duyệt / Ẩn; khác thì 409 và tải lại. Dùng cột có sẵn.
6. **T-5**: khoá danh mục gốc khi tạo / chuyển / xoá / sắp xếp; `subtreeHeight` chống vòng.
7. **T-9**: sort khi xác nhận / huỷ; trạng thái thanh toán khi huỷ; map lỗi Prisma thành 404 / 409 / 503; mã đơn bằng `randomInt` và thử lại khi trùng; transaction cho quên mật khẩu.
8. **T-8**: endpoint lưu sản phẩm và biến thể trong một transaction; sắp xếp ảnh một lần gọi.

### Đợt 4 — Migration và bản tin (bắt buộc xong trước khi bật Brevo) — đã sửa 2026-12-13
1. **T-6**: kiểm tra `CONFIRMED` ngay lúc gửi, bỏ các thư còn chờ khi huỷ nhận tin, thêm điều kiện `attempts`, hạn mức tính cả thư đang gửi.
2. Index `Order(brandSlug, createdAt, id)` và index một phần cho đơn chờ thanh toán quá hạn.
3. FK `Category.parentId` và `RefreshToken.userId`, unique `tokenHash`; dọn token hết hạn. Kiểm tra dữ liệu live trước khi thêm ràng buộc.
4. Bỏ script `db:push` (đã làm ở đợt 5).

Rollback: mỗi migration có khối ROLLBACK; chỉ thêm index / ràng buộc, không xoá dữ liệu.

### Đợt 5 — Hoàn thiện và vận hành — đã sửa 2026-12-13 (bỏ S-13)
1. **F-3**: trang 404 / lỗi tiếng Việt, loading; timeout khi gọi API (phải dài hơn thời gian Render thức dậy); khối "Bài viết liên quan" lỗi thì bỏ qua.
2. **S-11**: security headers; CSP chạy report-only trước.
3. **S-12, S-13**: cookie Secure theo HTTPS; allowlist admin theo method và path.
4. **F-6**: tắt server chờ worker; GitHub Actions chạy typecheck, lint, test; test luồng đăng nhập → giỏ → đặt hàng.
5. **F-5**: phân trang đơn hàng theo tổng số; ẩn menu admin tới khi xác thực xong.

### Đợt 6 — Các mục bị sót khi lập kế hoạch — đã sửa 2026-12-13
S-15, S-16 (theo email), S-18, S-19, F-4.3, F-4.4, T-9.2 (đăng ký), T-9.5 (chiều nhập / xuất, ảnh thư viện). Tối ưu F-5: xong ngày 2026-12-14 (xem `docs/PROGRESS.md`). Dọn file thừa (F-6.4): xong cùng ngày.

### Chưa nên làm
- Phân quyền admin theo brand (S-1) và Idempotency-Key theo brand (T-7): làm khi có cửa hàng thứ hai.
- Redis cho rate limit: làm khi chạy từ 2 instance.
- Chuyển `tsx` sang build `dist/`: chưa có số đo cho thấy cần.

## 3. Quyết định của chủ dự án (2026-12-13)
1. **S-3**: giữ `backend/.env.supabase` trên máy (file không nằm trong git).
2. **Đợt 3, huỷ đơn chuyển khoản**: đơn chưa trả tiền chuyển sang `EXPIRED`; đơn đã trả tiền chuyển sang trạng thái mới "chờ hoàn tiền".
3. **Đợt 5**: dùng script Chrome như hiện nay, không cài Playwright; bỏ S-13.
