# SERIE MỔ XẺ TOÀN BỘ 47 LUỒNG NGHIỆP VỤ HỆ THỐNG PETSHOP E-COMMERCE
## (System Flows Deep-Dive & Architecture Masterclass)

> **Dành cho:** Lập trình viên mới bắt đầu (Fresher / Junior), Kỹ sư phần mềm muốn nắm vững kiến trúc Backend & Frontend hiện đại, và bất kỳ ai muốn hiểu tường tận cách một hệ sinh thái E-Commerce vận hành chuẩn xác từng mili-giây mà không bao giờ xảy ra lỗi bán khống hay lệch sổ sách kế toán.  
> **Dự án gốc:** Woofle & Meowcaron — Siêu thị của chó mèo (Next.js 16 App Router + React 19.2 + Express 5 + PostgreSQL 15 / Prisma 7.9.1). Triển khai: Vercel (frontend), Render (backend), Supabase (database), Cloudinary (ảnh).  
> **Tài liệu nguồn:** [`docs/architecture/PROJECT_FLOWS_CATALOG.md`](../architecture/PROJECT_FLOWS_CATALOG.md).  
> **Cập nhật:** 2026-12-15 — đối chiếu với code hiện tại.

---

## 🌟 1. Lời Mở Đầu: Tại Sao Cần Serie Này?

Trong các khóa học lập trình thông thường, bạn thường được dạy cách làm CRUD (Create, Read, Update, Delete) cơ bản: tạo bảng sản phẩm, viết API lấy danh sách, tạo form đặt hàng rồi lưu vào Database. Mọi thứ chạy rất mượt trên máy cá nhân với một người dùng duy nhất.

Thế nhưng, khi đưa vào **môi trường thực tế (Production)** với hàng ngàn khách hàng:
1. **Chuyện gì xảy ra nếu 2 khách hàng cùng bấm "Mua ngay" chiếc bánh kem cuối cùng trong cùng 1 phần triệu giây?** Cả 2 đều thấy còn hàng, tiền đều trừ, nhưng kho chỉ có 1 cái! Ai sẽ phải nhận lời xin lỗi từ cửa hàng?
2. **Khách hàng bấm đúp (Double-click) hoặc rớt mạng ấn F5 liên tục tại trang Thanh toán:** Liệu tài khoản của họ có bị trừ tiền 2 lần và tạo ra 2 đơn hàng giống hệt nhau không?
3. **Thủ kho kiểm đếm thấy thiếu 2 gói pate:** Nếu thủ kho tùy tiện sửa con số `10` thành `8` trong database, làm sao kế toán biết 2 gói đó bị chuột cắn, nhân viên làm rơi vỡ, hay bị thất thoát?
4. **Đổi tên đường dẫn (URL/Slug) sản phẩm từ `/banh-cho` thành `/banh-cho-poodle`:** Hàng ngàn khách hàng lưu link cũ hoặc tìm kiếm từ Google có bị lỗi `404 Not Found` và làm tụt thứ hạng SEO không?

Serie tài liệu này sinh ra để **giải ngố từ gốc rễ** tất cả những bài toán hóc búa trên. Chúng tôi không chỉ trình bày lý thuyết suông mà còn mổ xẻ từng luồng nghiệp vụ (Flow) bằng **ví dụ đời thực bình dân nhất**, kèm theo **mã giả (Pseudocode) chi tiết từng bước** để bạn có thể tự tay cài đặt hoặc áp dụng cho bất kỳ hệ thống lớn nào.

---

## 🗺️ 2. Bản Đồ Tổng Quan 10 Module & 47 Luồng Nghiệp Vụ

Toàn bộ hệ thống (ngoại trừ phân hệ Xác thực Authentication — xem [AUTHENTICATION.md](../security/AUTHENTICATION.md) và [AUTH_FLOW_PSEUDOCODE.md](../security/AUTH_FLOW_PSEUDOCODE.md)) được phân tách thành 10 module độc lập nhưng liên kết chặt chẽ với nhau.

