# TẬP 03: ĐÁNH GIÁ & NHẬN XÉT SẢN PHẨM (REVIEWS & RATINGS)
## (Deep-Dive Flows 10 - 14: Xây Dựng Niềm Tin Bằng Đánh Giá Của Người Mua Thật)

> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
> **Phân hệ:** Product Reviews & Star Ratings (ADR-027, ADR-028)  
> **Các luồng đảm nhiệm:** Flow 10 $\rightarrow$ Flow 14  
> **Thành phần phụ trách chính:**  
> - `backend/services/review.service.ts`  
> - `backend/controllers/review.controller.ts`  
> - `backend/services/reviewModeration.service.ts` (duyệt / ẩn, cộng trừ sao)  
> - `backend/routes/review.route.ts` (Multer riêng cho ảnh đánh giá) + `uploadBufferToCloudinary` trong `backend/controllers/upload.controller.ts`  
> - `backend/constants/review.ts` (`REVIEW_LIMITS`, `REVIEW_IMAGE_MAX_BYTES`, `REVIEW_IMAGE_UPLOADS_PER_HOUR`)  
> - Frontend: `frontend-petshop/components/reviews/WriteReview.tsx`, `ReviewForm.tsx`, BFF `frontend-petshop/app/api/reviews/**`

> [!NOTE]
> Trình duyệt gọi BFF `/api/reviews/...` (`bffFetch`), route handler Next.js chuyển tiếp sang `/api/v1/reviews/...` với access token từ cookie httpOnly (ADR-010). Danh sách đánh giá công khai trên trang sản phẩm được Server Component lấy qua `GET /api/v1/products/:slug/reviews` (chỉ bài `APPROVED`, kèm `summary` số sao).

---

