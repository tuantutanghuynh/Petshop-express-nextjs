# TẬP 07: QUẢN TRỊ KHÁCH HÀNG & TƯ VẤN (ADMIN CRM & DEALS)
## (Deep-Dive Flows 33 - 35: Biến Khách Hàng Tiềm Năng Thành Doanh Thu & Kiểm Duyệt Đánh Giá)

> **Phân hệ:** Admin CRM, Telesale Quotes, Contact Messages & Review Moderation  
> **Các luồng đảm nhiệm:** Flow 33 $\rightarrow$ Flow 35  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/quoteRequest.controller.ts`  
> - `backend/controllers/contact.controller.ts`  
> - `backend/services/reviewModeration.service.ts`  
> - Giao diện: `/admin/bao-gia`, `/admin/lien-he`, `/admin/danh-gia` — trình duyệt gọi `/api/admin/<path>` (route BFF `frontend-petshop/app/api/admin/[...path]/route.ts`), Next.js chuyển tiếp tới Express `/api/v1/<path>` với access token lấy từ cookie httpOnly (ADR-029); backend vẫn kiểm tra `requireRole('admin')` ở từng route.

---

## 📑 MỤC LỤC TẬP 07
1. [Flow 33: Xử lý & Chốt đơn yêu cầu báo giá (Telesale Workflow & Doanh thu thực tế finalAmount)](#flow-33-xử-lý--chốt-đơn-yêu-cầu-báo-giá-telesale-workflow)
2. [Flow 34: Quản trị tin nhắn liên hệ (Hộp thư Inbox & Đánh dấu đã đọc)](#flow-34-quản-trị-tin-nhắn-liên-hệ)
3. [Flow 35: Kiểm duyệt & Phản hồi đánh giá sản phẩm (Duyệt/Ẩn bài, Tự động tính sao & Admin Reply)](#flow-35-kiểm-duyệt--phản-hồi-đánh-giá-sản-phẩm)

---

## FLOW 33: XỬ LÝ & CHỐT ĐƠN YÊU CẦU BÁO GIÁ (TELESALE WORKFLOW)

### 1. Bối cảnh đời thực: Chốt đơn bán lẻ giá trị cao
Khách hàng gửi yêu cầu tư vấn một gói thức ăn và chuồng trại trị giá khoảng 5.000.000 VNĐ.
Nhân viên Telesale mở màn hình `/admin/bao-gia`:
1. Thấy yêu cầu mới tinh ở trạng thái `NEW`.
2. Nhân viên nhấc điện thoại gọi cho khách: *"Dạ em chào anh Nam, em gọi từ Petshop tư vấn về gói chuồng và hạt cho chú cún Poodle ạ!"*.
3. Đổi trạng thái sang `CONTACTED` (Đang liên hệ tư vấn).
4. Khách đồng ý mua nhưng xin miễn phí vận chuyển 50.000đ và giảm thêm 100.000đ:
   - Tổng giá niêm yết: 5.000.000 VNĐ.
   - **Số tiền thỏa thuận thực tế (`finalAmount`):** 4.850.000 VNĐ.
5. Nhân viên nhập số tiền và bấm **"Chốt đơn thành công"** (`status = CLOSED`, `finalAmount`, `closedAt = now()`). Trường `note` là ghi chú của **khách** lúc gửi form, API cập nhật trạng thái không sửa nó (ghi chú nội bộ của nhân viên **(chưa làm)**).
6. Có thể "Mở lại" một báo giá đã chốt (đưa về `NEW` / `CONTACTED`): khi đó `finalAmount` và `closedAt` bị xóa về `null` — giao diện cảnh báo trước (ADR-034).
7. Hệ thống thống kê ngay (`GET /api/v1/quote-requests/admin/stats?from=&to=`): *"Hôm nay telesale đã chốt được 1 đơn với doanh thu thực tế 4.850.000đ"*.

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Nhân Viên Telesale
    participant BE as QuoteRequest Controller
    participant DB as PostgreSQL

    Staff->>BE: GET /api/v1/quote-requests/admin/list?status=NEW
    BE->>DB: Lấy danh sách yêu cầu mới nhất
    DB-->>BE: Mảng các Lead cần gọi
    BE-->>Staff: Hiển thị danh sách kèm số điện thoại & các món khách hỏi

    Staff->>BE: PATCH /api/v1/quote-requests/admin/{id}/status { status: 'CONTACTED' }
    BE->>DB: UPDATE QuoteRequest SET status = 'CONTACTED', finalAmount = NULL, closedAt = NULL<br/>WHERE id = ... AND brandSlug = ...
    
    Note over Staff: Nhân viên gọi điện tư vấn & thỏa thuận giá với khách

    Staff->>BE: PATCH /api/v1/quote-requests/admin/{id}/status { status: 'CLOSED', finalAmount: 4850000 }
    BE->>DB: UPDATE QuoteRequest SET status = 'CLOSED', finalAmount = 4850000, closedAt = NOW()<br/>WHERE id = ... AND brandSlug = ...
    DB-->>BE: Cập nhật thành công (count = 1)
    BE-->>Staff: HTTP 200 OK { id, status, finalAmount, closedAt }
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION updateStatus(brand, id, input):
    newStatus = input.status // "NEW", "CONTACTED", "CLOSED" (QUOTE_STATUS)
    finalAmount = input.finalAmount // Số tiền chốt thực tế

    IF newStatus NOT IN QUOTE_STATUS_VALUES:
        THROW ApiError(400, "INVALID_STATUS", "Trạng thái không hợp lệ.")
    END IF

    updateData = { status: newStatus }

    // Khi chốt thành công đơn hàng
    IF newStatus == "CLOSED":
        // Phải là số nguyên thật (không nhận null / "" vì Number(null) = 0)
        IF NOT isInteger(finalAmount) OR finalAmount < 0 OR finalAmount > MAX_DB_INT:
            THROW ApiError(400, "INVALID_AMOUNT", "Vui lòng nhập số tiền đã chốt.")
        END IF
        updateData.finalAmount = finalAmount
        updateData.closedAt = NOW()
    ELSE:
        // Mở lại báo giá: bỏ số tiền và thời điểm chốt cũ
        updateData.finalAmount = NULL
        updateData.closedAt = NULL
    END IF

    // Giới hạn theo storefront (X-Brand-Slug): báo giá của shop khác coi như không tồn tại
    result = Database.QuoteRequest.updateMany({
        where: { id: id, brandSlug: brand.slug },
        data: updateData
    })
    IF result.count == 0:
        THROW ApiError(404, "QUOTE_NOT_FOUND", "Không tìm thấy yêu cầu.")
    END IF

    RETURN ApiResponse.success({ id, ...updateData })
END FUNCTION
```

