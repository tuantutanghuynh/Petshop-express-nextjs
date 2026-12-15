# TẬP 02: BÁN HÀNG TƯ VẤN & KHÁCH HÀNG TIỀM NĂNG (INQUIRIES & LEADS)
## (Deep-Dive Flows 7 - 9: Nghệ Thuật Thu Hút & Chăm Sóc Khách Hàng)

> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
> **Phân hệ:** Sales Inquiries, Quotes & Leads Collection  
> **Các luồng đảm nhiệm:** Flow 7 $\rightarrow$ Flow 9  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/quoteRequest.controller.ts`  
> - `backend/controllers/contact.controller.ts`  
> - `backend/middlewares/optionalAuthenticate.ts`, `backend/utils/publicForm.ts` (`textField`, `emailField`)
> - Frontend: `frontend-petshop/components/quote/QuoteView.tsx`, `frontend-petshop/components/contact/ContactForm.tsx`, BFF `frontend-petshop/app/api/quote-requests/route.ts`, `frontend-petshop/app/api/contact/route.ts`

> [!NOTE]
> Trình duyệt không gọi Express trực tiếp: form gửi `bffFetch('/api/quote-requests')` / `/api/contact` → route handler Next.js → `relayPublic()` (`lib/bff/session.ts`) chuyển tiếp sang `/api/v1/...` kèm `X-Brand-Slug`, IP thật của khách (để rate limit theo từng khách, không theo IP server Next.js) và access token từ cookie httpOnly **nếu có** (để gắn `userId` khi khách đã đăng nhập).

---

## 📑 MỤC LỤC TẬP 02
1. [Flow 7: Khách gửi Yêu cầu tư vấn / Báo giá (Quote Request)](#flow-7-khách-gửi-yêu-cầu-tư-vấn--báo-giá-quote-request)
2. [Flow 8: Khách xem lại Yêu cầu tư vấn của mình (backend có, giao diện chưa làm)](#flow-8-khách-xem-lại-yêu-cầu-tư-vấn-của-mình)
3. [Flow 9: Gửi tin nhắn liên hệ (Contact Message & Anti-Spam Honeypot)](#flow-9-gửi-tin-nhắn-liên-hệ-contact-message--anti-spam)

---

## FLOW 7: KHÁCH GỬI YÊU CẦU TƯ VẤN / BÁO GIÁ (QUOTE REQUEST)

### 1. Bối cảnh đời thực
Không phải ai mua sắm thú cưng cũng biết rõ họ cần mua gì.
Một vị khách vừa nhận nuôi một chú chó Poodle 2 tháng tuổi. Khách chưa biết chó con nên ăn loại hạt nào, dùng sữa tắm gì để không kích ứng da, chuồng trại kích thước ra sao.
Thay vì bắt khách phải tự bỏ từng món vào giỏ rồi thanh toán ngay, website cung cấp tính năng **"Nhờ tư vấn & Nhận báo giá"**:
- Khách chọn vài món mình tò mò, để lại số điện thoại và địa chỉ nhà.
- Nhân viên bán hàng giàu kinh nghiệm sẽ gọi điện trực tiếp, lắng nghe tình trạng của chú cún, tư vấn combo phù hợp nhất, thậm chí áp mã giảm giá đặc biệt trước khi chốt đơn.

### 2. Sự khác biệt cốt lõi: Đơn Hàng (Order) vs Yêu Cầu Báo Giá (Quote Request)

| Tiêu chí | Đơn Hàng Tự Động (Flow 4) | Yêu Cầu Tư Vấn / Báo Giá (Flow 7) |
| :--- | :--- | :--- |
| **Đối tượng** | Khách đã biết rõ món cần mua. | Khách cần người hỗ trợ, mua sỉ, hoặc sản phẩm đặc thù. |
| **Thanh toán** | Bắt buộc chọn COD hoặc Chuyển khoản ngay. | **Không có thanh toán**. Hoàn toàn miễn phí khi gửi yêu cầu. |
| **Tồn kho** | Trừ kho vật lý hoặc Giữ chỗ (`reservedQuantity`). | **Tuyệt đối KHÔNG trừ kho, KHÔNG giữ chỗ**. |
| **Bảo mật đăng nhập**| Bắt buộc phải đăng nhập tài khoản. | **Linh hoạt (Optional Auth)**: Khách vãng lai gửi được ngay. |
| **Giao dịch Database**| Bắt buộc dùng Transaction & Khóa dòng. | Ghi một bản ghi đơn giản, không cần Transaction phức tạp. |

### 3. Bí mật kỹ thuật: Kỹ thuật Bẫy Bot Honeypot & Snapshot JSON

#### a. Bẫy Bot Honeypot (`website_url`):
Các phần mềm spam tự động (Bot) thường dò quét mọi form trên internet và tự động điền bừa vào tất cả các ô `<input>` có trong mã HTML rồi bấm gửi.
- Lập trình viên Petshop tạo ra một trường ẩn `website_url` dùng chung cho các form (`frontend-petshop/components/ui/Honeypot.tsx`): khối `aria-hidden` đẩy ra ngoài màn hình (`absolute -left-[9999px]`), input có `tabIndex={-1}`, `autoComplete="off"`.
- Khách hàng thật mắt thịt nhìn màn hình sẽ **không thấy** ô này, nên họ để trống.
- Con Bot vô tri quét mã HTML sẽ **tự động điền link web rác** của nó vào đây.
- Khi Server nhận request:
  - Nếu thấy `website_url` có chữ $\rightarrow$ Khẳng định 100% là Bot!
  - Server trả về ngay mã thành công giả (`201` cho báo giá, `200` cho liên hệ) để **đánh lừa con Bot**, nhưng ở tầng Backend thì âm thầm vứt gói tin đi mà không ghi vào Database!
  - Các rule `textField` / `emailField` (`backend/utils/publicForm.ts`) cũng **bỏ qua** khi honeypot có chữ, để lỗi validate không "mách" bot trường nào lộ nó.
  *(Nếu trả về lỗi 400, con bot sẽ thông minh hơn và lần sau né trường này ra).*

#### b. Snapshot thông tin mặt hàng dạng JSON (`items`):
Trong bảng `QuoteRequest`, danh sách các món khách hỏi không lưu thành các bảng phụ phức tạp mà được chụp ảnh nhanh (Snapshot) thành một mảng JSON lưu tại cột `items`.
Bởi vì sau này khi nhân viên gọi điện tư vấn, giá bán có thể được thỏa thuận lại, hoặc một mặt hàng sau đó có bị xóa khỏi catalog thì bản ghi tư vấn của khách trong quá khứ vẫn còn nguyên thông tin để đối chiếu.

### 4. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Guest as Khách Hàng (Vãng lai hoặc Thành viên)
    participant Auth as Middlewares (rate limit → resolveBrand → validate → optionalAuthenticate)
    participant API as QuoteRequest Controller
    participant DB as PostgreSQL

    Guest->>Auth: POST /api/quote-requests (BFF) → POST /api/v1/quote-requests (Dữ liệu form + items)
    Note over Auth: submitLimiter: 10 lượt / 15 phút / IP khách → quá thì 429 RATE_LIMIT_EXCEEDED
    Note over Auth: textField/emailField: kiểu & độ dài (sai → 422 VALIDATION_ERROR)
    Note over Auth: optionalAuthenticate: có Bearer token hợp lệ thì gắn req.user, không có / sai thì bỏ qua không chặn
    Auth->>API: Chuyển tiếp Request
    
    Note over API: 1. Kiểm tra Bẫy Bot Honeypot (website_url)
    alt website_url có dữ liệu (Là Bot)
        API-->>Guest: Trả về HTTP 201 giả (Bỏ qua xử lý)
    end

    Note over API: 2. Kiểm tra bắt buộc (customerName, phone, address, items 1-50)
    API->>DB: 3. Lấy giá, ảnh, SKU hiện tại của các variantId (chỉ sản phẩm active thuộc cây danh mục của shop)
    DB-->>API: Trả về danh sách biến thể
    Note over API: 4. Đóng gói Snapshot JSON: [{ variantId, sku, productName, productSlug, variantLabel, unitPrice, quantity, lineTotal, imageUrl }]
    
    API->>DB: 5. INSERT INTO "QuoteRequest" (status mặc định 'NEW', brandSlug, customerName, phone, email?, address, note?, items JSON, userId?)
    DB-->>API: Ghi thành công
    API-->>Guest: HTTP 201 Created ({ id, createdAt })
```