## 📑 MỤC LỤC TẬP 03
1. [Flow 10: Kiểm tra điều kiện đánh giá (Verified Buyer Eligibility Check)](#flow-10-kiểm-tra-điều-kiện-đánh-giá-verified-buyer-check)
2. [Flow 11: Tải ảnh đánh giá lên Cloudinary (Stream Upload & Security)](#flow-11-tải-ảnh-đánh-giá-lên-cloudinary-stream-upload)
3. [Flow 12: Khách gửi đánh giá mới (Anti-Spam & Pending State)](#flow-12-khách-gửi-đánh-giá-mới)
4. [Flow 13: Khách chỉnh sửa đánh giá (Optimistic Lock & Star Recalculation)](#flow-13-khách-chỉnh-sửa-đánh-giá-optimistic-lock--star-recalculation)
5. [Flow 14: Khách xem danh sách đánh giá của tôi (My Reviews & Admin Replies)](#flow-14-khách-xem-danh-sách-đánh-giá-của-tôi)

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
    FE->>BE: WriteReview: GET /api/reviews/eligibility?productId=... (BFF)<br/>→ GET /api/v1/reviews/eligibility?productId=... (Bearer từ cookie)
    Note over BE: Chạy 2 truy vấn song song (Promise.all)
    par 1. Kiểm tra lịch sử mua hàng
        BE->>DB: SELECT COUNT(*) FROM OrderItem oi<br/>JOIN Order o ON oi.orderId = o.id<br/>JOIN ProductVariant pv ON oi.variantId = pv.id<br/>WHERE o.userId = ... AND o.orderStatus = 'COMPLETED'<br/>AND pv.productId = ...
        DB-->>BE: count > 0 (Đã mua thật)
    and 2. Kiểm tra xem đã từng đánh giá chưa
        BE->>DB: SELECT * FROM ProductReview<br/>WHERE productId = ... AND userId = ...
        DB-->>BE: review (Có hoặc Chưa)
    end
    BE-->>FE: HTTP 200 JSON { canReview: true, review: existingReview || null }<br/>(chưa đăng nhập → BFF trả data: null, không hiện form)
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
        },
        select: OWN_ROW   // id, productId, rating, content, images, status, adminReply, adminReplyAt, createdAt, updatedAt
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

### 2. Giải pháp kỹ thuật: Multer Memory Storage & Stream Upload
1. **Mỗi request đúng 1 ảnh** (field `image`): form tải từng ảnh ngay khi khách chọn; tối đa 3 ảnh (`REVIEW_LIMITS.images`) được kiểm tra lúc **gửi / sửa đánh giá**, không phải lúc upload.
2. **Kiểm tra loại file 2 lớp:** `fileFilter` theo MIME khai báo (`image/jpeg`, `image/png`, `image/webp`), rồi `detectImageType()` (`backend/utils/imageType.ts`) đọc **magic bytes** thật của buffer.
3. **Giới hạn kích thước & tần suất:** trình duyệt thu nhỏ ảnh trước (`shrinkImage`, `lib/imageShrink.ts`), BFF chặn > 4MB, backend chặn > 5MB (`REVIEW_IMAGE_MAX_BYTES` → `413 FILE_TOO_LARGE`); mỗi tài khoản tối đa 10 ảnh / giờ (`REVIEW_IMAGE_UPLOADS_PER_HOUR` → `429 RATE_LIMITED`).
4. **Upload dạng luồng Stream trực tiếp lên đám mây (Cloudinary):** Không lưu file tạm vào ổ cứng máy chủ Backend, mà `uploadBufferToCloudinary(buffer, { subfolder: 'reviews', stripMetadata: true })` bắn buffer thẳng lên Cloudinary (xoá metadata EXIF/GPS), trả về đường dẫn HTTPS.
5. **Chỉ nhận ảnh của chính shop:** lúc gửi đánh giá, mỗi URL trong `images` phải đúng dạng `https://res.cloudinary.com/<cloudName>/image/upload/v<số>/<CLOUDINARY_FOLDER>/reviews/<file>.(jpg|png|webp)` (`ownReviewPhoto` trong `review.route.ts`).
6. **Dọn ảnh mồ côi (ADR-028):** ảnh đã tải nhưng không nằm trong đánh giá nào bị worker `cleanupReviewImages` xoá sau 24 giờ (chỉ chạy trên production).

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant BE as Upload Controller (Multer)
    participant Cloud as Cloudinary CDN

    User->>BE: POST /api/reviews/images (BFF) → POST /api/v1/reviews/images<br/>(multipart/form-data: 1 file, field "image")
    Note over BE: 0. authenticate + imageLimiter (10 ảnh / giờ / tài khoản)
    Note over BE: 1. Multer MemoryStorage: Giữ buffer trong RAM (tối đa 5MB, 1 file)
    Note over BE: 2. fileFilter MIME (JPG, PNG, WEBP) + detectImageType (magic bytes)
    
    BE->>Cloud: Stream upload buffer lên folder "<CLOUDINARY_FOLDER>/reviews" (strip metadata)
    Cloud-->>BE: Trả về secure_url: "https://res.cloudinary.com/.../img1.webp"
    
    BE-->>User: HTTP 201 JSON { url: "https://..." }
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION uploadImage(request):   // review.controller.ts
    // Trước đó: authenticate, imageLimiter, multer.single('image') (MIME filter, ≤ 5MB → 413 FILE_TOO_LARGE)
    file = request.file
    IF file IS NULL:
        THROW ApiError(422, "FILE_REQUIRED", "Thiếu file ảnh")
    END IF
    IF NOT detectImageType(file.buffer):   // kiểm tra magic bytes, không tin MIME khai báo
        THROW ApiError(422, "INVALID_FILE_TYPE", "Chỉ nhận ảnh JPG, PNG hoặc WebP")
    END IF

    TRY:
        result = AWAIT uploadBufferToCloudinary(file.buffer, { subfolder: "reviews", stripMetadata: true })
        RETURN sendSuccess({ url: result.secure_url }, 201)
    CATCH:
        THROW ApiError(500, "UPLOAD_FAILED", "Chưa tải được ảnh lên. Thử lại sau.")
    END TRY
END FUNCTION
```

---

## FLOW 12: KHÁCH GỬI ĐÁNH GIÁ MỚI

### 1. Bối cảnh đời thực
Sau khi chụp ảnh và chấm 5 sao kèm lời khen, bạn bấm "Gửi đánh giá".
Đánh giá của bạn sẽ được chuyển đến hàng chờ kiểm duyệt của cửa hàng. Tại sao không hiển thị lên web ngay? Vì nếu để tự do, đối thủ hoặc bot có thể viết những từ ngữ phản cảm, xúc phạm hoặc chèn link lừa đảo lên trang web.

### 2. Hai quy tắc kỹ thuật bảo vệ
1. **Ràng buộc duy nhất `UNIQUE(productId, userId)`:** Một khách hàng chỉ được viết đúng 1 bài đánh giá cho 1 sản phẩm. Nếu gửi lần 2, Database sẽ chặn lại với mã lỗi vi phạm khóa duy nhất `P2002`.
2. **Trạng thái ban đầu `PENDING`:** Bài viết ở trạng thái chờ duyệt thì **CHƯA được cộng điểm sao** vào sản phẩm, và chưa hiển thị công khai cho người khác thấy. Khi admin duyệt (`reviewModeration.service.ts`), `Product.reviewCount` / `ratingSum` mới được cộng trong cùng transaction.
3. **Ràng buộc dữ liệu ở route:** `rating` là số nguyên 1–5, `content` 10–2.000 ký tự (`REVIEW_LIMITS`), `images` tối đa 3 URL ảnh của chính shop; sai → `422 VALIDATION_ERROR`.

### 3. Bảo vệ quyền riêng tư tên tác giả (`authorName`)
Hệ thống không bao giờ hiển thị cả họ và tên, số điện thoại hay email của khách (ví dụ: "Nguyễn Văn Tú" sẽ được hàm `authorName` bóc tách chỉ hiển thị chữ "Tú"; khách chưa có tên thì hiện `REVIEW_AUTHOR_FALLBACK` = "Khách hàng"). Việc này vừa tạo cảm giác thân thiện, vừa bảo vệ thông tin cá nhân khách hàng theo chuẩn quốc tế.

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION submitNewReview(userId, input):
    productId = input.productId
    rating = input.rating            // route đã kiểm tra: số nguyên 1..5
    content = input.content          // route đã trim + kiểm tra 10..2000 ký tự
    imageUrls = input.images || []   // route đã kiểm tra: ≤ 3 URL ảnh của shop

    // 1. Sản phẩm phải tồn tại
    IF Database.Product.findUnique({ where: { id: productId } }) IS NULL:
        THROW ApiError(404, "PRODUCT_NOT_FOUND", "Không tìm thấy sản phẩm")
    END IF

    // 2. Chốt chặn điều kiện Verified Buyer
    eligible = AWAIT hasPurchased(userId, productId)
    IF NOT eligible:
        THROW ApiError(403, "NOT_PURCHASED", "Chỉ khách đã mua và nhận hàng mới đánh giá được sản phẩm này")
    END IF

    // 3. Tạo bản ghi đánh giá mới
    TRY:
        newReview = Database.ProductReview.create({
            data: {
                productId: productId,
                userId: userId,
                rating: rating,
                content: content,
                images: imageUrls
                // status dùng default "PENDING" của schema — chờ Admin kiểm duyệt
            },
            select: OWN_ROW
        })
        RETURN ApiResponse.success(newReview, 201)
    CATCH DatabaseUniqueConstraintException:
        // Vi phạm UNIQUE(productId, userId)
        THROW ApiError(409, "REVIEW_EXISTS", "Bạn đã đánh giá sản phẩm này. Hãy sửa đánh giá cũ.")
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
Nếu Admin vừa đổi trạng thái ở mili-giây trước đó, câu lệnh này sẽ trả về `count = 0`. Backend lập tức phát hiện và báo lỗi `409 REVIEW_CHANGED: "Đánh giá vừa được thay đổi. Tải lại trang rồi thử lại."`.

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
                // chỉ ghi các trường có gửi lên (PATCH /api/v1/reviews/:id)
                ...(patchData.rating !== undefined && { rating: patchData.rating }),
                ...(patchData.content !== undefined && { content: patchData.content }),
                ...(patchData.images !== undefined && { images: patchData.images }),
                status: "PENDING", // Buộc duyệt lại từ đầu
                approvedAt: NULL
            }
        })

        IF updateResult.count != 1:
            // Có xung đột sửa đổi đồng thời
            THROW ApiError(409, "REVIEW_CHANGED", "Đánh giá vừa được thay đổi. Tải lại trang rồi thử lại.")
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

        RETURN tx.ProductReview.findUniqueOrThrow({ where: { id: reviewId }, select: OWN_ROW })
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

Đường đi: `GET /api/reviews/mine` (BFF) → `GET /api/v1/reviews/mine` → `myReviews()` trong `review.service.ts`.

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION myReviews(userId):
    myReviews = Database.ProductReview.findMany({
        where: { userId: userId },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        select: {
            ...OWN_ROW,   // gồm status, adminReply, adminReplyAt
            product: { select: { name: true, slug: true } }
        }
    })

    RETURN ApiResponse.success(myReviews)
END FUNCTION
```

---
*Kết thúc Tập 03. Bạn đã nắm rõ quy trình xây dựng hệ thống đánh giá uy tín chống gian lận và thuật toán tính sao chuẩn xác. Tiếp theo, hãy cùng khám phá hệ thống gửi thư tiếp thị tuân thủ pháp luật tại [**Tập 04: BẢN TIN EMAIL & TIẾP THỊ DOUBLE OPT-IN**](./04-BAN-TIN-EMAIL-DOUBLE-OPTIN.md).*