---

## FLOW 34: QUẢN TRỊ TIN NHẮN LIÊN HỆ

### 1. Bối cảnh đời thực: Hộp thư chăm sóc khách hàng
Khách hàng gửi thư hỏi về chính sách giao hàng hỏa tốc trong 2 giờ hoặc đề xuất hợp tác làm nhà phân phối hạt.
Quản trị viên vào `/admin/lien-he`:
- Xem danh sách thư theo 3 tab: **Chưa đọc** (mặc định, `isRead = false`, kèm số lượng), **Đã đọc**, **Tất cả** — `GET /api/v1/contact/admin/list?isRead=&page=&pageSize=20`.
- Trả lời khách bằng ứng dụng mail của chủ shop (link `mailto:`); website không tự gửi email.
- Bấm nút **"Đánh dấu đã đọc"** $\rightarrow$ `PATCH /api/v1/contact/admin/{id}/read` đặt `isRead = true` (không tự đánh dấu khi mở thư).
- Nếu phát hiện tin nhắn quảng cáo rác lọt qua được bẫy Bot $\rightarrow$ Admin bấm nút Xóa vĩnh viễn (`DELETE /api/v1/contact/admin/{id}`, có hộp xác nhận, không hoàn tác).

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION markAsRead(messageId):
    message = Database.ContactMessage.findUnique({ where: { id: messageId } })
    IF message IS NULL:
        THROW ApiError(404, "MESSAGE_NOT_FOUND", "Không tìm thấy tin nhắn")
    END IF

    // Đánh dấu đã đọc (chỉ chuyển false -> true một chiều)
    updated = Database.ContactMessage.update({
        where: { id: messageId },
        data: { isRead: true }
    })

    RETURN ApiResponse.success(updated)
