# TẬP 07: QUẢN TRỊ KHÁCH HÀNG & TƯ VẤN (ADMIN CRM & DEALS)
## (Deep-Dive Flows 33 - 35: Biến Khách Hàng Tiềm Năng Thành Doanh Thu & Kiểm Duyệt Đánh Giá)

> **Phân hệ:** Admin CRM, Telesale Quotes, Contact Messages & Review Moderation  
> **Các luồng đảm nhiệm:** Flow 33 $\rightarrow$ Flow 35  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/quoteRequest.controller.ts`  
> - `backend/controllers/contact.controller.ts`  
> - `backend/services/reviewModeration.service.ts`

---

## 📑 MỤC LỤC TẬP 07
1. [Flow 33: Xử lý & Chốt đơn yêu cầu báo giá (Telesale Workflow & Doanh thu thực tế finalAmount)](#flow-33-xử-lý--chốt-đơn-yêu-cầu-báo-giá)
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
5. Nhân viên ghi chú và bấm **"Chốt đơn thành công"** (`status = CLOSED`, `closedAt = now()`).
6. Hệ thống thống kê ngay: *"Hôm nay telesale đã chốt được 1 đơn với doanh thu thực tế 4.850.000đ"*.

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Nhân Viên Telesale
    participant BE as QuoteRequest Controller
    participant DB as PostgreSQL

    Staff->>BE: GET /api/v1/quote-requests?status=NEW
    BE->>DB: Lấy danh sách yêu cầu mới nhất
    DB-->>BE: Mảng các Lead cần gọi
    BE-->>Staff: Hiển thị danh sách kèm số điện thoại & các món khách hỏi

    Staff->>BE: PATCH /api/v1/quote-requests/{id} { status: 'CONTACTED' }
    BE->>DB: UPDATE QuoteRequest SET status = 'CONTACTED'
    
    Note over Staff: Nhân viên gọi điện tư vấn & thỏa thuận giá với khách

    Staff->>BE: PATCH /api/v1/quote-requests/{id} { status: 'CLOSED', finalAmount: 4850000, note: 'Khách đồng ý giảm 150k ship' }
    BE->>DB: UPDATE QuoteRequest SET status = 'CLOSED', finalAmount = 4850000, note = ..., closedAt = NOW()
    DB-->>BE: Cập nhật thành công
    BE-->>Staff: HTTP 200 OK ("Đã chốt đơn thành công!")
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION updateQuoteRequestStatus(id, input):
    newStatus = input.status // "NEW", "CONTACTED", "CLOSED"
    finalAmount = input.finalAmount // Số tiền chốt thực tế
    internalNote = input.note

    currentQuote = Database.QuoteRequest.findUniqueOrThrow(id)

    updateData = {
        status: newStatus,
        updatedAt: NOW()
    }

    IF internalNote IS NOT NULL:
        updateData.note = internalNote
    END IF

    // Khi chốt thành công đơn hàng
    IF newStatus == "CLOSED":
        IF finalAmount IS NULL OR finalAmount < 0:
            THROW ApiError(400, "INVALID_AMOUNT", "Vui lòng nhập số tiền chốt thực tế hợp lệ")
        END IF
        updateData.finalAmount = finalAmount
        updateData.closedAt = NOW()
    END IF

    updated = Database.QuoteRequest.update({
        where: { id: id },
        data: updateData
    })

    RETURN ApiResponse.success(updated)
END FUNCTION
```

---

## FLOW 34: QUẢN TRỊ TIN NHẮN LIÊN HỆ

### 1. Bối cảnh đời thực: Hộp thư chăm sóc khách hàng
Khách hàng gửi thư hỏi về chính sách giao hàng hỏa tốc trong 2 giờ hoặc đề xuất hợp tác làm nhà phân phối hạt.
Quản trị viên vào `/admin/lien-he`:
- Xem toàn bộ danh sách thư gửi đến, thư mới chưa đọc sẽ được in đậm (`isRead = false`).
- Bấm vào xem chi tiết nội dung thư.
- Hệ thống tự động đánh dấu `isRead = true` (làm mờ thư để biết đã xử lý).
- Nếu phát hiện tin nhắn quảng cáo rác lọt qua được bẫy Bot $\rightarrow$ Admin bấm nút Xóa vĩnh viễn.

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION markContactMessageAsRead(messageId):
    message = Database.ContactMessage.findUnique({ where: { id: messageId } })
    IF message IS NULL:
        THROW ApiError(404, "NOT_FOUND", "Không tìm thấy tin nhắn liên hệ")
    END IF

    // Đánh dấu đã đọc (chỉ chuyển từ false -> true một chiều)
    IF NOT message.isRead:
        Database.ContactMessage.update({
            where: { id: messageId },
            data: { isRead: true }
        })
    END IF

    RETURN ApiResponse.success({ message: "Đã đánh dấu đã đọc" })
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

