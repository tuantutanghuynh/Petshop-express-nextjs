# TẬP 10: TIẾN TRÌNH NGẦM & TỰ ĐỘNG HÓA (BACKGROUND WORKERS)
## (Deep-Dive Flows 42 - 47: Những "Người Vận Hành Thầm Lặng" Phía Sau Hậu Trường)

> **Phân hệ:** Background Workers, Scheduled Automation & Cache Invalidation  
> **Các luồng đảm nhiệm:** Flow 42 $\rightarrow$ Flow 47  
> **Thành phần phụ trách chính:**  
> - `backend/workers/releaseExpiredOrders.ts`  
> - `backend/workers/sendNewsletters.ts`  
> - `backend/services/newsletterSend.service.ts`  
> - `backend/workers/purgePendingSubscribers.ts`  
> - `backend/workers/cleanupReviewImages.ts` + `backend/services/reviewImageCleanup.service.ts`  
> - `backend/workers/pruneRefreshTokens.ts` (phụ lục cuối tập)  
> - `frontend-petshop/lib/bff/revalidate.ts`, `frontend-petshop/app/api/revalidate/route.ts` & `frontend-petshop/lib/adminRevalidate.ts`

### Tổng quan 5 worker trong tiến trình backend
Cả 5 worker được khởi động trong `backend/bin/www.ts`, chạy **ngay trong tiến trình web** (không phải dịch vụ riêng, hiện chỉ 1 instance trên Render). Mỗi worker chạy một lần lúc khởi động rồi lặp bằng `setInterval(...).unref()`; lỗi chỉ được ghi log, không ném ra ngoài timer. Khi nhận `SIGTERM` / `SIGINT`, timer bị dừng và việc đang chạy được chờ xong (`trackJob` / `waitForJobs`, tối đa 15 giây).

| Worker (`backend/workers/`) | Chu kỳ | Điều kiện chạy | Việc làm |
| :--- | :--- | :--- | :--- |
| `releaseExpiredOrders.ts` | 15 phút (`SWEEP_INTERVAL_MINUTES`) | Luôn chạy | Hủy đơn chuyển khoản quá hạn 24h, nhả `reservedQuantity` (Flow 42) |
| `sendNewsletters.ts` | 60 giây (`SEND_TICK_SECONDS`) | Luôn chạy (production thiếu Brevo thì không bản tin nào vào được `SCHEDULED`) | Gửi bản tin theo lô, giải cứu email kẹt, dọn người nhận cũ (Flow 43, 44) |
| `purgePendingSubscribers.ts` | 60 phút | Luôn chạy | Xóa đăng ký `PENDING` quá 7 ngày (Flow 45) |
| `cleanupReviewImages.ts` | 24 giờ | **Chỉ `NODE_ENV=production`** và Cloudinary đã cấu hình | Xóa ảnh đánh giá mồ côi (Flow 46) |
| `pruneRefreshTokens.ts` | 24 giờ | Luôn chạy | Xóa refresh token đã hết hạn quá 30 ngày (Phụ lục) |

---

