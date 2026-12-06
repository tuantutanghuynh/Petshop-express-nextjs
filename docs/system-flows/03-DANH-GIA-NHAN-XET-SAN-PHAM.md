# TẬP 03: ĐÁNH GIÁ & NHẬN XÉT SẢN PHẨM (REVIEWS & RATINGS)
## (Deep-Dive Flows 10 - 14: Xây Dựng Niềm Tin Bằng Đánh Giá Của Người Mua Thật)

> **Phân hệ:** Product Reviews & Star Ratings (ADR-027)  
> **Các luồng đảm nhiệm:** Flow 10 $\rightarrow$ Flow 14  
> **Thành phần phụ trách chính:**  
> - `backend/services/review.service.ts`  
> - `backend/controllers/review.controller.ts`  
> - `backend/controllers/upload.controller.ts`  
> - `backend/middlewares/upload.ts` (Multer + Cloudinary Stream)

---

## 📑 MỤC LỤC TẬP 03
1. [Flow 10: Kiểm tra điều kiện đánh giá (Verified Buyer Eligibility Check)](#flow-10-kiểm-tra-điều-kiện-đánh-giá-verified-buyer-eligibility-check)
2. [Flow 11: Tải ảnh đánh giá lên Cloudinary (Stream Upload & Security)](#flow-11-tải-ảnh-đánh-giá-lên-cloudinary-stream-upload--security)
3. [Flow 12: Khách gửi đánh giá mới (Anti-Spam & Pending State)](#flow-12-khách-gửi-đánh-giá-mới-anti-spam--pending-state)
4. [Flow 13: Khách chỉnh sửa đánh giá (Optimistic Lock & Star Recalculation)](#flow-13-khách-chỉnh-sửa-đánh-giá-optimistic-lock--star-recalculation)
5. [Flow 14: Khách xem danh sách đánh giá của tôi (My Reviews & Admin Replies)](#flow-14-khách-xem-danh-sách-đánh-giá-của-tôi-my-reviews--admin-replies)

---

## FLOW 10: KIỂM TRA ĐIỀU KIỆN ĐÁNH GIÁ (VERIFIED BUYER CHECK)

### 1. Bối cảnh đời thực: Bài toán đánh giá ảo & "Seeding bẩn"
Trên các sàn thương mại điện tử trôi nổi, bất kỳ ai cũng có thể vào viết đánh giá 5 sao tung hô sản phẩm (do chủ shop tự thuê nick ảo seeding), hoặc đối thủ cạnh tranh vào chấm 1 sao kèm lời lẽ bịa đặt để dìm hàng.
Để bảo vệ sự công tâm và uy tín tuyệt đối của thương hiệu:
**Hệ thống Petshop áp dụng triệt để chính sách "Người mua thật - Đánh giá thật" (Verified Buyer Only - ADR-027).**

### 2. Quy tắc nghiệp vụ thép
Một tài khoản CHỈ ĐƯỢC PHÉP viết đánh giá cho sản phẩm khi thỏa mãn đồng thời 2 điều kiện:
1. Đã từng đặt mua sản phẩm đó (mua bất kỳ biến thể/kích thước nào của sản phẩm).
2. Đơn hàng đó **BẮT BUỘC phải ở trạng thái Giao hàng thành công (`orderStatus = 'COMPLETED'`)**. Nếu đơn mới chỉ đặt, đang giao, hoặc đã hủy thì KHÔNG được đánh giá.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant FE as Next.js Storefront
    participant BE as Review Service
    participant DB as PostgreSQL

    User->>FE: Xem trang chi tiết sản phẩm /san-pham/pate-cho
    FE->>BE: GET /api/v1/products/{id}/reviews/eligibility (Kèm Token Đăng Nhập)
    Note over BE: Chạy 2 truy vấn song song (Promise.all)
    par 1. Kiểm tra lịch sử mua hàng
        BE->>DB: SELECT COUNT(*) FROM OrderItem oi<br/>JOIN Order o ON oi.orderId = o.id<br/>JOIN ProductVariant pv ON oi.variantId = pv.id<br/>WHERE o.userId = ... AND o.orderStatus = 'COMPLETED'<br/>AND pv.productId = ...
        DB-->>BE: count > 0 (Đã mua thật)
    and 2. Kiểm tra xem đã từng đánh giá chưa
        BE->>DB: SELECT * FROM ProductReview<br/>WHERE productId = ... AND userId = ...
        DB-->>BE: review (Có hoặc Chưa)
    end
    BE-->>FE: HTTP 200 JSON { canReview: true, review: existingReview || null }
    alt canReview == true && review == null
        FE-->>User: Hiển thị nút "Viết đánh giá sản phẩm"
    else canReview == true && review != null
        FE-->>User: Hiển thị nút "Chỉnh sửa đánh giá của bạn"
    else canReview == false
        FE-->>User: Ẩn form đánh giá (hoặc thông báo "Hãy mua sản phẩm để đánh giá")
    end
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION checkReviewEligibility(currentUserId, targetProductId):
    // 1. Kiểm tra xem user đã có đơn COMPLETED chứa sản phẩm này chưa
    purchasedCount = Database.OrderItem.count({
        where: {
            order: {
                userId: currentUserId,
                orderStatus: "COMPLETED"
            },
            variant: {
                productId: targetProductId
            }
        }
    })
    hasPurchased = (purchasedCount > 0)

    // 2. Tra cứu xem đã từng gửi đánh giá trong quá khứ chưa
    existingReview = Database.ProductReview.findUnique({
        where: {
            productId_userId: {
                productId: targetProductId,
                userId: currentUserId
            }
        }
    })

    RETURN {
        canReview: hasPurchased,
        review: existingReview
    }
END FUNCTION
```

---

## FLOW 11: TẢI ẢNH ĐÁNH GIÁ LÊN CLOUDINARY (STREAM UPLOAD)

### 1. Bối cảnh đời thực
Một lời đánh giá có kèm hình ảnh chụp chú cún cưng đang ăn ngon lành bên chiếc bát mới mua sẽ có độ tin cậy cao gấp 10 lần một dòng chữ đơn điệu. Tuy nhiên, nếu cho phép người dùng tự do tải file lên server:
- Kẻ xấu có thể tải lên file virus `.exe` hoặc script mã độc `.php`.
- Tải lên ảnh dung lượng 50MB làm nghẽn băng thông và tràn bộ nhớ RAM máy chủ.

### 2. Giải pháp kỹ thuật: Multer Memory Storage & Streamifier Upload
1. **Kiểm tra loại file (MIME Sniffing):** Chỉ chấp nhận đúng 3 định dạng ảnh chuẩn web: `image/jpeg`, `image/png`, `image/webp`.
2. **Giới hạn kích thước:** Tối đa 5MB mỗi ảnh, tối đa 3 ảnh cho một lần đánh giá.
3. **Upload dạng luồng Stream trực tiếp lên đám mây (Cloudinary):** Không lưu file tạm vào ổ cứng máy chủ Backend (tránh rác ổ cứng), mà bắn luồng byte bộ nhớ thẳng lên dịch vụ CDN Cloudinary, trả về đường dẫn ảnh bảo mật HTTPS.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant BE as Upload Controller (Multer)
    participant Cloud as Cloudinary CDN

    User->>BE: POST /api/v1/uploads/review-images (multipart/form-data: tối đa 3 file)
    Note over BE: 1. Multer MemoryStorage: Giữ buffer trong RAM
    Note over BE: 2. Filter: Kiểm tra MIME type (chỉ nhận JPG, PNG, WEBP) <= 5MB
    
    loop Từng file ảnh hợp lệ
        BE->>Cloud: Stream upload buffer lên folder "petshop/reviews"
        Cloud-->>BE: Trả về secure_url: "https://res.cloudinary.com/.../img1.webp"
    end
    
    BE-->>User: HTTP 200 JSON { urls: ["https://...", "https://..."] }
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION uploadReviewImages(request):
    files = request.files // Mảng các file qua middleware Multer
    IF NOT files OR files.length == 0:
        THROW ApiError(400, "NO_FILES", "Vui lòng chọn ít nhất 1 ảnh")
    END IF
    IF files.length > 3:
        THROW ApiError(400, "TOO_MANY_FILES", "Tối đa 3 hình ảnh cho mỗi đánh giá")
    END IF

    uploadedUrls = []
    FOR EACH file IN files:
        // Kiểm tra dung lượng tối đa 5MB
        IF file.size > 5 * 1024 * 1024:
            THROW ApiError(400, "FILE_TOO_LARGE", "Ảnh " + file.originalname + " vượt quá giới hạn 5MB")
        END IF

        // Đẩy stream trực tiếp lên Cloudinary
        result = AWAIT CloudinaryService.uploadFromBuffer(file.buffer, {
            folder: "petshop/reviews/temp",
            resource_type: "image",
            allowed_formats: ["jpg", "png", "webp"]
        })
        uploadedUrls.push(result.secure_url)
    END FOR

    RETURN ApiResponse.success({ urls: uploadedUrls })
END FUNCTION
```

---

## FLOW 12: KHÁCH GỬI ĐÁNH GIÁ MỚI

### 1. Bối cảnh đời thực
Sau khi chụp ảnh và chấm 5 sao kèm lời khen, bạn bấm "Gửi đánh giá".
Đánh giá của bạn sẽ được chuyển đến hàng chờ kiểm duyệt của cửa hàng. Tại sao không hiển thị lên web ngay? Vì nếu để tự do, đối thủ hoặc bot có thể viết những từ ngữ phản cảm, xúc phạm hoặc chèn link lừa đảo lên trang web.

### 2. Hai quy tắc kỹ thuật bảo vệ
1. **Ràng buộc duy nhất `UNIQUE(productId, userId)`:** Một khách hàng chỉ được viết đúng 1 bài đánh giá cho 1 sản phẩm. Nếu gửi lần 2, Database sẽ chặn lại với mã lỗi vi phạm khóa duy nhất `P2002`.
2. **Trạng thái ban đầu `PENDING`:** Bài viết ở trạng thái chờ duyệt thì **CHƯA được cộng điểm sao** vào sản phẩm, và chưa hiển thị công khai cho người khác thấy.

### 3. Bảo vệ quyền riêng tư tên tác giả (`authorName`)
Hệ thống không bao giờ hiển thị cả họ và tên, số điện thoại hay email của khách (ví dụ: "Nguyễn Văn Tú" sẽ được hàm `authorName` bóc tách chỉ hiển thị chữ "Tú"). Việc này vừa tạo cảm giác thân thiện, vừa bảo vệ thông tin cá nhân khách hàng theo chuẩn quốc tế.

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION submitNewReview(userId, input):
    productId = input.productId
    rating = input.rating // Số nguyên từ 1 đến 5
    content = trimText(input.content)
    imageUrls = input.images || []

    // 1. Kiểm tra tính hợp lệ dữ liệu
    IF rating < 1 OR rating > 5:
        THROW ApiError(400, "INVALID_RATING", "Số sao đánh giá phải từ 1 đến 5")
    END IF
    IF content.length < 5:
        THROW ApiError(400, "CONTENT_TOO_SHORT", "Nội dung đánh giá tối thiểu 5 ký tự")
    END IF

    // 2. Chốt chặn điều kiện Verified Buyer
    eligible = AWAIT hasPurchased(userId, productId)
    IF NOT eligible:
        THROW ApiError(403, "NOT_PURCHASED", "Chỉ khách đã mua và nhận hàng mới được đánh giá")
    END IF

    // 3. Tạo bản ghi đánh giá mới
    TRY:
        newReview = Database.ProductReview.create({
            data: {
                productId: productId,
                userId: userId,
                rating: rating,
                content: content,
                images: imageUrls,
                status: "PENDING" // Chờ Admin kiểm duyệt
            }
        })
        RETURN ApiResponse.success(newReview, 201)
    CATCH DatabaseUniqueConstraintException:
        // Vi phạm UNIQUE(productId, userId)
        THROW ApiError(409, "REVIEW_EXISTS", "Bạn đã đánh giá sản phẩm này rồi. Vui lòng chỉnh sửa bài cũ.")
    END TRY
END FUNCTION
```

---

## FLOW 13: KHÁCH CHỈNH SỬA ĐÁNH GIÁ (OPTIMISTIC LOCK & STAR RECALCULATION)

### 1. Bối cảnh đời thực
Bạn chấm 4 sao nhưng sau một tuần sử dụng thấy sản phẩm quá tốt nên muốn sửa lại thành 5 sao và bổ sung thêm ảnh.
Lúc này, bài đánh giá cũ vốn đã được duyệt và đang cộng điểm sao cho sản phẩm. Khi bạn sửa nội dung:
- Bài viết phải ngay lập tức bị đưa về trạng thái "Chờ duyệt lại" (`PENDING`).
- Điểm sao và số lượt đánh giá cũ của bạn phải **tạm thời bị trừ ra khỏi sản phẩm** trên trang bán hàng, tránh trường hợp khách lợi dụng việc đã được duyệt rồi sửa nội dung thành quảng cáo bậy bạ.

### 2. Kỹ thuật Khóa Lạc Quan (Optimistic Concurrency Control)
Nếu lúc bạn đang bấm sửa bài, Admin ở trang quản trị cũng đang bấm Duyệt bài đó cùng lúc thì sao?
Hàm cập nhật sử dụng câu lệnh có điều kiện khớp đúng trạng thái vừa đọc:
```sql
UPDATE "ProductReview"
SET "content" = '...', "status" = 'PENDING'
WHERE "id" = reviewId AND "status" = currentStatus AND "rating" = currentRating;
```
Nếu Admin vừa đổi trạng thái ở mili-giây trước đó, câu lệnh này sẽ trả về `count = 0`. Backend lập tức phát hiện và báo lỗi `409 REVIEW_CHANGED: "Đánh giá vừa được quản trị viên xử lý, vui lòng tải lại trang!"`.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION editReview(userId, reviewId, patchData):
    // 1. Đọc dữ liệu hiện tại của bài đánh giá
    currentReview = Database.ProductReview.findFirst({
        where: { id: reviewId, userId: userId }
    })
    IF currentReview IS NULL:
        THROW ApiError(404, "REVIEW_NOT_FOUND", "Không tìm thấy đánh giá")
    END IF

    // 2. Chạy Giao dịch nguyên tử
    RESULT = Database.runTransaction(async (tx) => {
        // Cập nhật với điều kiện Optimistic Lock
        updateResult = tx.ProductReview.updateMany({
            where: {
                id: reviewId,
                userId: userId,
                status: currentReview.status,
                rating: currentReview.rating
            },
            data: {
                rating: patchData.rating ?? currentReview.rating,
                content: patchData.content ?? currentReview.content,
                images: patchData.images ?? currentReview.images,
                status: "PENDING", // Buộc duyệt lại từ đầu
                approvedAt: NULL
            }
        })

        IF updateResult.count != 1:
            // Có xung đột sửa đổi đồng thời
            THROW ApiError(409, "REVIEW_CHANGED", "Đánh giá vừa bị thay đổi bởi thao tác khác. Vui lòng tải lại trang.")
        END IF

        // Nếu bài viết cũ ĐÃ ĐƯỢC DUYỆT (đang tính sao công khai)
        // -> Tạm thời trừ điểm sao cũ ra khỏi Product
        IF currentReview.status == "APPROVED":
            tx.Product.update({
                where: { id: currentReview.productId },
                data: {
                    reviewCount: { decrement: 1 },
                    ratingSum: { decrement: currentReview.rating }
                }
            })
        END IF

        RETURN tx.ProductReview.findUnique({ where: { id: reviewId } })
    })

    RETURN ApiResponse.success(RESULT)
END FUNCTION
```

---

## FLOW 14: KHÁCH XEM DANH SÁCH ĐÁNH GIÁ CỦA TÔI

### 1. Bối cảnh đời thực
Bạn vào trang cá nhân mục "Đánh giá của tôi" để xem lại các bài mình đã viết:
- Xem bài nào đã được duyệt (`APPROVED`), bài nào đang chờ duyệt (`PENDING`), bài nào bị ẩn (`HIDDEN`).
- Quan trọng nhất: Xem câu trả lời phản hồi từ cửa hàng (**Admin Reply**), ví dụ: *"Cảm ơn bạn Tú đã ủng hộ tiệm, tiệm xin tặng bạn mã giảm giá 10% cho lần mua tới nhé!"*.

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION getMyReviews(userId):
    myReviews = Database.ProductReview.findMany({
        where: { userId: userId },
        orderBy: [{ updatedAt: "DESC" }, { id: "DESC" }],
        include: {
            product: {
                select: { name: true, slug: true }
            }
        }
    })

    RETURN ApiResponse.success(myReviews)
END FUNCTION
```

---
*Kết thúc Tập 03. Bạn đã nắm rõ quy trình xây dựng hệ thống đánh giá uy tín chống gian lận và thuật toán tính sao chuẩn xác. Tiếp theo, hãy cùng khám phá hệ thống gửi thư tiếp thị tuân thủ pháp luật tại [**Tập 04: BẢN TIN EMAIL & TIẾP THỊ DOUBLE OPT-IN**](./04-BAN-TIN-EMAIL-DOUBLE-OPTIN.md).*