### 2. Kỹ thuật chống xung đột đồng thời (Optimistic Locking)
Nếu 2 quản trị viên cùng mở màn hình duyệt bài:
- Admin A bấm Duyệt (cộng sao).
- Cùng mili-giây đó, Admin B bấm Ẩn bài.
Hàm `move()` sử dụng câu lệnh UPDATE có điều kiện:
```sql
UPDATE "ProductReview"
SET "status" = 'APPROVED'
WHERE "id" = reviewId AND "status" = currentStatus AND "rating" = currentRating;
```
Nếu một người đã thao tác trước, người thứ hai sẽ nhận ngay lỗi `409 REVIEW_CHANGED: "Đánh giá vừa được xử lý bởi thao tác khác!"`. Điểm sao sản phẩm không bao giờ bị cộng/trừ sai lệch!

### 3. Phản hồi công khai của Quản trị viên (Admin Reply)
Dưới một bài đánh giá 1 sao phàn nàn: *"Giao hàng chậm quá, bao hạt bị rách góc"*, Admin viết câu phản hồi:
*"Petshop xin thành thật xin lỗi bạn. Tiệm đã gửi đổi ngay một bao hạt mới 100% kèm quà tặng tạ lỗi tới địa chỉ của bạn sáng nay rồi ạ!"*.
Lời phản hồi này được lưu vào cột `adminReply`, đính kèm thời điểm `adminReplyAt = now()`, hiển thị trang trọng ngay dưới đánh giá ngoài web, biến một trải nghiệm không tốt thành sự hài lòng tuyệt đối!

### 4. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên
    participant BE as ReviewModeration Service
    participant DB as PostgreSQL

    Admin->>BE: POST /api/v1/admin/reviews/{id}/approve
    BE->>DB: 1. Đọc status và rating hiện tại của bài viết
    DB-->>BE: status = 'PENDING', rating = 5, productId = 'p1'
    
    Note over BE: BẮT ĐẦU TRANSACTION
    BE->>DB: 2. UPDATE ProductReview SET status = 'APPROVED', approvedAt = NOW()<br/>WHERE id = ... AND status = 'PENDING' AND rating = 5
    
    alt Không cập nhật được dòng nào (Bị sửa đồng thời)
        BE-->>Admin: HTTP 409 REVIEW_CHANGED ("Tải lại trang")
    end

    Note over BE: 3. TỰ ĐỘNG CỘNG ĐIỂM SAO VÀO PRODUCT:
    BE->>DB: UPDATE Product SET reviewCount = reviewCount + 1, ratingSum = ratingSum + 5<br/>WHERE id = 'p1'
    
    Note over BE: COMMIT TRANSACTION
    BE-->>Admin: HTTP 200 OK ("Đã duyệt bài và cập nhật số sao sản phẩm thành công")
```

### 5. Mã giả (Pseudocode)

```typescript
FUNCTION moveReviewStatus(reviewId, targetStatus, adminUserId):
    // 1. Đọc trạng thái và số sao hiện tại
    current = Database.ProductReview.findUniqueOrThrow(reviewId)

    TRANSACTION tx:
        // 2. Cập nhật với khóa lạc quan (Optimistic check)
        updateResult = tx.ProductReview.updateMany({
            where: {
                id: reviewId,
                status: current.status,
                rating: current.rating
            },
            data: {
                status: targetStatus,
                approvedAt: (targetStatus == "APPROVED") ? NOW() : NULL
            }
        })

        IF updateResult.count != 1:
            THROW ApiError(409, "REVIEW_CHANGED", "Đánh giá vừa được thay đổi bởi quản trị viên khác")
        END IF

        // 3. Xác định hệ số cộng/trừ sao: +1, -1 hoặc 0
        sign = 0
        IF targetStatus == "APPROVED" AND current.status != "APPROVED":
            sign = 1 // Duyệt bài mới: cộng sao
        ELSE IF targetStatus != "APPROVED" AND current.status == "APPROVED":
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

    RETURN ApiResponse.success({ message: "Cập nhật trạng thái đánh giá thành công" })
END FUNCTION

FUNCTION replyToCustomerReview(reviewId, replyContent):
    cleanText = trimText(replyContent)
    IF cleanText IS EMPTY:
        THROW ApiError(400, "EMPTY_REPLY", "Nội dung phản hồi không được để trống")
    END IF

    updatedReview = Database.ProductReview.update({
        where: { id: reviewId },
        data: {
            adminReply: cleanText,
            adminReplyAt: NOW()
        }
    })

    RETURN ApiResponse.success(updatedReview)
END FUNCTION
```

---
*Kết thúc Tập 07. Bạn đã nắm rõ quy trình quản trị khách hàng tiềm năng và nghệ thuật kiểm duyệt giữ trọn uy tín thương hiệu. Tiếp theo, hãy cùng khám phá hệ thống quản trị nội dung bài viết và cấu hình trang web tại [**Tập 08: QUẢN TRỊ NỘI DUNG CMS & SITE SETTINGS**](./08-ADMIN-CMS-NOI-DUNG-SETTINGS.md).*