> [!NOTE]
> Các trang admin trong trình duyệt **không gọi thẳng Express**: chúng gọi route BFF của Next.js `/api/admin/<path>` (`frontend-petshop/app/api/admin/[...path]/route.ts`), route này chuyển tiếp tới `/api/v1/<path>` với access token lấy từ cookie httpOnly (ADR-010, ADR-029). Không còn token nào trong `localStorage`.

```mermaid
flowchart TD
    subgraph Storefront ["Khách Hàng (Storefront)"]
        M1["Module 1: Mua Sắm & Đơn Hàng<br/>(Flows 1 - 6)"]
        M2["Module 2: Tư Vấn & Báo Giá Leads<br/>(Flows 7 - 9)"]
        M3["Module 3: Đánh Giá & Nhận Xét<br/>(Flows 10 - 14)"]
        M4["Module 4: Đăng Ký Bản Tin Email<br/>(Flows 15 - 17)"]
    end

    subgraph Admin ["Quản Trị Viên (Admin Portal)"]
        M5["Module 5: Quản Trị Đơn & Kho Hàng<br/>(Flows 18 - 24)"]
        M6["Module 6: Quản Trị Catalog & Sản Phẩm<br/>(Flows 25 - 32)"]
        M7["Module 7: Quản Trị CRM & Khách Hàng<br/>(Flows 33 - 35)"]
        M8["Module 8: Quản Trị Nội Dung CMS<br/>(Flows 36 - 38)"]
        M9["Module 9: Quản Trị Chiến Dịch Email<br/>(Flows 39 - 41)"]
    end

    subgraph Engine ["Hệ Thống & Tự Động Hóa (Workers)"]
        M10["Module 10: Tiến Trình Ngầm & Workers<br/>(Flows 42 - 47)"]
    end

    Storefront -->|Tạo đơn / Trừ kho / Đăng ký| Admin
    Admin -->|Xác nhận / Đổi trạng thái / Lên lịch| Engine
    Engine -->|Thu hồi tồn kho / Gửi email / Xóa rác| Storefront
```

---

## 📚 3. Danh Mục Các Tập Trong Serie

Dưới đây là liên kết tới các tài liệu chuyên sâu được phân chia theo từng module tương ứng:

