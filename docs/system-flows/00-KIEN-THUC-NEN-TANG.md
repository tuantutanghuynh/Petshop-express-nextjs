# TẬP 00: GIẢI NGỐ CÁC KHÁI NIỆM & TRỤ CỘT KIẾN TRÚC CỐT LÕI
## (System Architecture & E-Commerce Engineering Fundamentals)

> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
>
> **Mục tiêu bài học:**  
> Dành cho người chưa từng làm việc với hệ thống lớn. Bài viết này sẽ "bình dân học vụ" hóa toàn bộ các khái niệm hóc búa nhất của một hệ thống bán hàng thực chiến: Concurrency (Xử lý đồng thời), Bán khống, Khóa dòng (Row Locking), Deadlock, Sổ cái kế toán kép, Tính lũy linh (Idempotency), Máy trạng thái (State Machine), SEO 308 và Bộ nhớ đệm On-Demand ISR.

---

## 🏢 1. Phân Lập Đa Thương Hiệu (Multi-Tenant Brand Isolation)

### 1.1. Ví dụ đời thực
Hãy tưởng tượng một tòa nhà trung tâm thương mại cao tầng. Hệ thống móng nhà, thang máy, đường điện và nước được dùng chung. Nhưng mỗi tầng hoặc mỗi ki-ốt lại là một thương hiệu độc lập (ví dụ: ki-ốt thời trang A và ki-ốt bánh kẹo B). Khách bước vào ki-ốt nào thì chỉ thấy hàng hóa, nhân viên và hóa đơn của ki-ốt đó, không thể nào cầm hóa đơn ki-ốt B sang ki-ốt A để đòi đồ.

### 1.2. Vấn đề trong phần mềm
Backend của dự án phục vụ chung nhiều storefront trên cùng một database: shop thú cưng **Woofle & Meowcaron** (slug `petshop`, `BRAND_SLUG` trong `frontend-petshop/lib/site.ts`) và một shop gốm cũ (`gomsu`, di sản đa thương hiệu).
- Nếu mỗi cửa hàng dựng một Server và một Database riêng: Chi phí duy trì cực kỳ tốn kém, khó nâng cấp mã nguồn đồng loạt.
- Nếu gộp chung: Làm sao bảo đảm nhân viên cửa hàng này không nhìn thấy đơn hàng của cửa hàng kia? Làm sao bảo đảm khách đặt hàng bên web A thì sản phẩm không bị hiển thị nhầm sang web B?

### 1.3. Giải pháp kỹ thuật trong hệ thống
Hệ thống sử dụng mô hình **Shared Database, Shared Schema with Discriminator Column**:
1. Mỗi thương hiệu là một **danh mục gốc** (`Category` có `parentId = null`, ví dụ `petshop`); sản phẩm thuộc thương hiệu nào là do danh mục của nó nằm trong cây con của gốc đó. Các bảng giao dịch `Cart`, `Order`, `QuoteRequest` có thêm cột `brandSlug`.
2. Request giỏ hàng / đơn hàng / báo giá / admin gửi lên Express phải kèm Header HTTP:
   ```http
   X-Brand-Slug: petshop
   ```
   Trình duyệt không tự gửi header này: Next.js BFF gắn nó khi chuyển tiếp (`frontend-petshop/lib/bff/session.ts`).
3. Middleware `backend/middlewares/resolveBrand.ts` đọc Header này:
   - Thiếu header → `400 BRAND_REQUIRED`; slug không phải danh mục gốc → `404 BRAND_NOT_FOUND`.
   - Gắn `req.brand = { slug, categoryIds }` (`categoryIds` = toàn bộ cây danh mục của thương hiệu).
   - Controller tự thêm điều kiện: `WHERE "brandSlug" = req.brand.slug` cho giỏ / đơn / báo giá, hoặc `categoryId IN req.brand.categoryIds` khi admin đụng sản phẩm, danh mục (ngoài cây → 404).
$\rightarrow$ Kết quả: Toàn bộ dữ liệu của từng thương hiệu được ngăn cách an toàn tuyệt đối, dùng chung tài nguyên máy chủ nhưng không bao giờ "chạm mặt" nhau.

---

## ⚡ 2. Bán Khống (Overselling) & Xử Lý Đồng Thời (Concurrency)

### 2.1. Bán khống là gì? (Ví dụ đời thực)
Kho của bạn chỉ còn duy nhất **1 hộp hạt Royal Canin**.
Vào lúc 12:00:00.000, có 2 khách hàng là **Anh An** và **Chị Bình** cùng bấm nút "Đặt hàng".

