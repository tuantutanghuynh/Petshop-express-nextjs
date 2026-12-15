# TẬP 04: BẢN TIN EMAIL & TIẾP THỊ (NEWSLETTER DOUBLE OPT-IN)
## (Deep-Dive Flows 15 - 17: Tiếp Thị Chuẩn Quốc Tế & Tuân Thủ Pháp Luật)

> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
> **Phân hệ:** Newsletter Subscription & Email Marketing (ADR-021, ADR-025, ADR-033)  
> **Các luồng đảm nhiệm:** Flow 15 $\rightarrow$ Flow 17  
> **Thành phần phụ trách chính:**  
> - `backend/services/newsletter.service.ts`  
> - `backend/controllers/newsletter.controller.ts`  
> - `backend/services/email.service.ts` (`sendNewsletterConfirm`, `sendNewsletterWelcome` qua SMTP — Brevo theo ADR-025)  
> - `backend/constants/newsletter.ts` (`NEWSLETTER_CONSENT_TEXT`, `CONFIRM_LINK_VALID_HOURS`, `RESEND_AFTER_MINUTES`, `PENDING_KEPT_DAYS`)  
> - Frontend: `frontend-petshop/components/layout/NewsletterForm.tsx`, `components/newsletter/ConfirmSubscription.tsx`, `components/newsletter/UnsubscribeButton.tsx`, BFF `frontend-petshop/app/api/newsletter/{subscribe,confirm,unsubscribe}/route.ts`

> [!NOTE]
> Trình duyệt gọi BFF `/api/newsletter/...`; route handler Next.js dùng `relayPublic()` chuyển tiếp sang `/api/v1/newsletter/...` kèm IP thật của khách, để rate limit theo từng khách: subscribe 5 lượt / 15 phút / IP, confirm và unsubscribe 10 lượt (`429 RATE_LIMITED`). Gửi **chiến dịch** bản tin (campaign) nằm ở [Tập 09](./09-ADMIN-CHIEN-DICH-EMAIL.md).

---