### 5. Mã giả (Pseudocode)

```typescript
FUNCTION submitQuoteRequest(request):
    brandSlug = request.brand.slug
    honeypot = request.body.website_url
    
    // 1. Kiểm tra Bẫy Bot
    IF honeypot IS NOT EMPTY:
        RETURN ApiResponse.success({ message: "Đã nhận yêu cầu tư vấn" }, 201)
    END IF

    // 2. Làm sạch văn bản (Chống crash do truyền kiểu dữ liệu bậy)
    customerName = trimText(request.body.customerName)
    phone = trimText(request.body.phone)
    address = trimText(request.body.address)
    email = trimText(request.body.email)
    note = trimText(request.body.note)
    rawItems = request.body.items

    // (route đã chặn kiểu / độ dài: customerName ≤ 100, phone ≤ 30, address ≤ 300, email ≤ 254 + isEmail, note ≤ 1000)
    IF customerName IS EMPTY OR phone IS EMPTY OR address IS EMPTY:
        THROW ApiError(400, "MISSING_FIELDS", "Vui lòng điền họ tên, số điện thoại và địa chỉ.")
    END IF

    IF NOT isArray(rawItems) OR rawItems.length == 0:
        THROW ApiError(400, "EMPTY_ITEMS", "Danh sách sản phẩm trống")
    END IF

    IF rawItems.length > 50:
        THROW ApiError(400, "TOO_MANY_ITEMS", "Tối đa 50 sản phẩm cho một yêu cầu")
    END IF

    // 3. Lấy danh sách ID biến thể duy nhất (dòng không có variantId chuỗi bị bỏ; quantity ép về 1..99)
    requested = rawItems.map(requestedItem).filter(notNull)
    variantIds = unique(requested.map(i => i.variantId))
    variantsFromDb = Database.ProductVariant.findMany({
        where: {
            id: IN(variantIds),
            // Chỉ hàng đang bán của shop này (bản ghi được trả lại cho khách qua /mine)
            product: { status: "active", categoryId: IN(request.brand.categoryIds) }
        },
        include: { product: { include: { images: { orderBy: { position: "asc" }, take: 1 } } } }
    })
    variantMap = mapById(variantsFromDb)

    // 4. Tạo Snapshot JSON
    snapshotItems = []
    FOR EACH item IN requested:
        variant = variantMap.get(item.variantId)
        IF variant IS NOT NULL:
            snapshotItems.push({
                variantId: variant.id,
                sku: variant.sku,
                productName: variant.product.name,
                productSlug: variant.product.slug,
                variantLabel: variant.variantAttributes.label || variant.sku,
                unitPrice: variant.price,
                quantity: item.quantity,
                lineTotal: variant.price * item.quantity,
                imageUrl: variant.imageUrl || variant.product.images[0]?.url || null
            })
        END IF
    END FOR
    IF snapshotItems.length == 0:
        THROW ApiError(400, "ITEMS_UNAVAILABLE", "Các sản phẩm trong yêu cầu không còn tồn tại.")
    END IF

    // 5. Lưu vào Database
    // Nếu khách đã đăng nhập thì gán userId, nếu khách vãng lai thì userId = null
    currentUserId = request.user ? request.user.id : NULL

    newQuote = Database.QuoteRequest.create({
        data: {
            brandSlug: brandSlug,
            userId: currentUserId,   // status dùng default 'NEW' của schema
            customerName: customerName,
            phone: phone,
            address: address,
            email: email || null,
            note: note || null,
            items: snapshotItems // Cột kiểu JSONB trong PostgreSQL
        }
    })

    RETURN sendSuccess({ id: newQuote.id, createdAt: newQuote.createdAt }, 201)
END FUNCTION
```