Nếu lập trình ngây thơ theo kiểu:
```
Bước 1: Đọc số lượng tồn kho xem còn > 0 không?
Bước 2: Nếu còn, tạo đơn hàng.
Bước 3: Trừ số lượng tồn kho đi 1.
```

Điều gì sẽ xảy ra ở cấp độ mili-giây?

```mermaid
sequenceDiagram
    autonumber
    actor An as Khách hàng An
    participant API as Máy chủ Backend
    participant DB as Cơ sở dữ liệu (PostgreSQL)
    actor Binh as Khách hàng Bình

    An->>API: 1. Đặt mua 1 hộp
    API->>DB: 2. SELECT stockQuantity FROM Product WHERE id = 1
    DB-->>API: 3. Tồn kho = 1 (Còn hàng!)
    
    Note over Binh,DB: Chị Bình bấm ngay sau đó 1 phần nghìn giây
    Binh->>API: 4. Đặt mua 1 hộp
    API->>DB: 5. SELECT stockQuantity FROM Product WHERE id = 1
    DB-->>API: 6. Tồn kho = 1 (Vẫn thấy còn hàng vì An chưa kịp trừ!)

    API->>DB: 7. Tạo đơn cho An & UPDATE stockQuantity = 0
    API->>DB: 8. Tạo đơn cho Bình & UPDATE stockQuantity = -1 (HOẶC 0)
    Note over API,DB: THẢM HỌA: Đã bán được 2 đơn nhưng kho chỉ có 1 sản phẩm!
```

Hiện tượng này trong khoa học máy tính gọi là **Race Condition** (Tranh chấp điều kiện) hay **TOCTOU** (*Time-Of-Check to Time-Of-Use* - Thời điểm kiểm tra khác thời điểm sử dụng). Khách hàng thanh toán xong nhưng không có hàng để giao, gây mất uy tín nghiêm trọng!

### 2.2. Giải pháp 1: Khóa dòng bi quan (`SELECT ... FOR UPDATE`)
Khi ai đó bắt đầu thao tác với một dòng dữ liệu (ví dụ: dòng Giỏ hàng của người đó), hệ thống sẽ ra lệnh cho cơ sở dữ liệu:
```sql
SELECT * FROM "Cart" WHERE "id" = 'cart_123' FOR UPDATE;
```
Từ khóa `FOR UPDATE` có nghĩa là: *"Hãy khóa chặt dòng này lại! Bất kỳ ai khác muốn đọc hoặc ghi vào dòng này đều phải xếp hàng đợi cho đến khi tôi hoàn thành toàn bộ công việc và bấm COMMIT giao dịch!"*.

### 2.3. Giải pháp 2: Cập nhật có điều kiện nguyên tử (Atomic Conditional Update)
Đối với kho hàng, thay vì đọc ra rồi tính toán trong code, ta đẩy thẳng phép tính xuống cho chính PostgreSQL thực hiện bằng **một câu lệnh duy nhất**:
```sql
UPDATE "ProductVariant"
SET "stockQuantity" = "stockQuantity" - 1
WHERE "id" = 'variant_456' 
  AND ("stockQuantity" - "reservedQuantity") >= 1;
```
- Nếu điều kiện `("stockQuantity" - "reservedQuantity") >= 1` thỏa mãn: PostgreSQL trừ ngay lập tức và trả về `Rows Affected = 1` (Thành công).
- Người thứ hai chạy lệnh này ngay sau đó: Điều kiện không còn đúng nữa, PostgreSQL trả về `Rows Affected = 0`. Backend lập tức phát hiện và báo lỗi ngay: *"Sản phẩm vừa hết hàng!"*.
$\rightarrow$ **Triệt tiêu hoàn toàn khả năng bán khống mà không cần khóa toàn bộ bảng sản phẩm!**

---

## 🛑 3. Deadlock (Khóa Chết) & Kỹ Thuật Sắp Xếp Tất Định (Deterministic Ordering)

### 3.1. Ví dụ đời thực: Cây cầu một làn xe
Hãy tưởng tượng một cây cầu hẹp chỉ vừa đúng 1 chiếc ô tô qua:
- Xe A đi từ bờ Đông sang bờ Tây, đã đi đến giữa cầu.
- Xe B đi từ bờ Tây sang bờ Đông, cũng đã đi đến giữa cầu.
- Hai xe đối đầu nhau, không ai chịu lùi, cả hai đứng im mãi mãi. Đó chính là **Deadlock**.

