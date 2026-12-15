# TẬP 09: QUẢN TRỊ CHIẾN DỊCH TIẾP THỊ EMAIL (ADMIN CAMPAIGNS)
## (Deep-Dive Flows 39 - 41: Vũ Khí Tăng Trưởng Doanh Thu Bằng Email Marketing Chuẩn Mực)

> **Phân hệ:** Admin Newsletter Campaigns & Subscriber Audience  
> **Các luồng đảm nhiệm:** Flow 39 $\rightarrow$ Flow 41  
> **Thành phần phụ trách chính:**  
> - `backend/services/newsletterCampaign.service.ts`  
> - `backend/services/newsletterEmail.service.ts`  
> - `backend/services/newsletter.service.ts` (List Subscribers)  
> - `backend/services/email.service.ts` (Brevo SMTP Engine)  
> - `backend/services/newsletterSend.service.ts` + `backend/workers/sendNewsletters.ts` (worker gửi, xem Tập 10)  
> - Giao diện: `/admin/ban-tin` (chiến dịch), `/admin/dang-ky-nhan-tin` (danh bạ) — trình duyệt gọi `/api/admin/newsletter/...` (route BFF `frontend-petshop/app/api/admin/[...path]/route.ts`, token trong cookie httpOnly — ADR-029).

> [!WARNING]
> **Trạng thái hiện tại (2026-12-15):** Brevo SMTP **chưa được cấu hình** trên server production. Thiếu `NEWSLETTER_SMTP_HOST` hoặc `NEWSLETTER_MAIL_FROM` thì ở production, **Hẹn giờ / Gửi ngay** và **Gửi thử** trả `409 NEWSLETTER_NOT_CONFIGURED` (`assertNewsletterReady()`); soạn, sửa, xóa bản nháp vẫn dùng được. Ở development, email được in ra console thay vì gửi thật.

---

