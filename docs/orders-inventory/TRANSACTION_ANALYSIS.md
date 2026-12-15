# Báo Cáo Phân Tích Toàn Diện Kiến Trúc & Các Transaction Trong Dự Án (Transaction Architecture & Concurrency Analysis)

> **Dự án:** Petshop E-Commerce (Express 5 + PostgreSQL 15+ / Prisma 7.9 + Next.js 16)  
> **Tài liệu tham chiếu liên quan:** [`CONCURRENCY_AND_STOCK_CONTROL.md`](CONCURRENCY_AND_STOCK_CONTROL.md), [`INVENTORY_LEDGER.md`](INVENTORY_LEDGER.md), [`ORDER_IDEMPOTENCY.md`](ORDER_IDEMPOTENCY.md), [`../security/AUTHENTICATION.md`](../security/AUTHENTICATION.md)  
> **Thời điểm lập báo cáo:** Tháng 11/2026 — **Cập nhật:** 2026-12-15 (đối chiếu code sau ADR-030 → ADR-034; vị trí ghi theo tên hàm vì số dòng thay đổi thường xuyên)

---

## Mục Lục
1. [Tổng Quan Kiến Trúc Transaction & Kiểm Soát Tranh Chấp](#1-tổng-quan-kiến-trúc-transaction--kiểm-soát-tranh-chấp)
2. [Bảng Phân Loại Toàn Bộ Transaction Trong Mã Nguồn](#2-bảng-phân-loại-toàn-bộ-transaction-trong-mã-nguồn)
3. [Phân Tích Chuyên Sâu Từng Mô Hình Transaction](#3-phân-tích-chuyên-sâu-từng-mô-hình-transaction)
   - [3.1. Interactive Transactions kết hợp Pessimistic Row Locking (`FOR UPDATE`)](#31-interactive-transactions-kết-hợp-pessimistic-row-locking-for-update)
   - [3.2. Atomic Conditional Updates (Optimistic Concurrency Control)](#32-atomic-conditional-updates-optimistic-concurrency-control)
   - [3.3. Double-Entry Immutable Inventory Ledger (Sổ cái kế toán kho kép)](#33-double-entry-immutable-inventory-ledger-sổ-cái-kế-toán-kho-kép)
   - [3.4. Idempotency Key Transaction (Chống tạo đơn trùng lặp)](#34-idempotency-key-transaction-chống-tạo-đơn-trùng-lặp)
   - [3.5. Batch Array Transactions (`prisma.$transaction([...])`)](#35-batch-array-transactions-prismatransaction)
   - [3.6. Background Worker Transactions (Claim Pattern & Multi-instance Safety)](#36-background-worker-transactions-claim-pattern--multi-instance-safety)
4. [Các Lỗ Hổng & Điểm Cần Cải Thiện (Gaps & Edge Cases)](#4-các-lỗ-hổng--điểm-cần-cải-thiện-gaps--edge-cases)
   - [4.1. `addItem` trong `cart.controller.ts` thiếu Transaction và Lock giỏ hàng — đã sửa](#41-additem-trong-cartcontrollerts-thiếu-transaction-và-lock-giỏ-hàng--đã-sửa)
   - [4.2. `rotateRefreshToken` trong `token.service.ts` chưa nguyên tử — đã sửa](#42-rotaterefreshtoken-trong-tokenservicets-chưa-nguyên-tử--đã-sửa)
   - [4.3. Hiệu năng của `reorderShopCategories` và `updateSettings`](#43-hiệu-năng-của-reordershopcategories-và-updatesettings)
   - [4.4. Nguy cơ phình Transaction trong `claimDueCampaigns`](#44-nguy-cơ-phình-transaction-trong-claimduecampaigns)
   - [4.5. Thiếu cơ chế Auto-Retry khi gặp Deadlock hoặc Serialization Failure](#45-thiếu-cơ-chế-auto-retry-khi-gặp-deadlock-hoặc-serialization-failure)
   - [4.6. Chuẩn bị kiến trúc Transaction cho Cổng thanh toán Online](#46-chuẩn-bị-kiến-trúc-transaction-cho-cổng-thanh-toán-online)
5. [Hướng Dẫn & Mã Nguồn Cải Thiện Cụ Thể](#5-hướng-dẫn--mã-nguồn-cải-thiện-cụ-thể)
6. [Tổng Kết Đánh Giá](#6-tổng-kết-đánh-giá)

---

## 1. Tổng Quan Kiến Trúc Transaction & Kiểm Soát Tranh Chấp

Trong hệ thống thương mại điện tử **Petshop-express-nextjs**, việc bảo đảm tính toàn vẹn dữ liệu (ACID: Atomicity, Consistency, Isolation, Durability) là tôn chỉ cốt lõi. Dự án vận hành trên cơ sở dữ liệu **PostgreSQL** kết hợp với **Prisma ORM 7** qua driver `@prisma/adapter-pg`.

### Các nguyên tắc kỹ thuật xuyên suốt:
1. **Mức độ cô lập mặc định (Isolation Level):** Sử dụng mức `Read Committed` mặc định của PostgreSQL nhưng kết hợp khóa bi quan tường minh (`FOR UPDATE`) và cập nhật có điều kiện (`Conditional Updates`) để loại bỏ hoàn toàn các lỗi `Lost Update` và `Non-repeatable Read`.
2. **Triệt tiêu Deadlock bằng Thứ tự ID xác định (Deterministic Ordering):** Khi một transaction tác động lên nhiều dòng dữ liệu cùng loại (ví dụ: các biến thể sản phẩm trong đơn hàng), các dòng luôn được sắp xếp theo thứ tự `id` tăng dần trước khi thực hiện khóa hoặc ghi.
3. **Phân tách nhiệm vụ giữa Tiền mặt (COD) và Chuyển khoản (Bank Transfer):**
   - Đơn COD: Trừ trực tiếp `stockQuantity` ngay tại thời điểm checkout và ghi nhận dòng sổ cái `SALE`.
   - Đơn Chuyển khoản: Tăng `reservedQuantity` (giữ chỗ tạm thời trong 24 giờ). Khi admin xác nhận thanh toán mới chính thức trừ kho vật lý.
4. **Bất biến sổ cái kho (ADR-007):** Không bao giờ ghi đè số lượng tồn kho tùy tiện. Mọi biến động vật lý đều được ghi thành một dòng mới trong sổ cái `InventoryMovement` trong cùng một transaction.

---

## 2. Bảng Phân Loại Toàn Bộ Transaction Trong Mã Nguồn

| STT | Nhóm Nghiệp Vụ | Vị Trí Mã Nguồn | Loại Kỹ Thuật | Tác Vụ Cụ Thể & Khóa Dữ Liệu |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Đặt hàng | `backend/controllers/order.controller.ts` → `createOrder` | Interactive Tx + Pessimistic Lock | Khóa giỏ hàng `FOR UPDATE`, kiểm tra Idempotency Replay, sắp xếp biến thể (`inLockOrder`), khấu trừ / giữ tồn kho có điều kiện, tạo đơn hàng snapshot, ghi sổ cái `SALE` (COD), xóa giỏ hàng. Bọc trong `withFreshCode` (chạy lại khi trùng mã đơn). `timeout: 15000`. |
| **2** | Xác nhận thanh toán | `order.controller.ts` → `confirmPayment` | Interactive Tx + Conditional Update | `assertTransition` → claim đơn bằng `updateMany` có điều kiện trạng thái → `CONFIRMED`/`PAID`, giảm `reservedQuantity` và `stockQuantity` (`sellReserved`), ghi sổ cái `SALE`. |
| **3** | Hủy đơn hàng | `order.controller.ts` → `cancelOrder` | Interactive Tx + Conditional Update | `assertTransition` → claim `CANCELLED` có điều kiện; đơn chờ chuyển khoản: nhả `reservedQuantity`, `paymentStatus = EXPIRED`; đơn đã trừ kho: `restockCancelled` + sổ cái `CANCEL_RESTOCK`; đã trả tiền → `REFUND_PENDING` (ADR-031). |
| **4** | Cập nhật giao hàng | `order.controller.ts` → `updateFulfilmentStatus` | Interactive Tx + Conditional Update | `CONFIRMED → PROCESSING → COMPLETED`; hoàn tất đơn COD thì đánh dấu `PAID` + `paidAt`. |
| **4b** | Đánh dấu đã hoàn tiền | `order.controller.ts` → `markRefunded` | Conditional Update (không cần Tx) | `REFUND_PENDING → REFUNDED` bằng một câu `updateMany` có điều kiện. |
| **5** | Dọn đơn quá hạn | `backend/workers/releaseExpiredOrders.ts` → `releaseOrder` | Interactive Tx + Conditional Claim | Quét đơn chuyển khoản quá hạn (`PAYMENT_WINDOW_HOURS = 24`), claim đơn bằng conditional UPDATE (`CANCELLED` / `EXPIRED`), giảm `reservedQuantity` theo `inLockOrder`. Mỗi đơn một transaction, chạy an toàn đa instance. |
| **6** | Quản lý kho Admin | `backend/controllers/product.controller.ts` → `createStockMovement` → `inventory.service.ts:adjustStockByAdmin` | Interactive Tx + Pessimistic Lock | Admin điều chỉnh kho (`ADJUST`) hoặc kiểm kê (`STOCKTAKE`). Khóa biến thể `FOR UPDATE`, từ chối nếu thấp hơn `reservedQuantity`, cập nhật kho và ghi sổ cái. |
| **7** | Tạo sản phẩm | `product.controller.ts` → `create` | Interactive Tx | Tạo `Product`, tạo danh sách `ProductVariant`, ghi số dư mở sổ cái `OPENING`, tính toán lại `minPrice`, tạo `ProductImage`. |
| **8** | Sửa sản phẩm / đổi slug | `backend/services/productAdmin.service.ts` → `updateProduct` | Interactive Tx + Pessimistic Lock | `lockProduct` rồi ghi các trường; đổi slug thì lưu slug cũ vào `ProductSlugRedirect` để chuyển hướng 308. |
| **8b** | Lưu form sản phẩm một lần | `productAdmin.service.ts` → `saveProductForm` (`PATCH /products/:id/with-variants`) | Interactive Tx + Pessimistic Lock | ADR-031: khóa `Product`, sửa biến thể cũ theo `inLockOrder`, thêm biến thể mới (+ `OPENING`), `refreshMinPrice`. Tất cả hoặc không gì. |
| **8c** | Sắp xếp ảnh sản phẩm | `productAdmin.service.ts` → `reorderImages` | Interactive Tx + Pessimistic Lock | Khóa `Product`, từ chối nếu danh sách ảnh không khớp (`REORDER_MISMATCH`). |
| **9** | Cập nhật giá biến thể | `product.controller.ts` → `updateVariant` | Interactive Tx + Pessimistic Lock | Khóa dòng `Product` cha `FOR UPDATE` (`lockProduct`), cập nhật `ProductVariant`, tính và lưu lại `Product.minPrice`. |
| **10** | Xóa sản phẩm | `product.controller.ts` → `remove` | Interactive Tx + Pessimistic Lock | Khóa `Product` rồi các `ProductVariant` (`assertNothingHeld`, 409 `VARIANT_HAS_PENDING_ORDERS` nếu đang giữ hàng), xóa `ProductImage`, `ProductVariant`, `Product`. |
| **11** | Thêm biến thể | `product.controller.ts` → `addVariant` | Interactive Tx + Pessimistic Lock | Khóa `Product` cha `FOR UPDATE`, tạo `ProductVariant`, ghi sổ cái `OPENING`, cập nhật `minPrice`. |
| **12** | Xóa biến thể | `product.controller.ts` → `removeVariant` | Interactive Tx + Pessimistic Lock | Khóa `Product` cha `FOR UPDATE`, kiểm tra không xóa biến thể cuối cùng, `assertNothingHeld`, xóa biến thể và cập nhật lại `minPrice`. |
| **13** | Sản phẩm mua kèm | `backend/services/productRelated.service.ts` → `setRelated` | Batch Array Tx | Xóa danh sách gợi ý cũ và thêm danh sách `ProductRelated` mới theo thứ tự `position`. |
| **14** | Thay đổi cây danh mục (tạo / sửa + đổi slug / xóa / sắp xếp) | `backend/services/categoryAdmin.service.ts` → `changeTree` (dùng bởi `createShopCategory`, `updateShopCategory`, `deleteShopCategory`, `reorderShopCategories`) | Interactive Tx + Pessimistic Lock | Khóa danh mục gốc của shop `FOR NO KEY UPDATE` rồi đọc lại cây (ADR-031). Đổi slug lưu `CategorySlugRedirect`; xóa thì khóa thêm danh mục đó, xóa `CategoryAttribute` rồi `Category`; sắp xếp cập nhật `sortOrder` tuần tự trong cùng transaction. |
| **15** | Thêm vào giỏ hàng | `backend/controllers/cart.controller.ts` → `addItem` | Interactive Tx + Upsert lock | `INSERT ... ON CONFLICT` vào `Cart` (khóa luôn dòng giỏ), kiểm tra tối đa 50 dòng (`CART_FULL`), `INSERT ... ON CONFLICT` vào `CartItem` với trần 99 / dòng. |
| **16** | Sửa / xóa dòng giỏ hàng | `cart.controller.ts` → `updateItem`, `removeItem` | Interactive Tx + Pessimistic Lock | `lockCart` (`SELECT ... FOR UPDATE` dòng `Cart`, cùng khóa với checkout), rồi cập nhật / xóa `CartItem`. |
| **17** | Đăng ký | `backend/controllers/auth.controller.ts` → `register` | Interactive Tx | Tạo `User` và refresh token đầu tiên cùng lúc. |
| **18** | Xin link đặt lại mật khẩu | `auth.controller.ts` → `requestPasswordReset` | Interactive Tx + Pessimistic Lock | `lockUser`, xóa token reset cũ, tạo token mới (hạn 1 giờ). |
| **19** | Đặt lại mật khẩu | `auth.controller.ts` → `resetPassword` | Interactive Tx + Conditional Delete | `lockUser`, xóa token reset một lần (`count === 1`), cập nhật mật khẩu, thu hồi toàn bộ Refresh Token của user. |
| **19b** | Xoay refresh token | `backend/services/token.service.ts` → `rotateRefreshToken` | Interactive Tx + Pessimistic Lock + Conditional Update | `lockUser`, thu hồi token cũ có điều kiện, phát hiện reuse, cấp token mới — tất cả trong một transaction (ADR-031). |
| **20** | Sửa đánh giá | `backend/services/review.service.ts` → `editReview` | Interactive Tx + Conditional Update | Chuyển đánh giá về `PENDING`, đồng thời trừ `reviewCount` và `ratingSum` trên `Product` nếu bài đánh giá trước đó đã duyệt. |
| **21** | Duyệt/Ẩn đánh giá | `backend/services/reviewModeration.service.ts` → `move` (`approveReview`, `hideReview`) | Interactive Tx + Conditional Update | Cập nhật trạng thái review (`APPROVED`/`HIDDEN`) có điều kiện `updatedAt` (409 `REVIEW_CHANGED`), đồng thời tăng/giảm số sao và lượt đánh giá trên `Product`. |
| **22** | Hủy đăng ký tin | `backend/services/newsletter.service.ts` → `unsubscribe` | Interactive Tx | Cập nhật người đăng ký `UNSUBSCRIBED`, đánh dấu delivery, tăng `unsubscribeCount` trên chiến dịch. |
| **23** | Hủy gửi chiến dịch | `backend/services/newsletterCampaign.service.ts` → `cancelCampaign` | Interactive Tx | Dừng chiến dịch đang gửi hoặc đưa chiến dịch đã lên lịch về `DRAFT`. |
| **24** | Quét email bị kẹt | `backend/services/newsletterSend.service.ts` → `releaseStuck` | Interactive Tx | Đánh dấu delivery thất bại quá số lần cho phép sang `FAILED` và tăng `failedCount` của chiến dịch. |
| **25** | Worker nhận chiến dịch | `newsletterSend.service.ts` → `claimDueCampaigns` | Interactive Tx | Claim chiến dịch đến hạn sang `SENDING`, snapshot toàn bộ subscriber sang `NewsletterDelivery`, cập nhật `recipientCount`. |
| **26** | Cập nhật kết quả gửi email | `newsletterSend.service.ts` → `sendBatch` | Interactive Tx | Ghi nhận delivery thành công (`SENT`) hoặc thất bại (`FAILED` / trả về `PENDING`) và cập nhật bộ đếm trên `NewsletterCampaign`. |
| **27** | Cập nhật cài đặt CMS | `backend/controllers/setting.controller.ts` → `updateSettings` | Batch Array Tx | Thực hiện hàng loạt thao tác upsert các key-value `SiteSetting`. |
| **28** | Đồng bộ cây danh mục | `backend/scripts/categoryTree.ts` → `applyCategoryTree` | Interactive Tx | Seed cây danh mục cha - con theo thứ tự phân cấp. |
| **29** | Seed dữ liệu mẫu | `backend/scripts/petshopCatalog.ts` → `removeOldDemoCategories`, `seedPetshopCatalog` | Interactive / Batch Tx | Xóa danh mục cũ, tạo sản phẩm mẫu kèm biến thể và số dư sổ cái kho ban đầu. |

---

## 3. Phân Tích Chuyên Sâu Từng Mô Hình Transaction

### 3.1. Interactive Transactions kết hợp Pessimistic Row Locking (`FOR UPDATE`)
* **Vị trí tiêu biểu:** `order.controller.ts` (Checkout), `cart.controller.ts` (`lockCart` trong Update/Remove Item), `catalog.service.ts:lockProduct`, `token.service.ts:lockUser`, `categoryAdmin.service.ts:changeTree`.
* **Cơ chế hoạt động:** 
  Mở giao dịch tương tác và thực hiện câu lệnh SQL:
  ```sql
  SELECT "id" FROM "Cart" WHERE "userId" = $1 AND "brandSlug" = $2 FOR UPDATE;
  ```
  PostgreSQL sẽ áp dụng khóa độc quyền cấp dòng (*Row Exclusive Lock*) trên bản ghi giỏ hàng cho đến khi transaction hoàn tất (COMMIT hoặc ROLLBACK).
* **Ưu điểm:**
  * **Tuần tự hóa tuyệt đối (Serialization):** Ngăn chặn triệt để xung đột giữa các hành động đối kháng. Ví dụ: Người dùng không thể vừa sửa số lượng giỏ hàng ở Tab 1 trong khi Tab 2 đang tiến hành tạo đơn hàng.
  * **Giải quyết bài toán biến thể cha - con:** Khóa dòng `Product` cha khi cập nhật giá biến thể con giúp việc tính toán `minPrice` luôn chính xác, không bị đè bởi 2 admin sửa giá cùng lúc.
* **Nhược điểm:**
  * Nếu transaction giữ khóa lâu (ví dụ do xử lý logic tính toán phức tạp hoặc timeout cấu hình cao 15s), sẽ gây tắc nghẽn hàng đợi kết nối (Connection Pool Exhaustion).
  * Tiềm ẩn nguy cơ Deadlock nếu các tài nguyên bị khóa không theo một trật tự cố định. *(Dự án đã phòng thủ bằng thứ tự khóa cố định — ADR-031: `Product` trước `ProductVariant`, biến thể theo `variantId` qua `inLockOrder`, cây danh mục khóa danh mục gốc, refresh token khóa dòng `User`.)*

---

### 3.2. Atomic Conditional Updates (Optimistic Concurrency Control)
* **Vị trí tiêu biểu:** Trừ kho COD (`inventory.service.ts:claimForSale`), giữ kho Bank Transfer, chuyển trạng thái đơn hàng (`confirmPayment`, `cancelOrder`).
* **Cơ chế hoạt động:** 
  Không dùng câu lệnh `SELECT` để đọc rồi kiểm tra trong RAM ứng dụng, mà đẩy toàn bộ điều kiện kiểm tra vào mệnh đề `WHERE` của lệnh `UPDATE`:
  ```sql
  UPDATE "ProductVariant"
  SET "stockQuantity" = "stockQuantity" - $quantity
  WHERE "id" = $variantId AND ("stockQuantity" - "reservedQuantity") >= $quantity;
  ```
* **Ưu điểm:**
  * **Hiệu năng cực cao:** Không tốn chi phí khóa trước (no upfront lock). Engine cơ sở dữ liệu khóa dòng ở cấp độ vi giây trong khi thực thi lệnh.
  * **Ngăn chặn bán khống (Anti-Overselling) tuyệt đối:** Trong kịch bản Flash Sale, 100 request cùng tranh mua 1 sản phẩm cuối cùng thì duy nhất 1 câu lệnh trả về `rows affected = 1`, 99 câu còn lại trả về `0` và ném lỗi `OUT_OF_STOCK` an toàn.
  * **Đa tiến trình an toàn (Multi-worker resilience):** Giúp các tiến trình ngầm như `releaseExpiredOrders` có thể chạy song song trên nhiều node/container mà không bao giờ nhả kho 2 lần cho 1 đơn hàng.
* **Nhược điểm:**
  * Khi thất bại (0 dòng cập nhật), câu lệnh không trả về nguyên nhân cụ thể (thiếu hàng do bán hết hay do bị giữ chỗ) mà mã nguồn phải suy luận gián tiếp.

---

### 3.3. Double-Entry Immutable Inventory Ledger (Sổ cái kế toán kho kép)
* **Vị trí tiêu biểu:** [`backend/services/inventory.service.ts`](../../backend/services/inventory.service.ts).
* **Cơ chế hoạt động:**
  Tách biệt giữa kho vật lý (`stockQuantity`) và kho cam kết (`reservedQuantity`). Mỗi khi thay đổi kho vật lý, transaction bắt buộc phải thực hiện 2 thao tác song hành:
  1. Thay đổi số lượng trên `ProductVariant`.
  2. Ghi một bản ghi bất biến vào `InventoryMovement` mang theo `delta` âm/dương, `quantityAfter` và lý do (`reason`).
* **Ưu điểm:**
  * **Tính toàn vẹn kế toán:** `sum(delta) == stockQuantity` luôn đúng trên từng biến thể tại mọi thời điểm.
  * **Dấu vết kiểm toán (Audit Trail) bất tử:** Dù đơn hàng, người dùng hoặc biến thể bị xóa, bản ghi sổ cái vẫn được giữ nguyên (`ON DELETE SET NULL`) cùng SKU snapshot.
* **Nhược điểm:**
  * Bảng `InventoryMovement` sẽ phình to rất nhanh khi có số lượng đơn hàng lớn, đòi hỏi phải có chính sách lưu trữ phân vùng sau này.

---

### 3.4. Idempotency Key Transaction (Chống tạo đơn trùng lặp)
* **Vị trí tiêu biểu:** [`backend/controllers/order.controller.ts`](../../backend/controllers/order.controller.ts) (`createOrder`).
* **Cơ chế hoạt động:**
  Client gửi kèm header `Idempotency-Key`. Bên trong transaction, ngay sau khi khóa giỏ hàng, hệ thống kiểm tra sự tồn tại của cặp `(userId, idempotencyKey)`. Nếu đã có đơn hàng được tạo trước đó với key này, trả về ngay đơn hàng cũ kèm mã trạng thái HTTP 200 (Replay).
* **Ưu điểm:**
  * Giải quyết dứt điểm các tình huống: người dùng nhấn liên tiếp vào nút Đặt hàng (double click), thiết bị giật lag, hoặc rớt mạng khi response chưa kịp về đến client.
  * Tránh trường hợp khách hàng bị trừ kho và tạo 2 đơn hàng giống hệt nhau.
* **Nhược điểm:**
  * Hiện chỉ mới được áp dụng tại cổng thanh toán đơn hàng, chưa có ở các API nhạy cảm khác.

---

### 3.5. Batch Array Transactions (`prisma.$transaction([...])`)
* **Vị trí tiêu biểu:** `setting.controller.ts:updateSettings`, `productRelated.service.ts:setRelated`, `scripts/petshopCatalog.ts:removeOldDemoCategories`. (`reorderShopCategories` nay chạy trong interactive transaction của `changeTree`, không còn là batch array.)
* **Cơ chế hoạt động:** Truyền một danh sách các câu lệnh Prisma vào mảng.
* **Ưu điểm:**
  * Cú pháp ngắn gọn, dễ đọc, tự động rollback tất cả nếu một lệnh thất bại.
* **Nhược điểm:**
  * **Độ trễ mạng tích lũy (Sequential round-trips):** Prisma thực thi tuần tự từng câu lệnh trong mảng qua giao thức mạng tới PostgreSQL. Nếu danh sách có 100 bản ghi cần cập nhật, kết nối database sẽ bị giữ mở qua 100 chặng round-trip, làm chậm pool.

---

### 3.6. Background Worker Transactions (Claim Pattern & Multi-instance Safety)
* **Vị trí tiêu biểu:** `releaseExpiredOrders.ts`, `newsletterSend.service.ts`.
* **Cơ chế hoạt động:**
  Không gom toàn bộ các đơn hết hạn vào một transaction lớn. Thay vào đó, worker lặp qua từng phần tử và mở **mỗi phần tử một transaction riêng biệt**.
* **Ưu điểm:**
  * **Lỗi cô lập (Fault Isolation):** Một đơn hàng bị lỗi dữ liệu sẽ không chặn các đơn hàng hợp lệ khác được hoàn kho.
  * **Không giữ lock lâu:** Transaction mở ra và commit ngay trong vài miligiây.
* **Nhược điểm:**
  * Nhiều transaction nhỏ chạy liên tục sẽ tạo ra tải I/O ghi log (WAL) liên tục cho PostgreSQL nếu tần suất worker quá dày.

---

## 4. Các Lỗ Hổng & Điểm Cần Cải Thiện (Gaps & Edge Cases)

Dưới đây là các điểm rủi ro kỹ thuật được phát hiện trong mã nguồn cần được xem xét và khắc phục:

### 4.1. `addItem` trong `cart.controller.ts` thiếu Transaction và Lock giỏ hàng — **đã sửa**
* **Vị trí:** [`backend/controllers/cart.controller.ts`](../../backend/controllers/cart.controller.ts) (`addItem`).
* **Vấn đề cũ:** Thao tác thêm vào giỏ chạy 2 câu lệnh SQL riêng biệt: tạo `Cart` rồi tạo `CartItem`, không có transaction. Nếu checkout ở Tab 1 (`createOrder`) và thêm sản phẩm ở Tab 2 (`addItem`) xen nhau, món hàng mới thêm có thể bị xóa cùng giỏ mà không có trong đơn.
* **Hiện trạng:** Hai câu `INSERT ... ON CONFLICT` (`Cart` rồi `CartItem`) nay nằm trong cùng một `prisma.$transaction`; ghi dòng `Cart` đồng thời khóa nó, nên checkout cùng giỏ chạy trọn trước hoặc trọn sau. Thêm giới hạn 50 dòng / giỏ (`CART_FULL`, ADR-031).

---

### 4.2. `rotateRefreshToken` trong `token.service.ts` chưa nguyên tử — **đã sửa**
* **Vị trí:** [`backend/services/token.service.ts`](../../backend/services/token.service.ts) (`rotateRefreshToken`).
* **Vấn đề cũ:** Bước 1 `updateMany` thu hồi token cũ, Bước 2 gọi `issueRefreshToken` bên ngoài transaction. Restart / mất kết nối giữa hai bước làm người dùng bị đăng xuất; một replay rơi đúng giữa hai bước còn để lại token mới vẫn sống.
* **Hiện trạng (ADR-031):** Toàn bộ chạy trong một transaction sau `lockUser(tx, userId)` (`SELECT 1 FROM "User" ... FOR NO KEY UPDATE`): thu hồi có điều kiện (`revokedAt: null`, `expiresAt > now`), nếu 0 dòng mà token đã bị thu hồi thì thu hồi mọi phiên của user (reuse detection), ngược lại `issueRefreshToken(userId, tx)` trong cùng transaction.

---

### 4.3. Hiệu năng của `reorderShopCategories` và `updateSettings`
* **Vị trí:** `backend/services/categoryAdmin.service.ts` (`reorderShopCategories`) và `backend/controllers/setting.controller.ts` (`updateSettings`).
* **Vấn đề:** `updateSettings` dùng mảng `prisma.$transaction(upsertPromises)`; `reorderShopCategories` chạy vòng lặp `tx.category.update` trong `changeTree`. Cả hai đều gửi N câu lệnh tuần tự.
* **Rủi ro:** Khi danh sách danh mục hoặc cấu hình tăng lên, thời gian chiếm giữ transaction (và khóa danh mục gốc) kéo dài không đáng có. Với số danh mục cùng cấp hiện tại (vài chục) chưa phải vấn đề thực tế.

---

### 4.4. Nguy cơ phình Transaction trong `claimDueCampaigns`
* **Vị trí:** [`backend/services/newsletterSend.service.ts`](../../backend/services/newsletterSend.service.ts) (`claimDueCampaigns`).
* **Vấn đề:** Transaction claim chiến dịch thực hiện đọc toàn bộ subscriber ở trạng thái `CONFIRMED` và thực hiện `createMany` vào bảng `NewsletterDelivery`.
* **Rủi ro:** Khi danh sách người đăng ký lên tới hàng chục nghìn người, việc tải toàn bộ vào RAM và insert hàng loạt trong một transaction sẽ làm transaction bị quá thời gian timeout (thường mặc định 5s của Prisma) và gây áp lực lớn lên bộ nhớ database.

---

### 4.5. Thiếu cơ chế Auto-Retry khi gặp Deadlock hoặc Serialization Failure
* **Vấn đề:** Trong môi trường có độ tranh chấp cao, PostgreSQL có thể hủy một transaction với lỗi `40P01` (deadlock detected) hoặc `40001` (serialization failure).
* **Hiện trạng (ADR-031):** [`backend/middlewares/errorHandler.ts`](../../backend/middlewares/errorHandler.ts) đã đổi các lỗi tạm thời (Prisma `P2024`, `P2028`, `P2034`; PostgreSQL `40P01`, `40001`, `55P03`, `57014`) thành `503 TRY_AGAIN` thay cho 500. Backend **chưa** tự retry transaction — ADR-031 cố ý chưa làm vì chưa gặp deadlock thật.

---

### 4.6. Chuẩn bị kiến trúc Transaction cho Cổng thanh toán Online
* **Vấn đề:** Hiện tại dự án mới hỗ trợ COD và Chuyển khoản ngân hàng thủ công.
* **Khuyến nghị:** Khi tích hợp cổng thanh toán trực tuyến (VNPay, MoMo, ZaloPay, Stripe), cần thiết kế cơ chế **Webhook Idempotency Transaction** để bảo vệ hệ thống trước tình huống Gateway gửi IPN trùng lặp.

---

## 5. Hướng Dẫn & Mã Nguồn Cải Thiện Cụ Thể

### 5.1. Bọc `addItem` vào Transaction và tích hợp Lock giỏ hàng — **đã làm**
Đề xuất này đã được triển khai (xem mục 4.1). Code thật nằm ở `addItem` trong [`backend/controllers/cart.controller.ts`](../../backend/controllers/cart.controller.ts): khác bản đề xuất cũ ở chỗ không cần `SELECT ... FOR UPDATE` riêng (câu `INSERT ... ON CONFLICT DO UPDATE` vào `Cart` đã khóa dòng) và có thêm kiểm tra `MAX_CART_LINES`.

---

### 5.2. Nguyên tử hóa vòng đời Refresh Token trong `token.service.ts` — **đã làm**
Đề xuất này đã được triển khai (xem mục 4.2). Code thật ở `rotateRefreshToken` trong [`backend/services/token.service.ts`](../../backend/services/token.service.ts) dùng thêm `lockUser` và gộp kiểm tra hết hạn vào điều kiện `updateMany`.

---

### 5.3. Tối ưu Bulk Reorder bằng Single PostgreSQL Query (chưa làm)
Đề xuất cho hàm `reorderShopCategories` trong `backend/services/categoryAdmin.service.ts`. Lưu ý: code hiện tại chạy bên trong `changeTree` (khóa danh mục gốc, ADR-031) — mẫu dưới viết trước thay đổi đó; nếu áp dụng phải giữ câu UPDATE gộp bên trong `changeTree` và dùng `tx` thay cho `prisma`:

```typescript
export async function reorderShopCategories(s: Scope, parentId: string, ids: string[]): Promise<void> {
  if (!s.shopIds.includes(parentId)) throw notFound();
  const siblings = await prisma.category.findMany({ where: { parentId }, select: { id: true } });
  if (!sameMembers(ids, siblings.map((c) => c.id))) {
    throw new ApiError(422, 'REORDER_MISMATCH', 'Danh sách sắp xếp không khớp các danh mục cùng cấp');
  }

  // ✅ DÙNG 1 CÂU LỆNH DUY NHẤT THAY VÌ MẢNG NHIỀU PROMISE TUẦN TỰ
  const values = ids.map((id, index) => Prisma.sql`(${id}::text, ${index}::int)`);
  await prisma.$executeRaw`
    UPDATE "Category" AS c
    SET "sortOrder" = v.sort_order
    FROM (VALUES ${Prisma.join(values)}) AS v(id, sort_order)
    WHERE c.id = v.id`;
}
```

---

### 5.4. Xây dựng Helper tự động Retry khi gặp xung đột Transaction (chưa làm)
Đề xuất tạo file tiện ích `backend/utils/transactionRetry.ts` (file **chưa tồn tại**; ADR-031 tạm loại phương án tự retry). Mẫu dưới còn dùng `error: any` — nếu làm thật phải đổi sang `unknown` + kiểm tra kiểu theo quy định của dự án:

```typescript
import type { Prisma } from '@prisma/client';
import prisma from '../services/prisma';

export async function runWithTransactionRetry<T>(
  action: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { maxRetries?: number; delayMs?: number; timeoutMs?: number } = {}
): Promise<T> {
  const { maxRetries = 3, delayMs = 50, timeoutMs = 10000 } = options;
  let attempt = 0;

  while (true) {
    try {
      return await prisma.$transaction(action, { timeout: timeoutMs });
    } catch (error: any) {
      attempt++;
      // Mã lỗi Postgres: 40P01 = Deadlock detected, 40001 = Serialization failure
      const isTransient =
        error.code === 'P2034' || // Prisma transaction conflict
        error.message?.includes('deadlock') ||
        error.message?.includes('could not serialize');

      if (!isTransient || attempt >= maxRetries) {
        throw error;
      }

      // Exponential backoff có jitter ngẫu nhiên
      const backoff = delayMs * Math.pow(2, attempt) + Math.random() * 20;
      await new Promise((resolve) => setTimeout(resolve, backoff));
    }
  }
}
```

---

## 6. Tổng Kết Đánh Giá

Kiến trúc quản lý giao dịch của dự án **Petshop E-Commerce** được xây dựng với độ hoàn thiện cao, thể hiện tư duy thiết kế bài bản:
* **Điểm sáng lớn nhất:** Việc ứng dụng linh hoạt giữa **Pessimistic Locking (`FOR UPDATE`)** cho các đối tượng phiên giỏ hàng và **Atomic Conditional Updates** cho dòng tồn kho vật lý. Điều này giúp hệ thống đạt được cả hai mục tiêu: an toàn dữ liệu tuyệt đối trước các đợt bão request (Flash Sale) và giữ cho cơ sở dữ liệu hoạt động nhẹ nhàng, không bị treo lock.
* **Điểm cần lưu ý còn lại:** `addItem` và `rotateRefreshToken` đã được nguyên tử hóa (ADR-031). Còn lại: chuyển các tác vụ ghi mảng (bulk updates) sang câu lệnh SQL gộp, giới hạn kích thước transaction `claimDueCampaigns`, và cân nhắc tự retry khi gặp lỗi tạm thời nếu thực tế xuất hiện.