### 3.2. Deadlock xảy ra trong Database như thế nào?
Giả sử có 2 khách hàng mua giỏ hàng gồm 2 sản phẩm: Sản phẩm X và Sản phẩm Y.
- Khách 1: Giỏ hàng có [X, Y]. Giao dịch 1 khóa X trước, rồi xin khóa Y.
- Khách 2: Giỏ hàng có [Y, X]. Giao dịch 2 khóa Y trước, rồi xin khóa X.

```mermaid
flowchart TD
    T1["Giao dịch 1 (Khách A)"]
    T2["Giao dịch 2 (Khách B)"]
    ResX[("Dòng Sản Phẩm X")]
    ResY[("Dòng Sản Phẩm Y")]

    T1 -->|Đã giữ khóa| ResX
    T1 -.->|Đang chờ xin khóa| ResY
    T2 -->|Đã giữ khóa| ResY
    T2 -.->|Đang chờ xin khóa| ResX

    classDef locked fill:#ffcccc,stroke:#ff0000;
    classDef waiting fill:#fff2cc,stroke:#d6b656;
    class ResX,ResY locked;
```

Hậu quả: PostgreSQL sẽ phát hiện ra vòng tròn chờ đợi này và buộc phải "giết" (Rollback) một trong hai giao dịch với lỗi `40P01: deadlock detected`.

### 3.3. Giải pháp kỹ thuật: Sắp xếp có tính tất định (Deterministic Ordering)
Quy tắc vàng: **Mọi giao dịch trong toàn hệ thống, khi cần khóa nhiều mặt hàng, BẮT BUỘC phải sắp xếp danh sách các mặt hàng theo thứ tự ID tăng dần trước khi thực thi!**

```typescript
// backend/utils/orderItems.ts — mọi luồng đụng kho đều đi qua hàm này trước khi khóa:
export function inLockOrder<T extends { variantId: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => ((a.variantId ?? '') < (b.variantId ?? '') ? -1 : 1));
}
```
Bây giờ:
- Cả Khách 1 và Khách 2 đều bắt buộc phải xin khóa X trước, rồi mới được xin khóa Y.
- Ai đến trước sẽ khóa được X, người đến sau sẽ đứng chờ ở X. Không bao giờ có chuyện người giữ X chờ Y, người giữ Y chờ X nữa.
$\rightarrow$ **Deadlock bị triệt tiêu 100%!**

---

## 📖 4. Kiến Trúc Sổ Cái Kế Toán Kho Kép (Double-Entry Inventory Ledger)

### 4.1. Ví dụ đời thực: Sao kê tài khoản ngân hàng
Khi số dư tài khoản ngân hàng của bạn giảm từ 10 triệu xuống 8 triệu, ngân hàng không bao giờ chỉ đơn giản ghi đè con số `8.000.000` vào tài khoản của bạn.
Họ bắt buộc phải tạo ra một dòng biến động (lịch sử giao dịch):
- *Ngày 18/11/2026 14:00 - Trừ 2.000.000 VNĐ - Lý do: Chuyển khoản thanh toán tiền điện thoại.*

Nếu chỉ sửa con số số dư mà không có dòng lịch sử: Cuối tháng đối soát, làm sao biết 2 triệu đó đã đi đâu? Bị hacker rút trộm, nhân viên chỉnh sửa lén, hay do khách tiêu xài?

### 4.2. Áp dụng vào quản lý tồn kho thương mại điện tử (ADR-007)
Trong các dự án nghiệp dư, người ta thường làm:
```sql
UPDATE "ProductVariant" SET "stockQuantity" = 10 WHERE "id" = 'sp1';
```
Cách làm này là "tự sát" trong kinh doanh bán lẻ. Nếu tuần sau đếm kho thấy chỉ còn 7 cái, làm sao biết 3 cái kia bị hỏng, bị trộm, hay đã bán cho ai?