END FUNCTION
```

---

## FLOW 35: KIỂM DUYỆT & PHẢN HỒI ĐÁNH GIÁ SẢN PHẨM

> [!IMPORTANT]
> Triết lý kiểm duyệt (ADR-027): **Chỉ ẩn bài đánh giá vì vi phạm tiêu chuẩn cộng đồng (chứa từ ngữ xúc phạm, chửi thề, để lộ số điện thoại cá nhân, spam link lừa đảo), TUYỆT ĐỐI KHÔNG ĐƯỢC ẨN BÀI CHỈ VÌ KHÁCH CHẤM 1 SAO!** Một hệ thống thương mại điện tử uy tín phải giữ nguyên những lời chê chân thật để khách hàng tin tưởng.

### 1. Hai thao tác kiểm duyệt then chốt & Thuật toán tính sao tự động
Trên bản ghi `Product`, ta lưu 2 con số:
- `reviewCount`: Tổng số lượt đánh giá đã được duyệt công khai.
- `ratingSum`: Tổng điểm sao của toàn bộ các bài đã duyệt.
- Điểm sao trung bình ngoài web sẽ được tính bằng công thức:
  $$\text{Số sao trung bình} = \frac{\text{ratingSum}}{\text{reviewCount}}$$

Thay vì mỗi lần khách vào web, Database phải chạy lệnh `SELECT AVG(rating) FROM ProductReview` (cực kỳ nặng nhọc khi có hàng ngàn đánh giá), hệ thống **cộng/trừ điểm sao ngay tại thời điểm Admin duyệt hoặc ẩn bài**:

| Thao tác Admin | Trạng thái bài đánh giá | Tác động lên `Product` |
| :--- | :--- | :--- |
| **Duyệt bài (`approveReview`)** | Từ `PENDING` hoặc `HIDDEN` $\rightarrow$ `APPROVED` | `reviewCount += 1`<br/>`ratingSum += rating` (Ví dụ: `+5`) |
| **Ẩn bài vi phạm (`hideReview`)** | Từ `APPROVED` $\rightarrow$ `HIDDEN` | `reviewCount -= 1`<br/>`ratingSum -= rating` (Trừ điểm sao ra) |
| **Ẩn bài chưa duyệt (`hideReview`)** | Từ `PENDING` $\rightarrow$ `HIDDEN` | Không thay đổi gì (vì trước đó chưa cộng sao). |

Trạng thái nguồn không hợp lệ (ví dụ duyệt một bài đã `APPROVED`) cũng trả `409 REVIEW_CHANGED`. Màn hình `/admin/danh-gia` liệt kê bài cũ nhất trước (`GET /api/v1/reviews/admin?status=&rating=`), menu admin hiện số bài chờ duyệt (`GET /api/v1/reviews/admin/pending-count`); sau mỗi thao tác admin gọi `revalidateStorefront(['reviews', 'products'])`.

### 2. Kỹ thuật chống xung đột đồng thời (Optimistic Locking)
Nếu 2 quản trị viên cùng mở màn hình duyệt bài:
- Admin A bấm Duyệt (cộng sao).
- Cùng mili-giây đó, Admin B bấm Ẩn bài.
Hàm `move()` sử dụng câu lệnh UPDATE có điều kiện:
```sql
UPDATE "ProductReview"
SET "status" = 'APPROVED'
WHERE "id" = reviewId AND "status" = currentStatus AND "rating" = currentRating AND "updatedAt" = seenUpdatedAt;
```
`seenUpdatedAt` là `updatedAt` của bản đánh giá mà admin đang nhìn (gửi trong body `{ updatedAt }`): nếu khách vừa sửa nội dung sau khi trang tải, admin không vô tình duyệt một nội dung chưa đọc.
Nếu một người đã thao tác trước, người thứ hai sẽ nhận ngay lỗi `409 REVIEW_CHANGED`. Điểm sao sản phẩm không bao giờ bị cộng/trừ sai lệch!

### 3. Phản hồi công khai của Quản trị viên (Admin Reply)
Dưới một bài đánh giá 1 sao phàn nàn: *"Giao hàng chậm quá, bao hạt bị rách góc"*, Admin viết câu phản hồi:
*"Petshop xin thành thật xin lỗi bạn. Tiệm đã gửi đổi ngay một bao hạt mới 100% kèm quà tặng tạ lỗi tới địa chỉ của bạn sáng nay rồi ạ!"*.
Lời phản hồi này được lưu vào cột `adminReply` (`PATCH /api/v1/reviews/admin/{id}/reply { reply }`), đính kèm thời điểm `adminReplyAt = now()`, hiển thị trang trọng ngay dưới đánh giá (khi bài đã duyệt) ngoài web, biến một trải nghiệm không tốt thành sự hài lòng tuyệt đối! Gửi `reply` rỗng hoặc `null` sẽ xóa phản hồi.

### 4. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên
    participant BE as ReviewModeration Service
    participant DB as PostgreSQL

    Admin->>BE: POST /api/v1/reviews/admin/{id}/approve { updatedAt }
    BE->>DB: 1. Đọc status, rating, updatedAt hiện tại của bài viết
    DB-->>BE: status = 'PENDING', rating = 5, productId = 'p1'
    
    Note over BE: BẮT ĐẦU TRANSACTION
    BE->>DB: 2. UPDATE ProductReview SET status = 'APPROVED', approvedAt = NOW()<br/>WHERE id = ... AND status = 'PENDING' AND rating = 5 AND updatedAt = seen
    
    alt Không cập nhật được dòng nào (Bị sửa đồng thời)
        BE-->>Admin: HTTP 409 REVIEW_CHANGED ("Tải lại trang")
    end

    Note over BE: 3. TỰ ĐỘNG CỘNG ĐIỂM SAO VÀO PRODUCT:
    BE->>DB: UPDATE Product SET reviewCount = reviewCount + 1, ratingSum = ratingSum + 5<br/>WHERE id = 'p1'
    
    Note over BE: COMMIT TRANSACTION
    BE-->>Admin: HTTP 200 OK (bản ghi đánh giá sau khi duyệt)
```