| Tập | Tên Tài Liệu & Chủ Đề | Số Flow | Trọng Tâm Đào Sâu |
| :---: | :--- | :---: | :--- |
| **00** | [**00-KIEN-THUC-NEN-TANG.md**](./00-KIEN-THUC-NEN-TANG.md) | Nền tảng | Giải ngố 8 trụ cột: Concurrency, Deadlock, Pessimistic Lock, Double-entry Ledger, Idempotency, State Machine, SEO 308, ISR Cache. |
| **01** | [**01-STOREFRONT-MUA-SAM-DON-HANG.md**](./01-STOREFRONT-MUA-SAM-DON-HANG.md) | Flows 1 - 6 | Tìm kiếm tiếng Việt không dấu, Cây danh mục, Giỏ hàng Session, Checkout chống bán khống (COD vs Chuyển khoản), Chống BOLA, Khách tự hủy đơn. |
| **02** | [**02-TU-VAN-BAO-GIA-LEADS.md**](./02-TU-VAN-BAO-GIA-LEADS.md) | Flows 7 - 9 | Bán hàng tư vấn (Inquiries), Middleware `optionalAuthenticate`, Snapshot JSON không giữ kho, Thu thập Leads CRM, Form liên hệ. |
| **03** | [**03-DANH-GIA-NHAN-XET-SAN-PHAM.md**](./03-DANH-GIA-NHAN-XET-SAN-PHAM.md) | Flows 10 - 14 | Điều kiện "Verified Buyer" (Chỉ người mua thật mới được đánh giá), Stream Upload Cloudinary, Khóa Unique tránh Spam, Chỉnh sửa & Cập nhật số sao. |
| **04** | [**04-BAN-TIN-EMAIL-DOUBLE-OPTIN.md**](./04-BAN-TIN-EMAIL-DOUBLE-OPTIN.md) | Flows 15 - 17 | Quy trình xác thực 2 bước (Double Opt-in), Tuân thủ Nghị định 13/2023 về dữ liệu cá nhân, Mã hóa Token SHA-256 một lần, Unsubscribe chuẩn RFC 8058. |
| **05** | [**05-ADMIN-DON-HANG-VA-KHO.md**](./05-ADMIN-DON-HANG-VA-KHO.md) | Flows 18 - 24 | Vận hành kho thực tế: Duyệt chuyển khoản `sellReserved`, Hủy đơn hoàn kho, Fulfilment tiến độ giao hàng, Điều chỉnh kho Delta, Kiểm kê (Stocktake), Sổ cái kiểm toán. |
| **06** | [**06-ADMIN-CATALOG-VA-SAN-PHAM.md**](./06-ADMIN-CATALOG-VA-SAN-PHAM.md) | Flows 25 - 32 | Cây danh mục phân cấp in-memory (khóa root, tối đa 3 tầng, slug redirect 308), Thuộc tính động theo danh mục, Vòng đời sản phẩm & biến thể (lưu cả form một transaction), Tính toán `minPrice`, Quy tắc không xóa biến thể cuối cùng / đang giữ hàng, Upsell "Thường mua kèm". |
| **07** | [**07-ADMIN-CRM-VA-TU-VAN.md**](./07-ADMIN-CRM-VA-TU-VAN.md) | Flows 33 - 35 | Telesale chốt báo giá với số tiền thực tế `finalAmount` (mở lại thì xóa số tiền), Hộp thư liên hệ (tab chưa đọc / đã đọc), Kiểm duyệt đánh giá bằng UPDATE lạc quan & Phản hồi công khai của Admin (Admin Reply). |
| **08** | [**08-ADMIN-CMS-NOI-DUNG-SETTINGS.md**](./08-ADMIN-CMS-NOI-DUNG-SETTINGS.md) | Flows 36 - 38 | Soạn thảo Tiptap nhưng lưu Markdown, Lọc XSS lúc hiển thị (`marked` + `sanitize-html`), Hẹn giờ đăng bài bằng `publishedAt`, Quản trị Gallery ảnh, Cấu hình giao diện động SiteSettings bằng Batch Transaction. |
| **09** | [**09-ADMIN-CHIEN-DICH-EMAIL.md**](./09-ADMIN-CHIEN-DICH-EMAIL.md) | Flows 39 - 41 | Chiến dịch Marketing hàng loạt: Soạn Markdown, Dán nhãn `[QC]`, Gửi thư thử nghiệm `[Thử]`, Lên lịch gửi hoặc Hủy khẩn cấp, Quản trị danh bạ Subscribers. Brevo SMTP chưa cấu hình trên production (hẹn giờ / gửi thử trả 409). |
| **10** | [**10-BACKGROUND-WORKERS-TU-DONG-HOA.md**](./10-BACKGROUND-WORKERS-TU-DONG-HOA.md) | Flows 42 - 47 + Phụ lục | 5 worker trong tiến trình backend: Sweeper giải phóng đơn quá hạn (15 phút/lần), Worker phát tán email theo lô `NEWSLETTER_BATCH_SIZE` (mặc định 20, 1 phút/lần, trần 300/ngày), Giải cứu email kẹt quá 10 phút, Purge subscriber chưa xác nhận quá 7 ngày (mỗi giờ), Dọn ảnh đánh giá mồ côi Cloudinary (24 giờ, chỉ production), Dọn refresh token hết hạn quá 30 ngày (Phụ lục). Cộng On-Demand Revalidation (`revalidateTag`) qua `/api/revalidate`. |