Hệ thống Petshop sử dụng **Kiến trúc Sổ cái biến động kho (`InventoryMovement`)**:
- Không bao giờ được phép thay đổi cột `stockQuantity` một cách đơn độc.
- Mọi thao tác tăng/giảm kho đều phải chạy trong một Transaction gồm 2 lệnh:
  1. Cập nhật `stockQuantity`.
  2. Ghi thêm một dòng vào bảng `InventoryMovement` gồm:
     - `variantId`: Sản phẩm nào?
     - `delta`: Thay đổi bao nhiêu? (Ví dụ: `-2` khi bán hàng, `+10` khi nhập kho, `-1` do chuột cắn hỏng).
     - `quantityAfter`: Tồn kho ngay sau khi thay đổi là bao nhiêu?
     - `reason`: Lý do (`OPENING` - Tồn đầu khi tạo biến thể, `PURCHASE` - Nhập, `DAMAGED` - Hỏng, `RETURN` - Khách trả, `OTHER` - Khác, `STOCKTAKE` - Kiểm kê, `SALE` - Bán (COD / chuyển khoản đã xác nhận), `CANCEL_RESTOCK` - Hủy đơn hoàn kho).
     - `sku`, `note`: SKU chụp lại tại thời điểm ghi (sổ vẫn còn khi biến thể bị xoá), ghi chú.
     - `userId` / `orderId`: Ai làm? Liên quan đơn hàng nào?
     - `seq`: Số thứ tự tăng dần tự động (để biết thứ tự chính xác từng sự kiện).

**Bất biến kế toán (Accounting Invariant):**
$$\sum \text{delta} \text{ (tổng toàn bộ lịch sử)} \equiv \text{stockQuantity hiện tại}$$
Lưu ý: lượng **giữ chỗ** cho đơn chuyển khoản (`reservedQuantity`) không phải biến động kho vật lý nên không ghi sổ. Các hàm ghi sổ nằm ở `backend/services/inventory.service.ts` (`claimForSale`, `recordSale`, `sellReserved`, `restockCancelled`, `adjustStockByAdmin`, `recordOpening`).

Bất kỳ lúc nào kiểm toán viên bấm nút đối chiếu, tổng các số cộng/trừ trong sổ cái phải bằng y xì con số đang hiển thị trên kệ. Nếu lệch dù chỉ 1 đơn vị, hệ thống sẽ báo động đỏ ngay lập tức!

---

## 🔁 5. Tính Lũy Linh (Idempotency Key)

### 5.1. Ví dụ đời thực: Nút bấm gọi thang máy
Khi đứng chờ thang máy ở tầng 1:
- Bạn bấm nút "Đi lên" $\rightarrow$ Đèn sáng, thang máy nhận lệnh.
- Bạn sốt ruột bấm thêm 5 lần nữa $\rightarrow$ Đèn vẫn sáng, thang máy vẫn chỉ cử đúng 1 buồng thang máy đến đón bạn, chứ không hề cử 5 cái thang máy tới cùng lúc.
Đó chính là tính chất **Lũy linh (Idempotent)**: Thực hiện 1 lần hay 100 lần thì kết quả cuối cùng vẫn như nhau, không gây ra tác dụng phụ ngoài ý muốn.

### 5.2. Vấn đề tại trang Checkout
Khách hàng bấm nút "Xác nhận đặt hàng":
1. Mạng 4G bị giật, vòng xoay loading quay mãi chưa thấy phản hồi.
2. Khách sốt ruột bấm liên tiếp 3 lần nữa!
3. Hoặc trình duyệt tự động gửi lại request (Browser Retry).
Nếu Backend không có cơ chế chặn: **3 đơn hàng sẽ được tạo ra, kho bị trừ 3 lần, và thẻ của khách bị quẹt 3 lần!**

### 5.3. Cơ chế hoạt động của `Idempotency-Key`

```mermaid
sequenceDiagram
    autonumber
    actor Client as Trình duyệt (CheckoutView)
    participant API as Next.js BFF (/api/orders) → Backend Express
    participant DB as PostgreSQL

    Note over Client: CheckoutView sinh 1 key cho mỗi lần mở trang checkout<br/>Idempotency-Key: "order_req_abc123"
    Client->>API: Lần 1: POST /api/orders → POST /api/v1/orders (Kèm Key)
    API->>DB: Khóa dòng Cart (FOR UPDATE), rồi kiểm tra (userId, idempotencyKey) đã có đơn chưa?
    DB-->>API: Chưa có!
    API->>DB: Trừ kho, tạo đơn hàng mới, lưu Key vào bảng Order
    DB-->>API: Tạo thành công đơn mã NP-261118-X9Z8Y1 (HTTP 201)
    Note over API,Client: Giả sử mạng bị đứt, gói tin phản hồi bị rơi trên đường đi!

    Note over Client: Khách bấm lại nút Đặt hàng lần 2<br/>Vẫn gửi kèm Idempotency-Key: "order_req_abc123"
    Client->>API: Lần 2: POST /api/v1/orders (Cùng Key)
    API->>DB: Khóa Cart, kiểm tra (userId, idempotencyKey)
    DB-->>API: ĐÃ TỒN TẠI đơn mã NP-261118-X9Z8Y1!
    API-->>Client: Trả về ngay lập tức kết quả của đơn cũ (HTTP 200)
    Note over Client: KHÔNG trừ kho thêm lần nào! Không tạo đơn trùng!
```

