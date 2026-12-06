# TẬP 09: QUẢN TRỊ CHIẾN DỊCH TIẾP THỊ EMAIL (ADMIN CAMPAIGNS)
## (Deep-Dive Flows 39 - 41: Vũ Khí Tăng Trưởng Doanh Thu Bằng Email Marketing Chuẩn Mực)

> **Phân hệ:** Admin Newsletter Campaigns & Subscriber Audience  
> **Các luồng đảm nhiệm:** Flow 39 $\rightarrow$ Flow 41  
> **Thành phần phụ trách chính:**  
> - `backend/services/newsletterCampaign.service.ts`  
> - `backend/services/newsletterEmail.service.ts`  
> - `backend/services/newsletter.service.ts` (List Subscribers)  
> - `backend/services/email.service.ts` (Brevo SMTP Engine)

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
1. **Soạn thảo bằng Markdown siêu nhẹ:** Nội dung thư được viết bằng Markdown dễ nhìn, tự động kết xuất (Render) sang mã HTML dạng bảng (Email Table HTML) tương thích 100% với các ứng dụng đọc thư khó tính như Gmail, Apple Mail, Microsoft Outlook.
2. **Tự động gắn thẻ Sản phẩm / Bài viết nổi bật (`featured`):**
   - Admin chỉ cần chọn tối đa 6 sản phẩm hoặc bài viết có sẵn trong shop.
   - Hệ thống tự động bốc ảnh thumbnail, tên sản phẩm, giá bán rẻ nhất (`minPrice`) hoặc giá khuyến mãi (`compareAtPrice`) để chèn thành các thẻ Card mua sắm bắt mắt bên dưới email!
3. **Tuân thủ quy định dán nhãn quảng cáo pháp luật (`isAdvertising`):**
   - Theo Nghị định 91/2020/NĐ-CP về chống tin nhắn rác, email quảng cáo bắt buộc phải dán nhãn nhận diện.
   - Nếu cờ `isAdvertising = true`, hệ thống tự động gắn thêm tiền tố **`[QC]`** vào tiêu đề thư (Subject), ví dụ: `[QC] Đại tiệc đệm sưởi ấm cho thú cưng tuần này`.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Marketer as Nhân Viên Marketing
    participant BE as Campaign Service
    participant Render as Email Renderer
    participant DB as PostgreSQL

    Marketer->>BE: POST /api/v1/newsletter-campaigns { subject, content, featured: [p1, p2], isAdvertising: true }
    
    Note over BE: 1. Kiểm tra các sản phẩm p1, p2 có tồn tại trong shop không?
    BE->>DB: SELECT COUNT(*) FROM Product WHERE id IN ('p1', 'p2')
    DB-->>BE: Hợp lệ
    
    BE->>DB: INSERT INTO NewsletterCampaign (subject, content, featured JSON, isAdvertising: true, status: 'DRAFT')
    DB-->>BE: Tạo chiến dịch thành công (Mã campaignId)
    
    BE-->>Marketer: HTTP 201 Created (Bản tin nháp đã sẵn sàng)
```

### 4. Báo cáo đo lường hiệu quả (Campaign Metrics)
Mỗi chiến dịch lưu lại 4 chỉ số vàng giúp đo lường sức khỏe chiến dịch:
- `recipientCount`: Tổng số người nhận dự kiến (Ví dụ: 5.000 người).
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
- **Chốt chặn an toàn:** Link Hủy đăng ký trong email gửi thử là link trang tĩnh không có token cá nhân:
  ```
  https://petshop.vn/huy-dang-ky
  ```
  Để tránh trường hợp Admin vô tình bấm vào link lại tự hủy đăng ký chính mình hoặc làm sai lệch số liệu thống kê!

### 2. Hai chế độ phát tán: Gửi ngay hoặc Hẹn giờ (`SCHEDULED`)
- **Gửi ngay:** `scheduledAt = now()`. Worker chạy ngầm sau 1 phút sẽ lập tức đón lấy bức thư để gửi.
- **Hẹn giờ:** Chọn ngày giờ tương lai (Ví dụ: 9h00 sáng Chủ Nhật). Bản tin ở trạng thái `SCHEDULED`.

### 3. Phanh dừng khẩn cấp (`cancelCampaign`)
- Nếu bản tin đang ở trạng thái `SCHEDULED` (chưa đến giờ): Bấm Hủy sẽ đưa bản tin quay về trạng thái Nháp `DRAFT` để sửa lại nội dung.
- Nếu bản tin đang trong quá trình phát tán (`SENDING`): Bấm Hủy sẽ chuyển trạng thái sang `CANCELLED`. Worker ngầm sẽ lập tức ngừng gửi cho các lượt tiếp theo, giảm thiểu tối đa thiệt hại!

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
    assertNewsletterReady() // Kiểm tra cấu hình Brevo SMTP

    campaign = Database.NewsletterCampaign.findUniqueOrThrow(campaignId)
    admin = Database.User.findUniqueOrThrow(currentAdminUserId)

    // Kết xuất mã HTML email đầy đủ
    emailHtml = EmailRenderer.render({
        subject: campaign.subject,
        contentMarkdown: campaign.content,
        isAdvertising: campaign.isAdvertising,
        featuredCards: resolveCards(campaign.featured),
        unsubscribeUrl: "https://petshop.vn/huy-dang-ky", // Link không có token
        isTest: true // Gắn nhãn [Thử] vào tiêu đề
    })

    // Bắn thư thử nghiệm tới email admin
    EmailService.sendDirect({
        to: admin.email,
        subject: "[Thử] " + campaign.subject,
        html: emailHtml
    })

    RETURN ApiResponse.success({ message: "Đã gửi email thử tới " + admin.email })
END FUNCTION

FUNCTION scheduleCampaign(campaignId, scheduledTime):
    assertNewsletterReady()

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
        THROW ApiError(409, "CAMPAIGN_LOCKED", "Bản tin đã bắt đầu gửi hoặc đã xong, không thể lên lịch lại")
    END IF

    RETURN ApiResponse.success({ message: "Đã lên lịch chiến dịch thành công" })
END FUNCTION
```

---

## FLOW 41: QUẢN LÝ DANH BẠ NGƯỜI ĐĂNG KÝ NHẬN TIN

### 1. Bối cảnh đời thực: Quản trị tài sản dữ liệu người dùng
Danh bạ khách hàng đăng ký nhận tin (Subscribers) là một trong những tài sản quý giá nhất của doanh nghiệp.
Quản trị viên vào màn hình `/admin/dang-ky-nhan-tin` để:
- Xem tổng số người đang hoạt động (`CONFIRMED`).
- Tìm kiếm theo email khách hàng.
- Lọc những người đã tự hủy đăng ký (`UNSUBSCRIBED`).
- Xem bằng chứng pháp lý: Ngày khách tích chọn đồng ý (`consentAt`) và nội dung câu chữ đồng thuận (`consentText`) để xuất trình khi cơ quan chức năng kiểm tra việc tuân thủ Nghị định 13/2023.

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION listSubscribers(request):
    { page, take, skip } = parsePagination(request.query)
    searchEmail = request.query.email
    filterStatus = request.query.status // "CONFIRMED", "PENDING", "UNSUBSCRIBED"

    whereCondition = {}
    IF filterStatus IS NOT EMPTY:
        whereCondition.status = filterStatus
    END IF
    IF searchEmail IS NOT EMPTY:
        whereCondition.email = { contains: searchEmail.trim(), mode: "insensitive" }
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