---

## 🛠️ 4. Quy Ước Trình Bày Trong Từng Flow

Để người học ở mọi trình độ đều tiếp thu dễ dàng, mỗi Flow trong toàn bộ serie sẽ luôn tuân thủ cấu trúc 5 bước chuẩn mực:

1. **Bối cảnh đời thực (Real-world Analogy):** Ví von bài toán phần mềm với một tình huống quen thuộc ngoài đời sống (như mua vé xem phim, xếp hàng thanh toán siêu thị, viết nhật ký chi tiêu).
2. **Tại sao luồng này quan trọng?:** Phân tích rủi ro nếu hệ thống làm ẩu hoặc thiếu luồng này.
3. **Sơ đồ trình tự (Sequence Diagram):** Minh họa luồng dữ liệu chạy từ Client $\rightarrow$ Next.js (BFF) $\rightarrow$ Express API $\rightarrow$ Database / External Services.
4. **Phân tích kỹ thuật chi tiết:**
   - Điểm vào (Routes / Endpoints).
   - Bộ điều khiển & Dịch vụ phụ trách (Controllers / Services).
   - Các bảng cơ sở dữ liệu liên quan và câu lệnh truy vấn.
   - Các trường hợp biên (Edge Cases) và cách xử lý lỗi (HTTP Status Codes).
5. **Mã giả (Pseudocode) chuẩn hóa:** Từng bước tính toán, khóa dòng, cập nhật dữ liệu với chú thích chi tiết, dễ dàng chuyển đổi sang bất kỳ ngôn ngữ nào (TypeScript, Go, Python, C#, Java).

---

## 🚀 5. Lộ Trình Đọc Khuyến Nghị

* **Nếu bạn là người mới bắt đầu (Beginner):**
  1. Hãy đọc thật kỹ tập [**00-KIEN-THUC-NEN-TANG.md**](./00-KIEN-THUC-NEN-TANG.md) trước tiên. Đây là "chìa khóa vàng" giúp bạn không bị bỡ ngỡ trước các thuật ngữ như *Transaction, Pessimistic Lock, Deadlock, Idempotency*.
  2. Tiếp tục với [**01-STOREFRONT-MUA-SAM-DON-HANG.md**](./01-STOREFRONT-MUA-SAM-DON-HANG.md) để hiểu trái tim của một hệ thống bán hàng: từ lúc khách xem hàng đến khi bấm đặt đơn và thanh toán.
  3. Đọc tiếp các phân hệ Admin và Workers để thấy bức tranh toàn cảnh phía sau hậu trường.
* **Nếu bạn là Fullstack / Backend Developer:**
  - Bạn có thể đọc trực tiếp vào các tập [**01-STOREFRONT**](./01-STOREFRONT-MUA-SAM-DON-HANG.md), [**05-ADMIN-DON-HANG-VA-KHO**](./05-ADMIN-DON-HANG-VA-KHO.md) và [**10-BACKGROUND-WORKERS**](./10-BACKGROUND-WORKERS-TU-DONG-HOA.md) để soi chiếu các kỹ thuật xử lý Concurrency, Double-entry Ledger và Idempotency chuẩn mực.
  - Tài liệu liên quan: [Kiến trúc hệ thống](../architecture/SYSTEM_ARCHITECTURE.md), [Cấu trúc dự án](../architecture/PROJECT_STRUCTURE.md), [Kiểm soát tồn kho & đồng thời](../orders-inventory/CONCURRENCY_AND_STOCK_CONTROL.md), [Sổ kho](../orders-inventory/INVENTORY_LEDGER.md), [Idempotency đơn hàng](../orders-inventory/ORDER_IDEMPOTENCY.md), [Quyết định kiến trúc (ADR)](../DECISIONS.md).

---
*Serie được biên soạn công phu và lưu trữ trực tiếp trong thư mục tài liệu kiến trúc của dự án.*