### 5. Mã giả (Pseudocode)

```typescript
// approveReview = move(id, ["PENDING", "HIDDEN"], "APPROVED", seen)
// hideReview    = move(id, ["PENDING", "APPROVED"], "HIDDEN", seen)
FUNCTION move(reviewId, allowedFrom, targetStatus, seen):
    // 1. Đọc trạng thái và số sao hiện tại
    current = Database.ProductReview.findUnique(reviewId)
    IF current IS NULL: THROW ApiError(404, "REVIEW_NOT_FOUND", "Không tìm thấy đánh giá") END IF
    IF current.status NOT IN allowedFrom: THROW ApiError(409, "REVIEW_CHANGED", ...) END IF

    TRANSACTION tx:
        // 2. Cập nhật với khóa lạc quan (Optimistic check)
        updateResult = tx.ProductReview.updateMany({
            where: {
                id: reviewId,
                status: current.status,
                rating: current.rating,
                updatedAt: seen ?? current.updatedAt
            },
            data: {
                status: targetStatus,
                // approvedAt chỉ được ghi khi duyệt; ẩn bài giữ nguyên giá trị cũ
                ...(targetStatus == "APPROVED" ? { approvedAt: NOW() } : {})
            }
        })

        IF updateResult.count != 1:
            THROW ApiError(409, "REVIEW_CHANGED", "Đánh giá vừa được thay đổi bởi quản trị viên khác")
        END IF

        // 3. Xác định hệ số cộng/trừ sao: +1, -1 hoặc 0
        sign = 0
        IF targetStatus == "APPROVED":
            sign = 1 // Duyệt bài (từ PENDING / HIDDEN): cộng sao
        ELSE IF current.status == "APPROVED":
            sign = -1 // Ẩn bài đã duyệt: trừ sao
        END IF

        // 4. Cập nhật bảng Product nếu có biến động sao
        IF sign != 0:
            tx.Product.update({
                where: { id: current.productId },
                data: {
                    reviewCount: { increment: sign },
                    ratingSum: { increment: sign * current.rating }
                }
            })
        END IF
    COMMIT tx

    RETURN tx.ProductReview.findUniqueOrThrow(reviewId) // bản ghi mới cho màn hình admin
END FUNCTION

FUNCTION replyToReview(reviewId, replyContent):
    // Route đã kiểm tra: chuỗi hoặc null, tối đa REVIEW_LIMITS.reply ký tự
    cleanText = trimText(replyContent) OR NULL // rỗng → NULL = xóa phản hồi

    result = Database.ProductReview.updateMany({
        where: { id: reviewId },
        data: {
            adminReply: cleanText,
            adminReplyAt: cleanText ? NOW() : NULL
        }
    })
    IF result.count == 0:
        THROW ApiError(404, "REVIEW_NOT_FOUND", "Không tìm thấy đánh giá")
    END IF

    RETURN ApiResponse.success(Database.ProductReview.findUniqueOrThrow(reviewId))
END FUNCTION
```

---
*Kết thúc Tập 07. Bạn đã nắm rõ quy trình quản trị khách hàng tiềm năng và nghệ thuật kiểm duyệt giữ trọn uy tín thương hiệu. Tiếp theo, hãy cùng khám phá hệ thống quản trị nội dung bài viết và cấu hình trang web tại [**Tập 08: QUẢN TRỊ NỘI DUNG CMS & SITE SETTINGS**](./08-ADMIN-CMS-NOI-DUNG-SETTINGS.md).*