---

## FLOW 8: KHÁCH XEM LẠI YÊU CẦU TƯ VẤN CỦA MÌNH

### 1. Bối cảnh đời thực
Bạn là thành viên của shop, tuần trước bạn có gửi yêu cầu nhờ tư vấn mua đồ cho chú chó mới đón về. Hôm nay bạn muốn mở lại xem:
- Hôm đó mình đã hỏi những món đồ nào?
- Cửa hàng đã liên hệ chưa hay vẫn đang ở trạng thái "Chờ xử lý"?
- ~~Nếu nhân viên đã gọi và báo giá chốt, con số chốt là bao nhiêu?~~ — API hiện **không** trả `finalAmount` cho khách (chỉ admin thấy).

> [!NOTE]
> **Backend có, giao diện chưa làm:** endpoint `GET /api/v1/quote-requests/mine` đã có, nhưng frontend chưa có route BFF hay trang nào gọi nó (trang "Nhờ tư vấn" dùng danh sách tạm phía client trong `sessionStorage`, `frontend-petshop/lib/quoteList.ts`, ADR-015).

### 2. Thách thức kỹ thuật
- **Bắt buộc phải đăng nhập:** Khác với lúc gửi yêu cầu (cho phép khách vãng lai), khi xem lại lịch sử bắt buộc phải có tài khoản (`router.use('/mine', authenticate)` chạy **trước** `resolveBrand`, nên request không token bị 401 mà không chạm database).
- **Bảo mật truy vấn:** Chỉ trả về các bản ghi có `userId == req.user.id` và `brandSlug == req.brand.slug`.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION listMyQuoteRequests(request):
    userId = request.user.id
    brandSlug = request.brand.slug

    // Không phân trang: lấy tối đa 50 yêu cầu mới nhất
    quotes = Database.QuoteRequest.findMany({
        where: {
            userId: userId,
            brandSlug: brandSlug
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 50
    })

    // Bỏ finalAmount (số tiền chốt nội bộ) khỏi từng dòng trước khi trả về
    RETURN sendSuccess(quotes.map(({ finalAmount, ...rest }) => rest))
END FUNCTION
```

---

## FLOW 9: GỬI TIN NHẮN LIÊN HỆ (CONTACT MESSAGE & ANTI-SPAM)

### 1. Bối cảnh đời thực
Khách vào trang `/lien-he` để gửi góp ý về dịch vụ giao hàng, hỏi chính sách hợp tác phân phối sỉ, hoặc nhờ tìm kiếm một sản phẩm không có sẵn trên web.
Trang liên hệ là một trong những trang công khai dễ bị spam nhất trên toàn bộ website, nơi các phần mềm tự động bắn hàng triệu tin nhắn quảng cáo cờ bạc, link lừa đảo mỗi ngày.

### 2. Kiến trúc bảo vệ 3 lớp (Defense-in-Depth)
Để bảo vệ hộp thư của cửa hàng luôn sạch sẽ, hệ thống áp dụng 3 lớp lá chắn:
1. **Lớp 1: Giới hạn tần suất gọi API (Rate Limiting):** `contactLimiter` (`backend/routes/contact.route.ts`) giới hạn tối đa 5 tin nhắn / 15 phút theo **IP của khách** (`ipBucket`; khi đi qua BFF thì IP thật được Next.js gửi kèm, không dùng IP server Next.js).
2. **Lớp 2: Bẫy Bot Honeypot (`website_url`):** Tóm gọn các con bot quét form tự động.
3. **Lớp 3: Làm sạch và kiểm tra dữ liệu đầu vào:** `textField` / `emailField` kiểm tra kiểu chuỗi, email hợp lệ và độ dài (họ tên ≤ 100, điện thoại ≤ 30, chủ đề ≤ 200, nội dung ≤ 5.000 ký tự); sai → `422 VALIDATION_ERROR`.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Visitor as Khách Truy Cập Web
    participant RL as Rate Limiter Middleware
    participant API as Contact Controller
    participant DB as PostgreSQL

    Visitor->>RL: POST /api/contact (BFF) → POST /api/v1/contact (name, email, phone, subject, message, website_url)
    Note over RL: Kiểm tra: Đã gọi quá 5 lần/15 phút chưa?
    alt Vượt quá tần suất
        RL-->>Visitor: HTTP 429 RATE_LIMIT_EXCEEDED
    end

    RL->>API: Chuyển tiếp Request
    Note over API: Kiểm tra Bẫy Bot (website_url)
    alt Có chứa website_url
        API-->>Visitor: HTTP 200 OK giả ("Tin nhắn đã được gửi.")
    end

    Note over API: (validate kiểu / độ dài / email đã chạy ở route)<br/>Kiểm tra bắt buộc: name, email, message
    API->>DB: INSERT INTO ContactMessage (name, email, phone, subject, message) — isRead mặc định false
    DB-->>API: Lưu thành công
    API-->>Visitor: HTTP 201 Created ("Tin nhắn đã được gửi.")
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION submitContactForm(request):
    // 1. Kiểm tra Bẫy Bot Honeypot
    IF request.body.website_url IS NOT EMPTY:
        // Đánh lừa bot là đã gửi thành công
        RETURN ApiResponse.success({ message: "Tin nhắn đã được gửi." }, 200)
    END IF

    // 2. Các trường đã được route trim + kiểm tra kiểu, độ dài, email (sai → 422 VALIDATION_ERROR)
    { name, email, phone, subject, message } = request.body

    // 3. Kiểm tra bắt buộc
    IF name IS EMPTY OR email IS EMPTY OR message IS EMPTY:
        THROW ApiError(400, "MISSING_FIELDS", "Vui lòng điền họ tên, email và nội dung.")
    END IF

    // 4. Lưu vào Database chờ Admin đọc (isRead mặc định false)
    Database.ContactMessage.create({
        data: { name, email, phone, subject, message }
    })

    RETURN sendSuccess({ message: "Tin nhắn đã được gửi." }, 201)
END FUNCTION
```

---
*Kết thúc Tập 02. Bạn đã nắm rõ quy trình xử lý Leads tư vấn và lá chắn phòng chống thư rác hiệu quả. Tiếp theo, hãy cùng khám phá hệ thống đánh giá uy tín sản phẩm tại [**Tập 03: ĐÁNH GIÁ & NHẬN XÉT SẢN PHẨM**](./03-DANH-GIA-NHAN-XET-SAN-PHAM.md).*