---

## 🔄 6. Máy Trạng Thái Hữu Hạn (Finite State Machine - FSM)

### 6.1. Khái niệm bình dân
Một chiếc quạt bàn có 4 nút: `Tắt`, `Số 1`, `Số 2`, `Số 3`.
- Bạn có thể bấm từ `Tắt` sang `Số 1`.
- Nhưng không một hệ thống nào cho phép một sản phẩm đã được giao thành công cho khách (`COMPLETED`), tiền đã vào túi, lại bỗng nhiên "nhảy ngược" về trạng thái "Chờ thanh toán" (`PENDING_PAYMENT`).

### 6.2. Ứng dụng trong Đơn hàng Petshop
Mỗi đơn hàng chỉ được phép chuyển trạng thái theo đúng các mũi tên được định nghĩa trước:

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: Khách chọn Chuyển khoản (Giữ hàng 24h)
    [*] --> CONFIRMED: Khách chọn COD (Trừ kho ngay)
    
    PENDING_PAYMENT --> CONFIRMED: Admin xác nhận đã nhận tiền (sellReserved)
    PENDING_PAYMENT --> CANCELLED: Admin hủy HOẶC Hết hạn 24h - worker releaseExpiredOrders (Nhả giữ chỗ)
    
    CONFIRMED --> PROCESSING: Admin đóng gói giao cho Shipper
    CONFIRMED --> CANCELLED: Admin hủy đơn (Hoàn lại kho vật lý; đã trả tiền → REFUND_PENDING)
    
    PROCESSING --> COMPLETED: Admin đánh dấu giao thành công (COD chuyển sang PAID)
    
    COMPLETED --> [*]
    CANCELLED --> [*]