## 📑 MỤC LỤC TẬP 09
1. [Flow 39: Soạn thảo & Quản lý chiến dịch bản tin (Markdown, Thẻ sản phẩm nổi bật & Tiền tố [QC])](#flow-39-soạn-thảo--quản-lý-chiến-dịch-bản-tin)
2. [Flow 40: Lên lịch & Gửi email thử nghiệm (Test Email [Thử] & Dừng khẩn cấp CANCELLED)](#flow-40-lên-lịch--gửi-email-thử-nghiệm)
3. [Flow 41: Quản lý danh bạ người đăng ký nhận tin (Audience List & Bằng chứng đồng thuận)](#flow-41-quản-lý-danh-bạ-người-đăng-ký-nhận-tin)

---

## FLOW 39: SOẠN THẢO & QUẢN LÝ CHIẾN DỊCH BẢN TIN

### 1. Bối cảnh đời thực: Gửi thông điệp đến hàng vạn khách hàng
Vào dịp cuối tuần, chủ shop muốn gửi một bức thư chào ngày mới cho 10.000 khách hàng thân thiết:
- Chủ đề: *"Bí quyết giữ ấm cho chó mèo khi mùa đông về"*.
- Trong thư có đoạn văn chia sẻ kinh nghiệm, kèm theo 3 sản phẩm đệm sưởi và áo len đang giảm giá 20%.
- Bức thư phải hiển thị tuyệt đẹp trên cả điện thoại iPhone, Android và máy tính, không bị vỡ khung hình.

### 2. Các tính năng kỹ thuật thông minh (ADR-025)
1. **Soạn thảo bằng Markdown siêu nhẹ:** Nội dung thư (tối đa 20.000 ký tự, `CAMPAIGN_LIMITS`) được viết bằng Markdown, backend kết xuất (`renderCampaignEmail` trong `newsletterEmail.service.ts`: `marked` + `sanitize-html` cùng allow-list với storefront, style inline) sang mã HTML dạng bảng rộng 600px (Email Table HTML) để hiển thị ổn định trên các ứng dụng đọc thư như Gmail, Apple Mail, Microsoft Outlook. Có thêm dòng `preheader` (≤ 150 ký tự).
2. **Tự động gắn thẻ Sản phẩm / Bài viết nổi bật (`featured`):**
   - Admin chỉ cần chọn tối đa 6 sản phẩm hoặc bài viết có sẵn trong shop (`featured: [{ type: 'post' | 'product', id }]`).
   - Lúc lưu, hệ thống chỉ kiểm tra các mục còn tồn tại (mọi trạng thái); **lúc gửi** (`resolveCards`) mới bốc ảnh thumbnail, tên, giá bán rẻ nhất hiện tại (`minPrice`) của sản phẩm hoặc tóm tắt bài viết để chèn thành các thẻ Card bên dưới email. Bài chưa xuất bản / sản phẩm không còn `ACTIVE` lúc gửi sẽ tự bị bỏ qua.
3. **Tuân thủ quy định dán nhãn quảng cáo pháp luật (`isAdvertising`):**
   - Theo Nghị định 91/2020/NĐ-CP về chống tin nhắn rác, email quảng cáo bắt buộc phải dán nhãn nhận diện.
   - Cờ `isAdvertising` **mặc định bật**; khi `true`, hệ thống tự động gắn thêm tiền tố **`[QC] `** (`ADVERTISING_PREFIX`) vào tiêu đề thư (Subject), ví dụ: `[QC] Đại tiệc đệm sưởi ấm cho thú cưng tuần này`. Chủ shop cần tự kiểm lại điều khoản (ADR-025).

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Marketer as Nhân Viên Marketing
    participant BE as Campaign Service
    participant Render as Email Renderer
    participant DB as PostgreSQL

    Marketer->>BE: POST /api/v1/newsletter/campaigns { subject, preheader, content, featured: [{type:'product',id:p1}, ...], isAdvertising: true }
    
    Note over BE: 1. Kiểm tra các mục featured còn tồn tại (assertFeaturedExist)
    BE->>DB: COUNT BlogPost / Product WHERE id IN (...)
    DB-->>BE: Hợp lệ (thiếu → 422 VALIDATION_ERROR trên trường featured)
    
    BE->>DB: INSERT INTO NewsletterCampaign (subject, content, featured JSON, isAdvertising: true, status: 'DRAFT')
    DB-->>BE: Tạo chiến dịch thành công (Mã campaignId)
    
    BE-->>Marketer: HTTP 201 Created (Bản tin nháp đã sẵn sàng)
```

Bản tin chỉ sửa được khi còn `DRAFT` / `SCHEDULED` (`PATCH /api/v1/newsletter/campaigns/{id}`); chỉ xóa được khi là `DRAFT` (`DELETE`). Ngoài trạng thái đó → `409 CAMPAIGN_LOCKED`.

### 4. Báo cáo đo lường hiệu quả (Campaign Metrics)
Mỗi chiến dịch lưu lại 4 chỉ số vàng giúp đo lường sức khỏe chiến dịch:
- `recipientCount`: Tổng số người nhận, chốt lúc worker nhận bản tin (`SCHEDULED → SENDING`) từ danh sách `CONFIRMED` lúc đó (Ví dụ: 5.000 người). Trong lúc bản tin còn `SENDING`, người nào hủy nhận tin trước khi tới lượt sẽ bị bỏ khỏi hàng đợi và **trừ khỏi** `recipientCount` (`dropUnsubscribed`, ADR-033); bản tin đã `CANCELLED` giữ nguyên con số.
- `sentCount`: Số người đã gửi thành công (Ví dụ: 4.980 người).
- `failedCount`: Số người bị lỗi hòm thư chết (Ví dụ: 20 người).
- `unsubscribeCount`: Số người bấm "Hủy đăng ký" sau khi đọc thư này.

---

## FLOW 40: LÊN LỊCH & GỬI EMAIL THỬ NGHIỆM

> [!WARNING]
> Một khi đã bấm nút phát tán email cho 10.000 người, bạn **không bao giờ có thể thu hồi lại email đã gửi đi**! Nếu trong thư bị sai giá từ 500.000đ thành 50.000đ hoặc link bị lỗi 404, thiệt hại là không thể cứu vãn. Do đó, quy trình kiểm thử trước khi gửi là bắt buộc!

### 1. Tính năng Gửi thử nghiệm an toàn (`sendTestCampaign`)
Trước khi gửi hàng loạt, Admin bấm nút **"Gửi email thử nghiệm"**:
- Hệ thống lấy chính địa chỉ email của Admin đang đăng nhập (`req.user.email`).
- Kết xuất giao diện hoàn chỉnh của bức thư và gửi thử đúng 1 bản vào hộp thư của Admin với tiền tố tiêu đề **`[Thử]`**.
- **Chốt chặn an toàn:** Link Hủy đăng ký trong email gửi thử là link trang thường không có token cá nhân (`${siteUrl}/huy-dang-ky`, `siteUrl` lấy từ env `PUBLIC_SITE_URL` của backend, không hardcode domain):
  ```
  <PUBLIC_SITE_URL>/huy-dang-ky
  ```
  Để tránh trường hợp Admin vô tình bấm vào link lại tự hủy đăng ký chính mình hoặc làm sai lệch số liệu thống kê!

### 2. Hai chế độ phát tán: Gửi ngay hoặc Hẹn giờ (`SCHEDULED`)
API: `POST /api/v1/newsletter/campaigns/{id}/schedule { scheduledAt? }`; gửi thử: `POST /api/v1/newsletter/campaigns/{id}/test` (giới hạn 5 lượt).
- **Gửi ngay:** bỏ trống `scheduledAt` $\rightarrow$ `scheduledAt = now()`. Worker chạy ngầm (mỗi 60 giây) sẽ đón lấy bức thư ở lượt kế tiếp.
- **Hẹn giờ:** Chọn ngày giờ tương lai (Ví dụ: 9h00 sáng Chủ Nhật), tối đa `SCHEDULE_MAX_DAYS = 90` ngày; giờ đã qua bị từ chối. Bản tin ở trạng thái `SCHEDULED`.

### 3. Phanh dừng khẩn cấp (`cancelCampaign`, `POST /api/v1/newsletter/campaigns/{id}/cancel`)
- Nếu bản tin đang ở trạng thái `SCHEDULED` (chưa đến giờ): Bấm Hủy sẽ đưa bản tin quay về trạng thái Nháp `DRAFT` để sửa lại nội dung.
- Nếu bản tin đang trong quá trình phát tán (`SENDING`): Bấm Hủy sẽ chuyển trạng thái sang `CANCELLED` (ghi `finishedAt`). Worker ngầm sẽ ngừng gửi ngay từ email kế tiếp (câu UPDATE nhận từng email chỉ khớp khi bản tin còn `SENDING`), giảm thiểu tối đa thiệt hại! Hai nhánh chạy trong cùng một transaction nên chỉ đúng một nhánh được áp dụng.

### 4. Sơ đồ máy trạng thái Chiến Dịch (Campaign FSM)

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Tạo chiến dịch mới
    DRAFT --> SCHEDULED: Hẹn giờ gửi hoặc Gửi ngay
    SCHEDULED --> DRAFT: Hủy lịch (đưa về nháp để sửa)
    
    SCHEDULED --> SENDING: Worker ngầm claim chiến dịch
    SENDING --> CANCELLED: Admin dừng khẩn cấp giữa chừng
    SENDING --> SENT: Đã gửi hết 100% email
    
    SENT --> [*]
    CANCELLED --> [*]
```

### 5. Mã giả (Pseudocode)

```typescript
FUNCTION sendTestEmail(campaignId, currentAdminUserId):
    assertNewsletterReady() // Production thiếu Brevo SMTP → 409 NEWSLETTER_NOT_CONFIGURED

    campaign = Database.NewsletterCampaign.findUnique(campaignId)  // không có → 404 NOT_FOUND
    admin = Database.User.findUnique(currentAdminUserId)           // không có → 401 UNAUTHORIZED

    // Kết xuất mã HTML email đầy đủ
    message = renderCampaignEmail({
        subject: campaign.subject,
        preheader: campaign.preheader,
        content: campaign.content, // Markdown
        isAdvertising: campaign.isAdvertising,
        cards: resolveCards(campaign.featured, NOW()),
        shop: shopContact(),
        unsubscribeUrl: siteUrl + "/huy-dang-ky", // Link không có token
        isTest: true // Tiêu đề thành "[Thử] " + ("[QC] " nếu quảng cáo) + subject
    })

    // Bắn thư thử nghiệm tới email admin qua SMTP bản tin (Brevo)
    TRY:
        sendNewsletterMessage({ to: admin.email, ...message })
    CATCH:
        THROW ApiError(500, "MAIL_FAILED", "Chưa gửi được email thử. Kiểm tra cấu hình gửi bản tin (Brevo SMTP).")
    END TRY

    RETURN ApiResponse.success({ to: admin.email })
END FUNCTION

FUNCTION scheduleCampaign(campaignId, scheduledTime):
    assertNewsletterReady()

    // Route đã kiểm tra scheduledAt: ISO 8601 thật, không ở quá khứ, ≤ 90 ngày
    // Khóa lạc quan: chỉ lên lịch nếu chiến dịch đang là DRAFT hoặc SCHEDULED
    updateResult = Database.NewsletterCampaign.updateMany({
        where: {
            id: campaignId,
            status: IN(["DRAFT", "SCHEDULED"])
        },
        data: {
            status: "SCHEDULED",
            scheduledAt: scheduledTime || NOW()
        }
    })

    IF updateResult.count == 0:
        // Có bản tin nhưng sai trạng thái → 409; không có → 404 NOT_FOUND
        THROW ApiError(409, "CAMPAIGN_LOCKED", "Bản tin đã bắt đầu gửi hoặc đã xong, không đổi được nữa")
    END IF

    RETURN ApiResponse.success({ message: "Đã lên lịch chiến dịch thành công" })
END FUNCTION
```

---

## FLOW 41: QUẢN LÝ DANH BẠ NGƯỜI ĐĂNG KÝ NHẬN TIN

### 1. Bối cảnh đời thực: Quản trị tài sản dữ liệu người dùng
Danh bạ khách hàng đăng ký nhận tin (Subscribers) là một trong những tài sản quý giá nhất của doanh nghiệp.
Quản trị viên vào màn hình `/admin/dang-ky-nhan-tin` (`GET /api/v1/newsletter/subscribers?status=&q=`) để:
- Lọc theo trạng thái `PENDING` / `CONFIRMED` / `UNSUBSCRIBED`.
- Tìm kiếm theo email khách hàng (tham số `q`, 2–100 ký tự).
- Xem thời điểm đồng ý (`consentAt`), xác nhận (`confirmedAt`), hủy (`unsubscribedAt`). Câu chữ đồng thuận (`consentText`, do backend tự lưu từ `NEWSLETTER_CONSENT_TEXT`) nằm trong từng bản ghi làm bằng chứng tuân thủ Nghị định 13/2023, nhưng API danh sách admin không trả trường này.
- Xuất CSV những người `CONFIRMED` (`GET /api/v1/newsletter/subscribers/export`, envelope `{ data: { filename, csv } }`, có BOM và chặn CSV injection — ADR-021).
- Xóa hẳn một người đăng ký (`DELETE /api/v1/newsletter/subscribers/{id}`).

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION listSubscribers(request):
    { page, take, skip } = parsePagination(request.query) // mặc định 20, trần 100
    searchEmail = request.query.q
    filterStatus = request.query.status // "CONFIRMED", "PENDING", "UNSUBSCRIBED"

    whereCondition = {}
    IF filterStatus IS NOT EMPTY:
        whereCondition.status = filterStatus
    END IF
    IF searchEmail IS NOT EMPTY:
        // Email luôn được lưu chữ thường, nên chỉ cần hạ chữ từ khóa
        whereCondition.email = { contains: searchEmail.toLowerCase() }
    END IF

    subscribers = Database.NewsletterSubscriber.findMany({
        where: whereCondition,
        orderBy: [{ createdAt: "DESC" }, { id: "DESC" }],
        skip: skip,
        take: take
    })
    total = Database.NewsletterSubscriber.count({ where: whereCondition })

    RETURN ApiResponse.success(subscribers, { page, pageSize: take, total })
END FUNCTION
```

---
*Kết thúc Tập 09. Bạn đã làm chủ phân hệ tiếp thị email diện rộng chuẩn mực và đo lường minh bạch. Tiếp theo, hãy cùng khám phá phân hệ tự động hóa và các cỗ máy chạy ngầm tại [**Tập 10: TIẾN TRÌNH NGẦM & TỰ ĐỘNG HÓA WORKERS**](./10-BACKGROUND-WORKERS-TU-DONG-HOA.md).*