## 📑 MỤC LỤC TẬP 10
1. [Flow 42: Tự động dọn đơn quá hạn & Hoàn kho (Sweeper Worker & Concurrency Guard)](#flow-42-tự-động-dọn-đơn-quá-hạn--hoàn-kho-sweeper-worker)
2. [Flow 43: Tự động gửi email chiến dịch hàng loạt (Batch Sending, Brevo SMTP & RFC 8058)](#flow-43-tự-động-gửi-email-chiến-dịch-hàng-loạt)
3. [Flow 44: Tự động giải cứu email bị kẹt (Stuck Deliveries Sweep & At-Least-Once Delivery)](#flow-44-tự-động-giải-cứu-email-bị-kẹt-stuck-deliveries-sweep)
4. [Flow 45: Tự động xóa người đăng ký chưa xác nhận quá 7 ngày (Nghị định 13/2023 Privacy Purge)](#flow-45-tự-động-xóa-người-đăng-ký-chưa-xác-nhận-quá-7-ngày)
5. [Flow 46: Tự động dọn dẹp ảnh mồ côi trên Cloudinary (Cloudinary Orphan Cleanup)](#flow-46-tự-động-dọn-dẹp-ảnh-mồ-côi-trên-cloudinary-adr-028)
6. [Flow 47: Tự động làm mới bộ nhớ đệm trang tĩnh (Next.js On-Demand ISR Revalidation)](#flow-47-tự-động-làm-mới-bộ-nhớ-đệm-trang-tĩnh-on-demand-isr-revalidation)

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
Hiện backend chỉ chạy 1 instance trên Render, nhưng nếu sau này chạy 2 hoặc 4 bản sao backend (Instance/Docker Container) để cân bằng tải:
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
Nếu gom 50 đơn hàng vào chung 1 Transaction lớn: chỉ cần 1 đơn bị lỗi dữ liệu, toàn bộ 49 đơn còn lại sẽ bị văng ra (Rollback), khiến hàng hóa của 49 đơn kia bị kẹt vĩnh viễn không nhả được. Do đó, worker đọc theo lô tối đa `SWEEP_BATCH_SIZE = 100` đơn (cũ nhất trước) và xử lý từng đơn một trong transaction riêng biệt; đơn lỗi được ghi log, bỏ qua trong lượt này và thử lại ở lượt sau. Các dòng biến thể được cập nhật theo thứ tự khóa cố định (`inLockOrder`) để không deadlock với luồng đặt hàng; dòng có `variantId = NULL` (biến thể đã bị xóa) được bỏ qua. Khi server đang tắt (`isShuttingDown()`), worker dừng sớm, phần còn lại chờ lần khởi động sau.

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
    // 1. Quét các đơn chuyển khoản quá hạn 24h (PAYMENT_WINDOW_HOURS), theo lô 100,
    //    lặp lại cho tới khi hết đơn quá hạn (đơn lỗi bị loại khỏi các lô sau)
    expiredOrders = Database.Order.findMany({
        where: {
            orderStatus: "PENDING_PAYMENT",
            expiresAt: { lt: now },
            id: { notIn: failedIds }
        },
        include: { items: true },
        orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
        take: SWEEP_BATCH_SIZE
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

            // Nhả số lượng giữ chỗ (theo thứ tự khóa cố định)
            FOR EACH item IN inLockOrder(order.items):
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
- Chụp ảnh toàn bộ danh sách khách hàng đang hoạt động (`CONFIRMED`) sang bảng phát thư `NewsletterDelivery` (một dòng mỗi người nhận) và ghi `recipientCount` — trong **cùng một transaction** với bước chuyển trạng thái.
- Bỏ khỏi hàng đợi những người đã hủy nhận tin kể từ lúc bắt đầu (`dropUnsubscribed`, chỉ khi bản tin còn `SENDING`) và trừ khỏi `recipientCount` (ADR-033).
- Mỗi phút gửi tối đa **`NEWSLETTER_BATCH_SIZE` email (mặc định 20)**, và trong cửa sổ 24 giờ không vượt **`NEWSLETTER_DAILY_LIMIT` (mặc định 300)** — tính cả email đang gửi — qua SMTP riêng của bản tin (Brevo, biến `NEWSLETTER_SMTP_*`), tách khỏi SMTP của email đơn hàng.
- Token hủy đăng ký riêng cho từng người được **sinh lúc gửi** (chỉ lưu SHA-256 trong `unsubscribeTokenHash`).
- Gắn header `List-Unsubscribe`, và thêm `List-Unsubscribe-Post` theo chuẩn **RFC 8058 One-Click Unsubscribe** khi có `PUBLIC_API_URL` — yêu cầu của Gmail / Yahoo với người gửi hàng loạt (giúp giảm khả năng vào spam, không đảm bảo tuyệt đối).
- Bước cuối mỗi lượt: đóng các bản tin không còn email chờ (`SENT`) và xóa dòng người nhận của bản tin đã xong quá 90 ngày (`DELIVERY_KEPT_DAYS`), giữ lại các bộ đếm.

> [!WARNING]
> Brevo **chưa được cấu hình** trên production (2026-12-15): thiếu `NEWSLETTER_SMTP_HOST` / `NEWSLETTER_MAIL_FROM` thì API hẹn giờ trả `409 NEWSLETTER_NOT_CONFIGURED`, nên worker không có bản tin nào để gửi.

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    participant Worker as Newsletter Worker (1 phút/lần)
    participant SendSvc as NewsletterSend Service
    participant DB as PostgreSQL
    participant Brevo as Brevo SMTP Server

    Worker->>SendSvc: Kích hoạt chu kỳ gửi runNewsletterTick() (bỏ qua nếu lượt trước chưa xong)
    
    SendSvc->>DB: 0. releaseStuck: thả các email SENDING kẹt quá 10 phút (Flow 44)
    SendSvc->>DB: 1. Claim chiến dịch (transaction): UPDATE NewsletterCampaign SET status = 'SENDING'<br/>WHERE id = ... AND status = 'SCHEDULED' AND scheduledAt <= NOW()
    SendSvc->>DB: 2. Cùng transaction: tạo NewsletterDelivery cho toàn bộ subscriber CONFIRMED + ghi recipientCount
    SendSvc->>DB: 3. dropUnsubscribed: xóa email PENDING của người không còn CONFIRMED, trừ recipientCount
    
    Note over SendSvc: 4. Lấy tối đa min(batchSize, hạn mức còn lại trong 24h) email PENDING
    
    loop Từng người nhận trong mẻ
        SendSvc->>DB: Claim từng email: UPDATE NewsletterDelivery SET status = 'SENDING', attempts + 1, unsubscribeTokenHash<br/>WHERE status = 'PENDING' AND campaign còn SENDING AND subscriber còn CONFIRMED
        Note over SendSvc: Sinh token hủy đăng ký riêng + Render HTML
        SendSvc->>Brevo: Gửi email SMTP kèm Header 'List-Unsubscribe' (+ One-Click khi có PUBLIC_API_URL)
        alt Gửi thành công
            SendSvc->>DB: UPDATE NewsletterDelivery SET status = 'SENT', sentAt = NOW()<br/>Tăng sentCount trên Chiến dịch
        else Lỗi vĩnh viễn (SMTP 5xx) hoặc đã thử 3 lần
            SendSvc->>DB: UPDATE NewsletterDelivery SET status = 'FAILED'<br/>Tăng failedCount trên Chiến dịch
        else Lỗi tạm thời
            SendSvc->>DB: Trả về PENDING để lượt sau thử lại
        end
    end

    opt Nếu chiến dịch không còn email PENDING / SENDING
        SendSvc->>DB: UPDATE NewsletterCampaign SET status = 'SENT', finishedAt = NOW()
    end
    SendSvc->>DB: 5. Xóa NewsletterDelivery của chiến dịch đã xong quá 90 ngày
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION runNewsletterTick(now = NOW(), limits = { dailyLimit: 300, batchSize: 20 }):
    releaseStuck(now)                 // Flow 44

    // 1. Nhận chiến dịch đã đến giờ hẹn
    dueCampaigns = Database.NewsletterCampaign.findMany({
        where: { status: "SCHEDULED", scheduledAt: { lte: now } },
        orderBy: [{ scheduledAt: "asc" }, { id: "asc" }]
    })

    FOR EACH camp IN dueCampaigns:
        Database.runTransaction(async (tx) => {
            // Chuyển sang SENDING (có điều kiện: worker khác hoặc lệnh Hủy đến trước thì count = 0)
            claim = tx.NewsletterCampaign.updateMany({
                where: { id: camp.id, status: "SCHEDULED", scheduledAt: { lte: now } },
                data: { status: "SENDING", startedAt: now }
            })
            IF claim.count == 1:
                // Snapshot toàn bộ người đăng ký hợp lệ vào bảng Delivery (token hủy sinh lúc gửi)
                recipients = tx.NewsletterSubscriber.findMany({ where: { status: "CONFIRMED" } })
                tx.NewsletterDelivery.createMany({
                    data: recipients.map(s => ({ campaignId: camp.id, subscriberId: s.id, email: s.email }))
                })
                tx.NewsletterCampaign.update({ where: { id: camp.id }, data: { recipientCount: recipients.length } })
            END IF
        })
    END FOR

    dropUnsubscribed()                // Bỏ email chờ của người đã hủy, trừ recipientCount (chỉ khi còn SENDING)

    // 2. Lấy 1 mẻ: tối đa batchSize, không vượt hạn mức 24h (tính cả email đang SENDING)
    budget = MIN(limits.batchSize, limits.dailyLimit - sentOrSendingInLast24h())
    batch = Database.NewsletterDelivery.findMany({
        where: { status: "PENDING", campaign: { status: "SENDING" } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: budget
    })

    FOR EACH item IN batch:
        IF isShuttingDown(): BREAK END IF
        token = randomToken()
        // Claim từng email bằng UPDATE có điều kiện; attempts = số thứ tự lượt nhận
        claim = UPDATE NewsletterDelivery SET status = 'SENDING', claimedAt = now,
                    attempts = attempts + 1, unsubscribeTokenHash = sha256(token)
                WHERE id = item.id AND status = 'PENDING'
                  AND campaign.status = 'SENDING' AND subscriber.status = 'CONFIRMED'
                RETURNING attempts
        IF claim IS EMPTY: CONTINUE END IF   // bản tin vừa bị hủy hoặc người nhận vừa hủy đăng ký

        TRY:
            sendNewsletterMessage({ to: item.email, ...renderCampaignEmail(...), headers: listUnsubscribeHeaders(token, ...) })
        CATCH err:
            giveUp = (err là SMTP 5xx) OR claim.attempts >= DELIVERY_MAX_ATTEMPTS // 3
            // Chỉ ghi nếu lượt nhận này vẫn là lượt mới nhất (khớp attempts)
            UPDATE NewsletterDelivery SET status = giveUp ? 'FAILED' : 'PENDING', error = mãLỗi
                WHERE id = item.id AND status = 'SENDING' AND attempts = claim.attempts
            IF giveUp: tăng failedCount END IF
            CONTINUE
        END TRY
        UPDATE NewsletterDelivery SET status = 'SENT', sentAt = now
            WHERE id = item.id AND status = 'SENDING' AND attempts = claim.attempts
        tăng sentCount (cùng transaction)
    END FOR

    finishCampaigns(now)              // SENDING → SENT khi không còn PENDING / SENDING
    purgeOldDeliveries(now)           // Xóa người nhận của bản tin đã xong quá 90 ngày
END FUNCTION
```

---

## FLOW 44: TỰ ĐỘNG GIẢI CỨU EMAIL BỊ KẸT (STUCK DELIVERIES SWEEP)

### 1. Bối cảnh đời thực: Server bị sập giữa chừng khi đang gửi thư
Worker đang gửi một mẻ 20 email. Đến email thứ 10 thì máy chủ đột ngột bị mất điện hoặc kết nối mạng internet bị rớt.
Lúc này, các email còn lại đang nằm ở trạng thái `SENDING` (Đang gửi dở dang).
Nếu không có cơ chế giải cứu: Các email này sẽ bị kẹt ở trạng thái `SENDING` mãi mãi, khiến chiến dịch không bao giờ có thể hoàn tất!

### 2. Thuật toán giải cứu tự động (Stuck Sweep)
Đầu mỗi chu kỳ (`releaseStuck`), worker quét các bản ghi `NewsletterDelivery` có `status = 'SENDING'` và `claimedAt` cũ hơn **10 phút** (`DELIVERY_STUCK_MINUTES`):
- **Nếu số lần thử gửi (`attempts`) còn dưới 3 (`DELIVERY_MAX_ATTEMPTS`):** Đưa trạng thái quay trở lại `PENDING` (`error = 'INTERRUPTED'`) để mẻ tiếp theo gửi lại.
- **Nếu đã thử 3 lần mà vẫn sập:** Khẳng định bức thư này có vấn đề, đánh dấu `status = 'FAILED'` và tăng số lượng thất bại trên chiến dịch.

Mọi lệnh cập nhật đều khớp đúng `attempts` đã đọc, nên một lượt gửi quá chậm (đã bị thả và nhận lại) không ghi đè kết quả lượt mới. Đánh đổi có chủ đích (**at-least-once**): nếu tiến trình chết đúng lúc giữa "đã gửi" và "đánh dấu SENT", một email có thể bị gửi lặp sau 10 phút — chấp nhận còn hơn lặng lẽ bỏ sót.

---

## FLOW 45: TỰ ĐỘNG XÓA NGƯỜI ĐĂNG KÝ CHƯA XÁC NHẬN QUÁ 7 NGÀY

### 1. Bối cảnh đời thực: Tuân thủ Nghị định 13/2023 & Dọn dẹp dữ liệu rác
Ai đó nhập bừa email vào form đăng ký nhận tin ở Footer (Flow 15) nhưng không bao giờ mở email để bấm xác nhận.
Đường link xác nhận chỉ có hiệu lực 48 giờ (`CONFIRM_LINK_VALID_HOURS`), nên sau 7 ngày (`PENDING_KEPT_DAYS`) gần như chắc chắn người đó sẽ không xác nhận nữa.
Theo quy định bảo vệ dữ liệu cá nhân (Decree 13/2023): Doanh nghiệp không được phép lưu trữ email của người dùng nếu họ không hoàn tất đồng thuận.
Worker (`purgePending()` trong `backend/services/newsletter.service.ts`) tự động chạy lúc khởi động rồi **mỗi giờ 1 lần** (giới hạn tính bằng ngày nên mỗi giờ là đủ):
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
Ảnh mồ côi còn sinh ra khi khách bỏ ảnh lúc sửa đánh giá, hoặc đánh giá bị xóa theo sản phẩm / tài khoản. Worker chạy lúc khởi động rồi **mỗi 24 giờ**, **chỉ khi `NODE_ENV=production` và Cloudinary đã cấu hình** (dev dùng chung tài khoản / thư mục Cloudinary với live; nếu chạy ở dev, ảnh của khách thật sẽ bị coi là không dùng):
1. Liệt kê toàn bộ ảnh trong thư mục `<CLOUDINARY_FOLDER>/reviews/` (mặc định `miniecom-petshop/reviews/`) qua Admin API (500 ảnh/trang, tối đa 10 trang). Danh sách phải đọc xong trọn vẹn trước khi xóa; thiếu `CLOUDINARY_CLOUD_NAME` thì dừng.
2. Đối chiếu với `public_id` của **mọi** ảnh mà bảng `ProductReview` còn dùng (mọi trạng thái).
3. Ảnh **không gắn với bất kỳ bài đánh giá nào** và **cũ hơn 24 giờ** (`GRACE_HOURS`, để ảnh của đánh giá đang viết dở được an toàn) $\rightarrow$ Gọi API của Cloudinary xóa vĩnh viễn, lô 100 ảnh, tối đa 500 ảnh mỗi lần chạy (`MAX_DELETE`). Không bao giờ chạm tới ảnh ngoài prefix `reviews/` (ảnh sản phẩm, blog).

---

## FLOW 47: TỰ ĐỘNG LÀM MỚI BỘ NHỚ ĐỆM TRANG TĨNH (ON-DEMAND ISR REVALIDATION)

> [!NOTE]
> Đây là đỉnh cao của sự kết hợp giữa hiệu năng tốc độ tải trang (Next.js Static Generation) và tính tươi mới tức thì của dữ liệu.

### 1. Bối cảnh đời thực
- Website Woofle & Meowcaron sử dụng Next.js 16 (App Router) với bộ nhớ đệm dữ liệu gắn tag, tự hết hạn sau 5 phút. Khách hàng truy cập vào trang danh mục rất nhanh vì dữ liệu đã nằm sẵn trong cache, không phải gọi lại backend.
- 10h00: Quản trị viên vào trang Admin cập nhật giảm giá chiếc bát ăn cho mèo từ 200.000đ xuống 150.000đ.
- Làm sao để khách hàng vào web lúc 10h00:01 giây nhìn thấy ngay giá mới 150.000đ mà không cần phải chờ 5 phút hết hạn cache?

### 2. Cơ chế làm mới qua Thẻ Tag (Tag-based Invalidation)
Mỗi nhóm dữ liệu được gắn một thẻ định danh độc lập:
`REVALIDATE_TAGS = ['products', 'categories', 'blog', 'gallery', 'settings', 'reviews']`

Khi Admin bấm Lưu thay đổi sản phẩm:
1. Backend lưu vào PostgreSQL thành công (request đi qua relay BFF `/api/admin/...`, ADR-029).
2. Frontend Admin gọi `revalidateStorefront(['products', 'categories'])` (`frontend-petshop/lib/adminRevalidate.ts`), hàm này gửi sang endpoint nội bộ của Next.js — **không có header `Authorization`**, phiên admin nằm trong cookie httpOnly:
   ```http
   POST /api/revalidate
   Content-Type: application/json
   Cookie: <cookie phiên httpOnly>

   { "tags": ["products", "categories"] }
   ```
   Nếu access token vừa hết hạn (401/403), hàm làm mới phiên qua `sharedRefresh()` rồi thử lại một lần; lỗi chỉ được ghi log vì việc lưu đã thành công và cache tự hết hạn trong 5 phút.
3. Endpoint Next.js (`frontend-petshop/app/api/revalidate/route.ts`) chặn request khác origin, lấy access token từ cookie và hỏi Backend `/auth/me` (`authorizeRevalidate` trong `frontend-petshop/lib/bff/revalidate.ts`) — vai trò không bao giờ đọc từ request.
4. Next.js kích hoạt hàm xóa thẻ đệm, `expire: 0` để người xem kế tiếp nhận ngay dữ liệu mới thay vì một lần dữ liệu cũ nữa:
   ```typescript
   revalidateTag('products', { expire: 0 });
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
    FEAdmin->>BE: PATCH /api/admin/products/{id}/with-variants<br/>(relay BFF → PATCH /api/v1/products/{id}/with-variants)
    BE-->>FEAdmin: HTTP 200 OK (Đã lưu xong)
    
    Note over FEAdmin: KÍCH HOẠT LÀM MỚI BỘ NHỚ ĐỆM TỨC THÌ:
    FEAdmin->>BFF: POST /api/revalidate { tags: ["products", "categories"] } (cookie phiên)
    BFF->>BE: GET /auth/me (Bearer token lấy từ cookie, xác minh quyền Admin)
    BE-->>BFF: Role = 'admin' (Hợp lệ)
    
    BFF->>Cache: revalidateTag(tag, { expire: 0 }) cho từng tag
    Note over Cache: Hủy dữ liệu cache gắn thẻ "products", "categories"!
    BFF-->>FEAdmin: HTTP 200 OK { data: { revalidated: ["products", "categories"] } }

    Note over Guest,Cache: Khách hàng truy cập ngay giây tiếp theo:
    Guest->>Cache: GET /san-pham/bat-an-meo
    Cache-->>Guest: Trả về trang HTML MỚI NHẤT với giá 150.000đ tức thì!
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION POST_api_revalidate(request):
    IF request khác origin: RETURN 403 (rejectCrossOrigin)
    accessToken = sessionCookie.get("access")       // cookie httpOnly (ADR-029)
    body = request.body // { tags: ["products", "categories"] }

    // 1. Kiểm tra danh sách thẻ tags hợp lệ: mảng không rỗng, MỌI phần tử đều thuộc danh sách
    REVALIDATE_TAGS = ["blog", "gallery", "products", "categories", "settings", "reviews"]
    IF body.tags không phải mảng OR rỗng OR có tag lạ:
        RETURN error(400, "BAD_REQUEST")
    END IF
    IF accessToken IS NULL:
        RETURN error(401, "UNAUTHENTICATED")
    END IF

    // 2. Xác thực quyền Admin với Backend
    TRY:
        res = AWAIT fetch(NEXT_PUBLIC_API_URL + "/auth/me", { headers: { Authorization: "Bearer " + accessToken } })
    CATCH:
        RETURN error(502, "BACKEND_UNAVAILABLE")
    END TRY
    IF res.data.role != "admin":
        RETURN error(403, "FORBIDDEN")
    END IF

    // 3. Kích hoạt làm mới từng thẻ Tag trên Next.js
    FOR EACH tag IN unique(body.tags):
        revalidateTag(tag, { expire: 0 })
    END FOR

    RETURN success({ revalidated: tags })
END FUNCTION
```

---

## PHỤ LỤC: DỌN REFRESH TOKEN HẾT HẠN (`pruneRefreshTokens`)

Mỗi lần đăng nhập và mỗi lần làm mới phiên đều thêm một dòng vào `RefreshToken`, trước đây không ai xóa. Worker `backend/workers/pruneRefreshTokens.ts` chạy lúc khởi động rồi **mỗi 24 giờ**, xóa các token có `expiresAt` cũ hơn **30 ngày** (`KEPT_DAYS_AFTER_EXPIRY`):
```sql
DELETE FROM "RefreshToken" WHERE "expiresAt" < NOW() - INTERVAL '30 days';
```
Vì sao không xóa ngay khi hết hạn? Một token đã dùng mà bị trình lại là dấu hiệu bị đánh cắp và khiến mọi phiên của tài khoản bị đóng (reuse detection, `backend/services/token.service.ts`). Giữ thêm 30 ngày để tín hiệu này vẫn còn (ADR-033). Chi tiết luồng phiên: [AUTHENTICATION.md](../security/AUTHENTICATION.md).

---
*CHÚC MỪNG BẠN! Bạn đã hoàn thành toàn bộ 10 tập chuyên sâu mổ xẻ 47 luồng nghiệp vụ của hệ thống Petshop E-Commerce. Giờ đây bạn đã sở hữu bức tranh toàn cảnh và kiến thức kỹ thuật vững chắc của một Software Architect thực thụ!*