```

Khách hàng hiện **không** tự hủy đơn được (chưa có route). Thời hạn giữ hàng là `PAYMENT_WINDOW_HOURS = 24` (`backend/constants/order.ts`), bảng chuyển trạng thái là `ORDER_TRANSITIONS` cùng file.

**Nguyên tắc cốt tử:** Bất kỳ hàm nào muốn đổi trạng thái đơn hàng đều phải chạy qua hàm kiểm tra nghiêm ngặt `assertTransition(from, to)`, **và** câu UPDATE còn kèm điều kiện trạng thái cũ (đơn vừa bị đổi bởi thao tác khác → `409 ORDER_STATE_CHANGED`). Nếu ai đó cố tình gửi lệnh chuyển từ `CANCELLED` sang `PROCESSING`, hệ thống sẽ ném lỗi ngay: `409 INVALID_STATE_TRANSITION` để bảo vệ sự trong sạch của dữ liệu.

---

## 🔗 7. Bảo Toàn Sức Mạnh SEO Bằng Chuyển Hướng Vĩnh Viễn (HTTP 308 Permanent Redirect)

### 7.1. Bài toán SEO trong E-commerce
Một sản phẩm có đường dẫn cũ là: `/san-pham/thuc-an-cho-cho-con`.
Đường dẫn này đã được Google index suốt 2 năm, đứng Top 1 tìm kiếm, mỗi ngày mang về hàng trăm lượt click mua hàng.
Hôm nay, chủ cửa hàng vào đổi tên sản phẩm cho hay hơn: `/san-pham/pate-royal-canin-cho-cho-con`.

Nếu làm theo cách thông thường:
- Ai click vào link cũ trên Google sẽ gặp ngay trang trắng bệch: `404 Not Found`.
- Google bot quét thấy lỗi 404 sẽ lập tức xóa bay bài viết khỏi bảng xếp hạng tìm kiếm! Thiệt hại doanh thu vô cùng lớn.

### 7.2. Giải pháp kỹ thuật: Bảng lưu vết Redirect & Mã HTTP 308 (ADR-017, ADR-018)
Hệ thống tạo ra 2 bảng chuyên dụng: `ProductSlugRedirect` và `CategorySlugRedirect`.
1. Khi admin đổi slug từ `A` sang `B`:
   - Slug mới trong bảng `Product` đổi thành `B`.
   - Một dòng mới được chèn vào `ProductSlugRedirect`: `oldSlug = A`, `productId = <id sản phẩm>` (slug hiện tại luôn đọc từ `Product`, nên đổi tên nhiều lần vẫn trỏ đúng).
2. Khi khách hàng hoặc Google bot truy cập vào link `A`:
   - Trang `app/san-pham/[slug]/page.tsx` (Server Component) không tìm thấy sản phẩm `A`.
   - Next.js gọi `resolveProductSlug(A)` → `GET /api/v1/products/resolve/A`; backend tra `ProductSlugRedirect` và trả slug hiện tại (danh mục: `GET /api/v1/categories/resolve/:slug`).
   - Thấy `A` trỏ tới `B` $\rightarrow$ Next.js gọi `permanentRedirect()`, trả về mã phản hồi:
     ```http
     HTTP/1.1 308 Permanent Redirect
     Location: /san-pham/pate-royal-canin-cho-cho-con
     ```
3. Trình duyệt tự động chuyển khách sang trang mới trong tích tắc. Google bot hiểu rằng trang này đã đổi nhà mới vĩnh viễn và chuyển toàn bộ điểm uy tín (PageRank) sang link mới mà không mất một chút lưu lượng nào!

*(Tại sao dùng 308 mà không phải 301? Mã 301 có thể biến các request POST thành GET, trong khi 308 bảo toàn tuyệt đối phương thức HTTP ban đầu theo chuẩn RFC 7538).*

---

## ⚡ 8. Bộ Nhớ Đệm Tĩnh Tức Thì (Next.js On-Demand ISR Revalidation)

### 8.1. Nghịch lý của trang Web bán hàng
- **Nếu dùng Server-Side Rendering (SSR thuần):** Mỗi lần khách vào trang chủ, Server lại phải chạy hàng chục câu lệnh SQL để lấy danh mục, banner, sản phẩm hot. Khi có 10.000 người truy cập cùng lúc, Database sẽ bốc khói và sập web.
- **Nếu dùng Static Site Generation (SSG thuần):** Trang web chạy siêu nhanh như chớp vì đã sinh sẵn file HTML. Nhưng khổ nỗi: Admin vừa đổi giá sản phẩm từ 100k thành 80k, khách vào web vẫn thấy giá cũ 100k! Phải chờ build lại cả trang web 15 phút sau mới thấy giá mới!

### 8.2. Giải pháp On-Demand ISR (Incremental Static Regeneration)
Next.js 16 cung cấp cơ chế **Gắn thẻ bộ nhớ đệm (Cache Tags)**:
1. Khi trang web tải danh sách sản phẩm (`frontend-petshop/services/catalog.ts` → `apiFetch` trong `lib/apiClient.ts`), nó đính kèm thẻ nhận diện:
   ```typescript
   apiFetch(`/products?${params}`, { next: { revalidate: 300, tags: ['products'] } });
   ```
   Next.js lưu kết quả này thành file HTML tĩnh siêu nhẹ. Khách hàng truy cập sẽ nhận được trang web trong 0.05 giây.
2. Khi Admin vào trang quản trị bấm nút "Lưu thay đổi sản phẩm":
   - Ngay sau khi API lưu thành công, trang admin gọi `revalidateStorefront(['products'])` (`frontend-petshop/lib/adminRevalidate.ts`) → `POST /api/revalidate` (route handler của Next.js, kiểm tra với backend rằng cookie phiên là của admin):
     ```typescript
     revalidateTag(tag, { expire: 0 });
     ```
   - Next.js lập tức đánh dấu cache của thẻ `'products'` hết hạn; khách tiếp theo nhận dữ liệu mới. Nếu bước này lỗi, cache vẫn tự hết hạn sau tối đa 5 phút (`revalidate: 300`).
$\rightarrow$ **Khách hàng vừa được trải nghiệm tốc độ tên lửa của trang tĩnh, vừa nhìn thấy dữ liệu mới nhất của admin ngay trong lần tải trang tiếp theo!**

---
*Nắm vững 8 trụ cột trên là bạn đã có trong tay chiếc chìa khóa vạn năng để tự tin khám phá chi tiết từng Flow trong các tập tiếp theo!*
