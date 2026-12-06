# TẬP 10: TIẾN TRÌNH NGẦM & TỰ ĐỘNG HÓA (BACKGROUND WORKERS)
## (Deep-Dive Flows 42 - 47: Những "Người Vận Hành Thầm Lặng" Phía Sau Hậu Trường)

> **Phân hệ:** Background Workers, Scheduled Automation & Cache Invalidation  
> **Các luồng đảm nhiệm:** Flow 42 $\rightarrow$ Flow 47  
> **Thành phần phụ trách chính:**  
> - `backend/workers/releaseExpiredOrders.ts`  
> - `backend/workers/sendNewsletters.ts`  
> - `backend/services/newsletterSend.service.ts`  
> - `backend/workers/purgePendingSubscribers.ts`  
> - `backend/workers/cleanupReviewImages.ts`  
> - `frontend-petshop/lib/bff/revalidate.ts` & `app/api/revalidate/route.ts`

---

## 📑 MỤC LỤC TẬP 10
1. [Flow 42: Tự động dọn đơn quá hạn & Hoàn kho (Sweeper Worker & Concurrency Guard)](#flow-42-tự-động-dọn-đơn-quá-hạn--hoàn-kho-sweeper-worker)
2. [Flow 43: Tự động gửi email chiến dịch hàng loạt (Batch Sending, Brevo SMTP & RFC 8058)](#flow-43-tự-động-gửi-email-chiến-dịch-hàng-loạt)
3. [Flow 44: Tự động giải cứu email bị kẹt (Stuck Deliveries Sweep & At-Least-Once Delivery)](#flow-44-tự-động-giải-cứu-email-bị-kẹt)
4. [Flow 45: Tự động xóa người đăng ký chưa xác nhận quá 7 ngày (Nghị định 13/2023 Privacy Purge)](#flow-45-tự-động-xóa-người-đăng-ký-chưa-xác-nhận-quá-7-ngày)
5. [Flow 46: Tự động dọn dẹp ảnh mồ côi trên Cloudinary (Cloudinary Orphan Cleanup)](#flow-46-tự-động-dọn-dẹp-ảnh-mồ-côi-trên-cloudinary)
6. [Flow 47: Tự động làm mới bộ nhớ đệm trang tĩnh (Next.js On-Demand ISR Revalidation)](#flow-47-tự-động-làm-mới-bộ-nhớ-đệm-trang-tĩnh)

---

## FLOW 42: TỰ ĐỘNG DỌN ĐƠN QUÁ HẠN & HOÀN KHO (SWEEPER WORKER)

> [!IMPORTANT]
> Cơ chế giữ chỗ (`reservedQuantity` trong Flow 4) chỉ là **một nửa của thiết kế**. Nếu không có chú Robot quét dọn này, số lượng giữ chỗ sẽ chỉ tăng mà không bao giờ giảm: sau vài tuần, cửa hàng sẽ báo hết sạch hàng trong khi thực tế hàng vẫn chất đầy kho!

### 1. Bối cảnh đời thực: Rạp chiếu phim giữ vé 15 phút
Khi bạn đặt vé xem phim online:
- Bạn chọn ghế A1, A2. Rạp tạm giữ ghế cho bạn trong 15 phút để bạn nhập thông tin thẻ thanh toán.
- Nếu sau 15 phút bạn tắt trình duyệt hoặc không chuyển tiền: Rạp tự động nhả 2 ghế A1, A2 ra cho người khác mua. Không bao giờ có chuyện rạp để ghế trống đến tận lúc chiếu phim chỉ vì một vị khách "đặt cho vui"!

Trong Petshop, đơn hàng chọn phương thức Chuyển khoản được giữ hàng trong 24 giờ (`expiresAt = now + 24 hours`).

### 2. Hai thử thách kỹ thuật khi chạy Worker ngầm

#### a. An toàn tuyệt đối khi chạy song song trên nhiều Server/Container:
Trong môi trường Production, hệ thống thường chạy 2 hoặc 4 bản sao backend (Instance/Docker Container) để cân bằng tải:
- Cả 2 server đều bật đồng hồ hẹn giờ 15 phút quét một lần.
- Cả 2 server cùng nhìn thấy Đơn hàng #123 đã hết hạn.
Làm sao để không bị trừ lố `reservedQuantity` 2 lần?
$\rightarrow$ **Sử dụng Cập nhật có điều kiện nguyên tử (`Conditional UPDATE`)**:
```sql
UPDATE "Order"
SET "orderStatus" = 'CANCELLED', "paymentStatus" = 'EXPIRED', "updatedAt" = NOW()
WHERE "id" = order.id AND "orderStatus" = 'PENDING_PAYMENT';
```
- Server 1 chạy lệnh: Cập nhật thành công $\rightarrow$ `rows affected = 1`. Server 1 tiến hành giảm `reservedQuantity`.
- Server 2 chạy lệnh chậm hơn 1 phần nghìn giây: Điều kiện `"orderStatus" = 'PENDING_PAYMENT'` không còn đúng nữa $\rightarrow$ `rows affected = 0`. Server 2 lập tức bỏ qua và đi sang đơn khác!
$\rightarrow$ **Không bao giờ bị trừ giữ chỗ 2 lần dù có 10 server chạy cùng lúc!**

#### b. Mỗi đơn hàng chạy một Transaction độc lập:
Nếu gom 50 đơn hàng vào chung 1 Transaction lớn: chỉ cần 1 đơn bị lỗi dữ liệu, toàn bộ 49 đơn còn lại sẽ bị văng ra (Rollback), khiến hàng hóa của 49 đơn kia bị kẹt vĩnh viễn không nhả được. Do đó, worker xử lý từng đơn một trong transaction riêng biệt.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    participant Worker as Sweeper Worker (15 phút/lần)
    participant DB as PostgreSQL Database

    Worker->>DB: 1. SELECT * FROM Order WHERE orderStatus = 'PENDING_PAYMENT' AND expiresAt < NOW()
    DB-->>Worker: Danh sách các đơn đã hết hạn (Ví dụ: [Đơn A, Đơn B])

    loop Xử lý từng đơn (Transaction riêng biệt)
        Worker->>DB: 2. CONDITIONAL UPDATE: UPDATE Order SET orderStatus = 'CANCELLED', paymentStatus = 'EXPIRED'<br/>WHERE id = orderA.id AND orderStatus = 'PENDING_PAYMENT'
        alt Cập nhật thành công (rows == 1)
            loop Từng mặt hàng trong đơn
                Worker->>DB: UPDATE ProductVariant SET reservedQuantity = reservedQuantity - qty WHERE id = ...
            end
            Note over Worker: Đã nhả hàng cho khách khác mua!
        else Đã có server khác xử lý trước (rows == 0)
            Note over Worker: Bỏ qua an toàn!
        end
    end
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION releaseExpiredOrdersWorker():
    now = NOW()
    // 1. Quét các đơn chuyển khoản quá hạn 24h
    expiredOrders = Database.Order.findMany({
        where: {
            orderStatus: "PENDING_PAYMENT",
            expiresAt: { lt: now }
        },
        include: { items: true }
    })

    releasedCount = 0

    // 2. Duyệt qua từng đơn hàng
    FOR EACH order IN expiredOrders:
        Database.runTransaction(async (tx) => {
            // Tranh chấp điều kiện: Chỉ instance nào update được dòng này mới có quyền nhả kho
            claimed = tx.executeRaw(`
                UPDATE "Order"
                SET "orderStatus" = 'CANCELLED',
                    "paymentStatus" = 'EXPIRED',
                    "expiresAt" = NULL,
                    "updatedAt" = NOW()
                WHERE "id" = ${order.id} AND "orderStatus" = 'PENDING_PAYMENT'
            `)

            IF claimed != 1:
                RETURN // Instance khác hoặc Admin đã xử lý trước đó
            END IF

            // Nhả số lượng giữ chỗ
            FOR EACH item IN order.items:
                IF NOT item.variantId: CONTINUE
                tx.executeRaw(`
                    UPDATE "ProductVariant"
                    SET "reservedQuantity" = "reservedQuantity" - ${item.quantity}
                    WHERE "id" = ${item.variantId}
                `)
            END FOR

            releasedCount += 1
        })
    END FOR

    RETURN releasedCount
END FUNCTION
```

---

## FLOW 43: TỰ ĐỘNG GỬI EMAIL CHIẾN DỊCH HÀNG LOẠT

### 1. Bối cảnh đời thực: Người phát thư tự động
Vào 9h00 sáng, chiến dịch "Khuyến Mãi Cuối Tuần" đến giờ phát tán (`SCHEDULED`).
Worker ngầm thức dậy mỗi 1 phút:
- Bắt đầu chuyển trạng thái chiến dịch sang Đang gửi (`SENDING`).
- Chụp ảnh toàn bộ danh sách khách hàng đang hoạt động (`CONFIRMED`) sang bảng phát thư tạm `NewsletterDelivery`.
- Chia nhỏ thành từng mẻ (Batch) tối đa **50 email/lần** để gửi qua dịch vụ Brevo SMTP, không làm quá tải kết nối mạng.
- Gắn tiêu đề chuẩn quốc tế **RFC 8058 One-Click Unsubscribe** giúp email không bao giờ bị Gmail đánh dấu là spam.

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    participant Worker as Newsletter Worker (1 phút/lần)
    participant SendSvc as NewsletterSend Service
    participant DB as PostgreSQL
    participant Brevo as Brevo SMTP Server

    Worker->>SendSvc: Kích hoạt chu kỳ gửi (tick)
    
    SendSvc->>DB: 1. Claim chiến dịch: UPDATE NewsletterCampaign SET status = 'SENDING'<br/>WHERE status = 'SCHEDULED' AND scheduledAt <= NOW()
    
    SendSvc->>DB: 2. Tạo bản ghi NewsletterDelivery cho toàn bộ subscriber CONFIRMED
    
    Note over SendSvc: 3. Lấy 50 email đang PENDING trong chiến dịch (Batch 50)
    SendSvc->>DB: UPDATE NewsletterDelivery SET status = 'SENDING', claimedAt = NOW() WHERE ... LIMIT 50
    
    loop Từng người nhận trong mẻ 50
        Note over SendSvc: Sinh token hủy đăng ký riêng + Render HTML
        SendSvc->>Brevo: Gửi email SMTP kèm Header 'List-Unsubscribe: One-Click'
        alt Gửi thành công
            SendSvc->>DB: UPDATE NewsletterDelivery SET status = 'SENT', sentAt = NOW()<br/>Tăng sentCount trên Chiến dịch
        else Gửi thất bại (Hòm thư chết)
            SendSvc->>DB: UPDATE NewsletterDelivery SET status = 'FAILED'<br/>Tăng failedCount trên Chiến dịch
        end
    end

    opt Nếu toàn bộ email trong chiến dịch đã gửi xong
        SendSvc->>DB: UPDATE NewsletterCampaign SET status = 'SENT', finishedAt = NOW()
    end
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION sendNewslettersTick():
    now = NOW()

    // 1. Nhận chiến dịch đã đến giờ hẹn
    dueCampaigns = Database.NewsletterCampaign.findMany({
        where: { status: "SCHEDULED", scheduledAt: { lte: now } }
    })

    FOR EACH camp IN dueCampaigns:
        Database.runTransaction(async (tx) => {
            // Chuyển sang SENDING
            claim = tx.NewsletterCampaign.updateMany({
                where: { id: camp.id, status: "SCHEDULED" },
                data: { status: "SENDING", startedAt: now }
            })
            IF claim.count == 1:
                // Snapshot toàn bộ người đăng ký hợp lệ vào bảng Delivery
                tx.executeRaw(`
                    INSERT INTO "NewsletterDelivery" ("id", "campaignId", "subscriberId", "status", "unsubscribeTokenHash")
                    SELECT gen_random_uuid(), ${camp.id}, s."id", 'PENDING', gen_random_uuid()::text
                    FROM "NewsletterSubscriber" s WHERE s."status" = 'CONFIRMED'
                `)
            END IF
        })
    END FOR

    // 2. Lấy 1 mẻ tối đa 50 email đang PENDING
    pendingDeliveries = Database.NewsletterDelivery.findMany({
        where: { status: "PENDING" },
        take: 50,
        include: { campaign: true, subscriber: true }
    })

    FOR EACH item IN pendingDeliveries:
        TRY:
            // Gửi email qua Brevo SMTP
            EmailService.sendDirect({
                to: item.subscriber.email,
                subject: item.campaign.subject,
                html: renderEmail(item.campaign, item.subscriber)
            })
            // Đánh dấu thành công
            Database.NewsletterDelivery.update({ where: { id: item.id }, data: { status: "SENT", sentAt: NOW() } })
            Database.NewsletterCampaign.update({ where: { id: item.campaignId }, data: { sentCount: { increment: 1 } } })
        CATCH Error:
            // Đánh dấu thất bại
            Database.NewsletterDelivery.update({ where: { id: item.id }, data: { status: "FAILED" } })
            Database.NewsletterCampaign.update({ where: { id: item.campaignId }, data: { failedCount: { increment: 1 } } })
        END TRY
    END FOR
END FUNCTION
```

---

## FLOW 44: TỰ ĐỘNG GIẢI CỨU EMAIL BỊ KẸT (STUCK DELIVERIES SWEEP)

### 1. Bối cảnh đời thực: Server bị sập giữa chừng khi đang gửi thư
Worker đang gửi mẻ 50 email. Đến email thứ 25 thì máy chủ đột ngột bị mất điện hoặc kết nối mạng internet bị rớt.
Lúc này, các email còn lại đang nằm ở trạng thái `SENDING` (Đang gửi dở dang).
Nếu không có cơ chế giải cứu: Các email này sẽ bị kẹt ở trạng thái `SENDING` mãi mãi, khiến chiến dịch không bao giờ có thể hoàn tất!

### 2. Thuật toán giải cứu tự động (Stuck Sweep)
Mỗi chu kỳ, worker quét các bản ghi `NewsletterDelivery` có `status = 'SENDING'` bị kẹt quá 15 phút:
- **Nếu số lần thử gửi (`attempts`) chưa vượt quá 3 lần:** Đưa trạng thái quay trở lại `PENDING` để mẻ tiếp theo gửi lại.
- **Nếu đã thử 3 lần mà vẫn sập:** Khẳng định bức thư này có vấn đề, đánh dấu `status = 'FAILED'` và tăng số lượng thất bại trên chiến dịch.

---

## FLOW 45: TỰ ĐỘNG XÓA NGƯỜI ĐĂNG KÝ CHƯA XÁC NHẬN QUÁ 7 NGÀY

### 1. Bối cảnh đời thực: Tuân thủ Nghị định 13/2023 & Dọn dẹp dữ liệu rác
Ai đó nhập bừa email vào form đăng ký nhận tin ở Footer (Flow 15) nhưng không bao giờ mở email để bấm xác nhận.
Sau 7 ngày, đường link xác nhận đã hết hạn.
Theo quy định bảo vệ dữ liệu cá nhân (Decree 13/2023): Doanh nghiệp không được phép lưu trữ email của người dùng nếu họ không hoàn tất đồng thuận.
Worker tự động chạy mỗi ngày 1 lần:
```sql
DELETE FROM "NewsletterSubscriber"
WHERE "status" = 'PENDING' AND "consentAt" < NOW() - INTERVAL '7 days';
```
$\rightarrow$ Vừa dọn sạch hàng nghìn dòng rác khỏi database, vừa tuân thủ tuyệt đối quy định của pháp luật!

---

## FLOW 46: TỰ ĐỘNG DỌN DẸP ẢNH MỒ CÔI TRÊN CLOUDINARY (ADR-028)

### 1. Bối cảnh đời thực: Tải ảnh lên nhưng không bấm gửi đánh giá
Khách hàng vào form đánh giá sản phẩm (Flow 11), chọn 3 bức ảnh chụp chú cún tải lên Cloudinary. Nhưng sau đó khách đổi ý, tắt trình duyệt và không bấm "Gửi đánh giá".
3 bức ảnh này đã nằm trên dịch vụ lưu trữ đám mây Cloudinary. Nếu để lâu ngày, hàng triệu bức ảnh mồ côi sẽ làm tốn hàng trăm gigabyte dung lượng và tiêu tốn hàng nghìn USD chi phí lưu trữ vô ích!

### 2. Giải pháp kỹ thuật: Quét và xóa ảnh mồ côi sau 24 giờ
Hàng đêm trên môi trường Production, worker thức dậy:
1. Quét danh sách các ảnh được tải lên thư mục tạm `petshop/reviews/temp` trên Cloudinary quá 24 giờ.
2. Đối chiếu với bảng `ProductReview` trong Database.
3. Nếu URL ảnh **không gắn với bất kỳ bài đánh giá nào** $\rightarrow$ Gọi API của Cloudinary xóa vĩnh viễn file ảnh đó!

---

## FLOW 47: TỰ ĐỘNG LÀM MỚI BỘ NHỚ ĐỆM TRANG TĨNH (ON-DEMAND ISR REVALIDATION)

> [!NOTE]
> Đây là đỉnh cao của sự kết hợp giữa hiệu năng tốc độ tải trang (Next.js Static Generation) và tính tươi mới tức thì của dữ liệu.

### 1. Bối cảnh đời thực
- Website Petshop sử dụng Next.js 14 với bộ nhớ đệm trang tĩnh (Static Cache). Khách hàng truy cập vào trang danh mục chỉ mất **0.05 giây** vì toàn bộ dữ liệu đã được nướng sẵn thành file HTML.
- 10h00: Quản trị viên vào trang Admin cập nhật giảm giá chiếc bát ăn cho mèo từ 200.000đ xuống 150.000đ.
- Làm sao để khách hàng vào web lúc 10h00:01 giây nhìn thấy ngay giá mới 150.000đ mà không cần phải chờ 5 phút hết hạn cache?

### 2. Cơ chế làm mới qua Thẻ Tag (Tag-based Invalidation)
Mỗi nhóm dữ liệu được gắn một thẻ định danh độc lập:
`REVALIDATE_TAGS = ['products', 'categories', 'blog', 'gallery', 'settings', 'reviews']`

Khi Admin bấm Lưu thay đổi sản phẩm:
1. Backend lưu vào PostgreSQL thành công.
2. Frontend Admin tự động gọi sang endpoint nội bộ của Next.js:
   ```http
   POST /api/revalidate
   Authorization: Bearer <admin_token>
   Content-Type: application/json

   { "tags": ["products"] }
   ```
3. Endpoint Next.js xác thực quyền Admin với Backend `/auth/me`.
4. Next.js kích hoạt hàm xóa thẻ đệm:
   ```typescript
   revalidateTag('products');
   ```
5. Ngay lập tức, bộ nhớ cache tĩnh của toàn bộ các trang liên quan đến sản phẩm bị hủy bỏ. Lượt truy cập tiếp theo của khách hàng sẽ được Next.js âm thầm nạp dữ liệu mới nhất mà không cần build lại web!

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên
    participant FEAdmin as Admin Dashboard
    participant BE as Express Backend
    participant BFF as Next.js BFF (/api/revalidate)
    participant Cache as Next.js Data Cache
    actor Guest as Khách Mua Hàng

    Admin->>FEAdmin: Bấm "Lưu thay đổi sản phẩm"
    FEAdmin->>BE: PUT /api/v1/products/{id} (Lưu vào Database)
    BE-->>FEAdmin: HTTP 200 OK (Đã lưu xong)
    
    Note over FEAdmin: KÍCH HOẠT LÀM MỚI BỘ NHỚ ĐỆM TỨC THÌ:
    FEAdmin->>BFF: POST /api/revalidate { tags: ["products"] }
    BFF->>BE: GET /auth/me (Xác minh quyền Admin)
    BE-->>BFF: Role = 'admin' (Hợp lệ)
    
    BFF->>Cache: revalidateTag("products")
    Note over Cache: Xóa toàn bộ HTML cache cũ gắn thẻ "products"!
    BFF-->>FEAdmin: HTTP 200 OK { revalidated: true }

    Note over Guest,Cache: Khách hàng truy cập ngay giây tiếp theo:
    Guest->>Cache: GET /san-pham/bat-an-meo
    Cache-->>Guest: Trả về trang HTML MỚI NHẤT với giá 150.000đ tức thì!
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION handleRevalidateApiRoute(request):
    authHeader = request.headers["Authorization"]
    body = request.body // { tags: ["products", "categories"] }

    // 1. Kiểm tra danh sách thẻ tags hợp lệ
    VALID_TAGS = ["blog", "gallery", "products", "categories", "settings", "reviews"]
    targetTags = body.tags.filter(t => VALID_TAGS.contains(t))
    IF targetTags.length == 0:
        RETURN ApiResponse.error(400, "BAD_REQUEST", "Danh sách thẻ tags không hợp lệ")
    END IF

    // 2. Xác thực quyền Admin với Backend
    adminProfile = AWAIT fetchBackend("/auth/me", { headers: { Authorization: authHeader } })
    IF adminProfile.role != "admin":
        RETURN ApiResponse.error(403, "FORBIDDEN", "Chỉ quản trị viên mới có quyền làm mới bộ nhớ đệm")
    END IF

    // 3. Kích hoạt làm mới từng thẻ Tag trên Next.js
    FOR EACH tag IN targetTags:
        NextJs.revalidateTag(tag)
    END FOR

    RETURN ApiResponse.success({ ok: true, revalidatedTags: targetTags, now: NOW() })
END FUNCTION
```

---
*CHÚC MỪNG BẠN! Bạn đã hoàn thành toàn bộ 10 tập chuyên sâu mổ xẻ 47 luồng nghiệp vụ của hệ thống Petshop E-Commerce. Giờ đây bạn đã sở hữu bức tranh toàn cảnh và kiến thức kỹ thuật vững chắc của một Software Architect thực thụ!*