## 📑 MỤC LỤC TẬP 04
1. [Flow 15: Đăng ký nhận tin xác thực 2 bước (Double Opt-in & Nghị định 13/2023)](#flow-15-đăng-ký-nhận-tin-xác-thực-2-bước-double-opt-in)
2. [Flow 16: Xác nhận đăng ký nhận tin (Single-use Token & Welcome Email)](#flow-16-xác-nhận-đăng-ký-nhận-tin-confirm-subscription)
3. [Flow 17: Hủy đăng ký nhận tin (1-Click Unsubscribe RFC 8058 & Campaign Metrics)](#flow-17-hủy-đăng-ký-nhận-tin-unsubscribe-flow)

---

## FLOW 15: ĐĂNG KÝ NHẬN TIN XÁC THỰC 2 BƯỚC (DOUBLE OPT-IN)

### 1. Bối cảnh đời thực: Tại sao không gửi tin ngay khi khách điền email?
Hãy tưởng tượng ai đó ghét bạn, họ lấy email của bạn và điền vào hàng trăm trang web khiêu dâm, vay nợ, cờ bạc. Hòm thư của bạn sẽ lập tức bị "dội bom" thư rác.
Nếu trang web Petshop chỉ cần ai đó gõ email vào là tự động gửi thư quảng cáo hàng tuần:
- Khách hàng vô tội sẽ bực tức và bấm nút **"Báo cáo Spam" (Report Spam)**.
- Khi tỷ lệ báo cáo spam vượt quá 0.1%, các ông lớn như Google (Gmail), Microsoft (Outlook) sẽ **cho toàn bộ tên miền và IP của Petshop vào "danh sách đen" (Blacklist)**. Kể từ đó, mọi email gửi mã đơn hàng, email đặt lại mật khẩu của toàn bộ khách hàng đều sẽ rơi thẳng vào thùng rác (Spam box) hoặc bị chặn hoàn toàn!
- **Rủi ro pháp lý:** Theo **Nghị định 13/2023/NĐ-CP** của Chính phủ Việt Nam về bảo vệ dữ liệu cá nhân, doanh nghiệp bắt buộc phải có bằng chứng chứng minh người sở hữu email đã tự nguyện đồng thuận (Consent) trước khi gửi thông điệp tiếp thị.

### 2. Giải pháp: Cơ chế Xác nhận 2 bước (Double Opt-in)
1. **Bước 1 (Single Opt-in):** Khách gõ email và bấm "Đăng ký" (câu đồng ý `NEWSLETTER_CONSENT_TEXT` hiện ngay dưới ô nhập; bấm gửi = đồng ý, BFF gửi kèm `consent: true`). Hệ thống chỉ ghi nhận trạng thái là `PENDING` (Chờ xác nhận) và lưu bằng chứng câu chữ đồng thuận (`consentText`, `consentAt`).
2. **Bước 2 (Double Opt-in):** Hệ thống gửi một email chứa đường link xác nhận duy nhất đến hòm thư đó. Chỉ khi người đó đăng nhập vào hòm thư và bấm vào link, địa chỉ email đó mới chính thức trở thành `CONFIRMED`.

### 3. Bí mật bảo mật: Không bao giờ lưu Token thô vào Cơ sở dữ liệu!
Nếu Hacker xâm nhập được vào Database và thấy toàn bộ token xác nhận dạng văn bản thô, chúng có thể tự động kích hoạt hàng triệu email ảo.
- Hệ thống sinh ra một chuỗi ngẫu nhiên 32 bytes cực mạnh:
  ```typescript
  const rawToken = crypto.randomBytes(32).toString('hex'); // Gửi trong link email
  ```
- Nhưng trong Database, hệ thống **CHỈ LƯU BẢN BĂM SHA-256**:
  ```typescript
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex'); // Lưu vào DB
  ```
$\rightarrow$ Kẻ trộm dữ liệu nhìn vào bảng chỉ thấy một chuỗi băm vô nghĩa, không thể dịch ngược để lấy link xác nhận được!

### 4. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Visitor as Khách Truy Cập Web
    participant FE as Next.js Footer
    participant BE as Newsletter Service
    participant DB as PostgreSQL
    participant Mail as Brevo SMTP Service

    Visitor->>FE: Nhập email "khach@gmail.com" (câu đồng ý hiện dưới ô nhập)
    FE->>BE: POST /api/newsletter/subscribe (BFF) → POST /api/v1/newsletter/subscribe { email, consent: true }
    Note over BE: Route: email trim + lower-case, ≤ 254 ký tự, isEmail; consent === true (sai → 422)
    
    Note over BE: 1. Sinh Token ngẫu nhiên (rawToken)<br/>2. Băm SHA-256 (tokenHash)
    Note over BE: 3. Kiểm tra trạng thái hiện tại của email trong DB:
    
    alt Nếu là email mới hoàn toàn
        BE->>DB: INSERT INTO NewsletterSubscriber (email, status: 'PENDING', confirmTokenHash, consentText, confirmExpiresAt: now + 48h)
    else Nếu email đã hủy (UNSUBSCRIBED) hoặc PENDING mà thư trước đã gửi quá 10 phút
        BE->>DB: UPDATE NewsletterSubscriber SET status = 'PENDING', confirmTokenHash = ... WHERE email = ... AND (điều kiện trên)
    else Nếu email đã CONFIRMED, hoặc PENDING trong 10 phút
        Note over BE: Không làm gì cả (Chống spam email kích hoạt)
    end

    opt Nếu cần gửi email xác nhận (send == true)
        BE->>Mail: Gửi email (không chờ kết quả SMTP) chứa link: {PUBLIC_SITE_URL}/xac-nhan-dang-ky?token={rawToken}
        Mail-->>Visitor: Hộp thư khách nhận email mời xác nhận
    end

    BE-->>FE: HTTP 200 OK ("Kiểm tra hộp thư để xác nhận đăng ký.") — giống hệt nhau cho mọi email
    FE-->>Visitor: Thông báo hướng dẫn mở hòm thư
```

### 5. Mã giả (Pseudocode)

```typescript
FUNCTION handleNewsletterSubscribe(email):
    // 1. Route đã kiểm tra email (isEmail, ≤ 254, lower-case) và consent === true → sai thì 422 VALIDATION_ERROR

    now = NOW()
    rawToken = crypto.randomBytes(32).toString("hex")
    tokenHash = sha256(rawToken)
    expiresAt = now + CONFIRM_LINK_VALID_HOURS // Link có hạn trong 48 giờ
    // Người không xác nhận: worker purgePendingSubscribers xoá dòng PENDING sau PENDING_KEPT_DAYS (7 ngày, tính từ consentAt)

    // 2. Thử cập nhật nếu email đã tồn tại và đang ở trạng thái UNSUBSCRIBED
    // hoặc PENDING nhưng đã quá thời gian giới hạn gửi lại (RESEND_AFTER_MINUTES)
    updateResult = Database.NewsletterSubscriber.updateMany({
        where: {
            email: email,
            OR: [
                { status: "UNSUBSCRIBED" },
                { 
                    status: "PENDING", 
                    confirmSentAt: { lt: now - RESEND_AFTER_MINUTES } // 10 phút, chống bấm gửi lại liên tục
                }
            ]
        },
        data: {
            status: "PENDING",
            confirmTokenHash: tokenHash,
            confirmExpiresAt: expiresAt,
            confirmSentAt: now,
            consentText: NEWSLETTER_CONSENT_TEXT,
            consentAt: now,
            unsubscribedAt: NULL
        }
    })

    shouldSendEmail = false
    IF updateResult.count == 1:
        shouldSendEmail = true
    ELSE:
        // Thử tạo mới
        TRY:
            Database.NewsletterSubscriber.create({
                data: {
                    email: email,
                    status: "PENDING",
                    confirmTokenHash: tokenHash,
                    confirmExpiresAt: expiresAt,
                    confirmSentAt: now,
                    consentText: NEWSLETTER_CONSENT_TEXT,
                    consentAt: now
                }
            })
            shouldSendEmail = true
        CATCH DatabaseUniqueConstraintException:
            // Email đã CONFIRMED hoặc đang trong thời gian chờ -> Im lặng bỏ qua
            shouldSendEmail = false
        END TRY
    END IF

    // 3. Bắn email qua SMTP — không await: chờ SMTP sẽ làm email mới trả lời chậm hơn email cũ (lộ thông tin)
    IF shouldSendEmail:
        confirmUrl = siteUrl + "/xac-nhan-dang-ky?token=" + rawToken   // siteUrl từ env PUBLIC_SITE_URL (config/env.ts)
        void sendNewsletterConfirm(email, confirmUrl).catch(logMailFailure)
    END IF

    // Luôn trả về thông điệp thành công chung để kẻ xấu không dò quét được email nào đã đăng ký
    RETURN sendSuccess({ message: SUBSCRIBE_MESSAGE })   // 'Kiểm tra hộp thư để xác nhận đăng ký.'
END FUNCTION
```

---

## FLOW 16: XÁC NHẬN ĐĂNG KÝ NHẬN TIN (CONFIRM SUBSCRIPTION)

### 1. Bối cảnh đời thực
Khách mở email trong hòm thư cá nhân và bấm vào nút "Xác nhận đăng ký".
Hệ thống đón nhận token từ đường dẫn, kiểm tra xem link có bị sửa hay đã hết hạn chưa.
Nếu hợp lệ:
1. Chuyển trạng thái người dùng thành `CONFIRMED` chính thức.
2. **Hủy ngay token xác nhận cũ** (Token dùng 1 lần - Single-use token): Nếu khách click lại link lần thứ hai, link sẽ báo đã sử dụng hoặc hết hạn.
3. Sinh ra một chiếc chìa khóa bí mật mới: **Mã hủy đăng ký (`unsubscribeToken`)** gửi kèm trong email chào mừng (Welcome Email).

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Người Dùng Mở Email
    participant Browser as Trình Duyệt Web
    participant BE as Newsletter Service
    participant DB as PostgreSQL
    participant Mail as Brevo SMTP

    User->>Browser: Bấm link xác nhận trong email (/xac-nhan-dang-ky?token=abc...)
    Browser->>BE: ConfirmSubscription tự gửi khi trang mở:<br/>POST /api/newsletter/confirm (BFF) → POST /api/v1/newsletter/confirm { token: "abc..." }
    
    Note over BE: 1. Băm token: tokenHash = sha256("abc...")
    BE->>DB: 2. Tra cứu: SELECT * FROM NewsletterSubscriber<br/>WHERE confirmTokenHash = tokenHash
    
    alt Không tìm thấy HOẶC đã hết hạn
        DB-->>BE: Null
        BE-->>Browser: HTTP 400 INVALID_TOKEN ("Link không hợp lệ hoặc đã hết hạn")
    end

    Note over BE: 3. Sinh token hủy đăng ký mới (rawUnsubToken)<br/>unsubHash = sha256(rawUnsubToken)
    
    BE->>DB: 4. CẬP NHẬT NGUYÊN TỬ (Atomic Update):<br/>SET status = 'CONFIRMED', confirmedAt = now(),<br/>confirmTokenHash = NULL (Xóa token kích hoạt),<br/>unsubscribeTokenHash = unsubHash<br/>WHERE id = ... AND status = 'PENDING' AND confirmExpiresAt > now()

    BE->>Mail: 5. Gửi Welcome Email (không chờ) kèm link Hủy đăng ký cá nhân /huy-dang-ky?token=...
    Mail-->>User: Thư chào mừng từ Woofle & Meowcaron
    
    BE-->>Browser: HTTP 200 OK { confirmed: true }
    Browser-->>User: Hiển thị thông báo đã xác nhận (mã giảm giá đầu tiên: chưa làm)
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION confirmSubscription(rawToken):
    tokenHash = sha256(rawToken)
    now = NOW()

    // 1. Tìm bản ghi có mã băm khớp
    subscriber = Database.NewsletterSubscriber.findUnique({
        where: { confirmTokenHash: tokenHash }
    })
    IF subscriber IS NULL:
        THROW ApiError(400, "INVALID_TOKEN", "Link không hợp lệ hoặc đã hết hạn")
    END IF

    // 2. Tạo mã hủy đăng ký bí mật (Single-use Unsubscribe Token)
    rawUnsubscribeToken = crypto.randomBytes(32).toString("hex")
    unsubHash = sha256(rawUnsubscribeToken)

    // 3. Chạy cập nhật có điều kiện nguyên tử
    updateResult = Database.NewsletterSubscriber.updateMany({
        where: {
            id: subscriber.id,
            confirmTokenHash: tokenHash,
            status: "PENDING",
            confirmExpiresAt: { gt: now }
        },
        data: {
            status: "CONFIRMED",
            confirmedAt: now,
            confirmTokenHash: NULL, // Tiêu hủy token xác nhận sau 1 lần dùng
            confirmExpiresAt: NULL,
            unsubscribeTokenHash: unsubHash // Lưu mã băm hủy đăng ký
        }
    })

    IF updateResult.count != 1:
        THROW ApiError(400, "INVALID_TOKEN", "Link không hợp lệ hoặc đã hết hạn")
    END IF

    // 4. Gửi email chào mừng kèm link hủy đăng ký (không await)
    unsubUrl = siteUrl + "/huy-dang-ky?token=" + rawUnsubscribeToken
    void sendNewsletterWelcome(subscriber.email, unsubUrl).catch(logMailFailure)

    RETURN sendSuccess({ confirmed: true })
END FUNCTION
```

---

## FLOW 17: HỦY ĐĂNG KÝ NHẬN TIN (UNSUBSCRIBE FLOW)

### 1. Bối cảnh đời thực: Chuẩn mực 1-Click Unsubscribe (RFC 8058)
Bạn không còn nuôi thú cưng nữa hoặc cảm thấy các bản tin khuyến mãi không còn hữu ích.
Theo luật bảo vệ người tiêu dùng quốc tế và tiêu chuẩn của Gmail/Yahoo từ năm 2024:
- Mọi email tiếp thị **BẮT BUỘC phải có nút "Hủy đăng ký" (Unsubscribe) rõ ràng ở chân trang**.
- Quá trình hủy đăng ký phải diễn ra dễ dàng, **tuyệt đối không được bắt khách phải đăng nhập tài khoản hoặc trả lời câu hỏi khảo sát phiền toái mới cho hủy**.

### 2. Hai cấp độ Token hủy đăng ký tinh vi trong hệ thống
Hệ thống Petshop thiết kế 2 loại Token hủy đăng ký cực kỳ thông minh:
1. **Token cá nhân của Subscriber (Trong email chào mừng):** Nhấn vào là hủy toàn bộ việc nhận tin của tài khoản đó.
2. **Token gắn liền với từng Chiến dịch gửi cụ thể (`NewsletterDelivery`):**
   - Khi shop gửi chiến dịch "Siêu Sale 11/11", mỗi người nhận được phát một token riêng biệt gắn với dòng `NewsletterDelivery` của chiến dịch đó.
   - Khi khách bấm Hủy: Hệ thống vừa chuyển người đó sang `UNSUBSCRIBED`, **vừa tự động tăng chỉ số `unsubscribeCount` trên chính chiến dịch đó**.
   - Giúp đội ngũ Marketing đo lường chính xác: *"Chiến dịch 11/11 nội dung có phản cảm không mà khiến tận 50 người bấm hủy đăng ký?"*.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Người Đọc Email
    participant BE as Newsletter Service
    participant DB as PostgreSQL

    alt Khách mở link trong email
        User->>BE: Trang /huy-dang-ky?token=... → bấm UnsubscribeButton<br/>→ POST /api/newsletter/unsubscribe (BFF) → POST /api/v1/newsletter/unsubscribe { token }
    else Gmail / Yahoo bấm nút "Unsubscribe" (RFC 8058, header List-Unsubscribe-Post)
        User->>BE: POST /api/v1/newsletter/one-click?token=... (chỉ có khi cấu hình PUBLIC_API_URL)
    end
    Note over BE: 1. Băm token: tokenHash = sha256(unsubToken)
    
    alt Trường hợp 1: Token hủy chung (Lưu trên bảng Subscriber)
        BE->>DB: Tra cứu NewsletterSubscriber WHERE unsubscribeTokenHash = tokenHash
        DB-->>BE: Tìm thấy Subscriber
        BE->>DB: UPDATE NewsletterSubscriber SET status = 'UNSUBSCRIBED', unsubscribedAt = now()
    else Trường hợp 2: Token gắn liền với Chiến dịch (Bảng NewsletterDelivery)
        BE->>DB: Tra cứu NewsletterDelivery WHERE unsubscribeTokenHash = tokenHash
        DB-->>BE: Tìm thấy bản ghi Delivery (kèm campaignId, subscriberId)
        Note over BE: CHẠY TRANSACTION:
        BE->>DB: 1. UPDATE NewsletterSubscriber SET status = 'UNSUBSCRIBED'<br/>WHERE id = subscriberId AND status = 'CONFIRMED' AND confirmedAt <= delivery.createdAt
        BE->>DB: 2. (nếu bước 1 đổi được 1 dòng) UPDATE NewsletterDelivery SET unsubscribedAt = now() WHERE unsubscribedAt IS NULL
        BE->>DB: 3. (nếu bước 2 đổi được 1 dòng) UPDATE NewsletterCampaign SET unsubscribeCount = unsubscribeCount + 1
    end

    BE-->>User: HTTP 200 JSON { unsubscribed: true } (bấm lại link vẫn 200; token lạ → 400 INVALID_TOKEN)
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION handleUnsubscribe(rawToken):
    tokenHash = sha256(rawToken)
    now = NOW()

    // 1. Kiểm tra xem có phải Token cá nhân không
    subscriber = Database.NewsletterSubscriber.findUnique({
        where: { unsubscribeTokenHash: tokenHash }
    })
    IF subscriber IS NOT NULL:
        Database.NewsletterSubscriber.updateMany({
            where: { id: subscriber.id, status: "CONFIRMED" },
            data: { status: "UNSUBSCRIBED", unsubscribedAt: now }
        })
        RETURN   // controller trả { unsubscribed: true }; gọi lại vẫn 200
    END IF

    // 2. Nếu không, kiểm tra xem có phải Token của chiến dịch cụ thể không
    delivery = Database.NewsletterDelivery.findUnique({
        where: { unsubscribeTokenHash: tokenHash },
        include: { subscriber: true }
    })
    IF delivery IS NULL:
        THROW ApiError(400, "INVALID_TOKEN", "Link không hợp lệ hoặc đã hết hạn")
    END IF

    // 3. Chạy Transaction cập nhật cả người dùng và chỉ số chiến dịch
    Database.runTransaction(async (tx) => {
        // Hủy đăng ký người dùng (chỉ hủy nếu ngày đăng ký trước thời điểm gửi thư này)
        subUpdate = tx.NewsletterSubscriber.updateMany({
            where: { 
                id: delivery.subscriberId, 
                status: "CONFIRMED",
                confirmedAt: { lte: delivery.createdAt }
            },
            data: { status: "UNSUBSCRIBED", unsubscribedAt: now }
        })

        // Nếu thực sự có hủy người dùng
        IF subUpdate.count != 1: RETURN

        // Đánh dấu dòng delivery này là nguyên nhân khiến khách hủy (mỗi delivery chỉ đếm 1 lần)
        marked = tx.NewsletterDelivery.updateMany({
            where: { id: delivery.id, unsubscribedAt: NULL },
            data: { unsubscribedAt: now }
        })
        // Tăng bộ đếm trên chiến dịch để Marketing xem báo cáo
        IF marked.count == 1:
            tx.NewsletterCampaign.update({
                where: { id: delivery.campaignId },
                data: { unsubscribeCount: { increment: 1 } }
            })
        END IF
    })

    RETURN   // controller trả { unsubscribed: true }
END FUNCTION
```

---
*Kết thúc Tập 04. Bạn đã nắm vững nghệ thuật tiếp thị qua email đúng luật và bảo mật cao. Tiếp theo, hãy cùng bước vào hậu trường quản lý thực chiến của người quản trị tại [**Tập 05: QUẢN TRỊ ĐƠN HÀNG & KHO HÀNG ADMIN**](./05-ADMIN-DON-HANG-VA-KHO.md).*
