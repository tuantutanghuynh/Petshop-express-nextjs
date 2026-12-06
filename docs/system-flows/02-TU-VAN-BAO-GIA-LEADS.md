# TẬP 02: BÁN HÀNG TƯ VẤN & KHÁCH HÀNG TIỀM NĂNG (INQUIRIES & LEADS)
## (Deep-Dive Flows 7 - 9: Nghệ Thuật Thu Hút & Chăm Sóc Khách Hàng)

> **Phân hệ:** Sales Inquiries, Quotes & Leads Collection  
> **Các luồng đảm nhiệm:** Flow 7 $\rightarrow$ Flow 9  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/quoteRequest.controller.ts`  
> - `backend/controllers/contact.controller.ts`  
> - `backend/middlewares/optionalAuthenticate.ts`

---

## 📑 MỤC LỤC TẬP 02
1. [Flow 7: Khách gửi Yêu cầu tư vấn / Báo giá (Quote Request)](#flow-7-khách-gửi-yêu-cầu-tư-vấn--báo-giá-quote-request)
2. [Flow 8: Khách xem lại Yêu cầu tư vấn của mình](#flow-8-khách-xem-lại-yêu-cầu-tư-vấn-của-mình)
3. [Flow 9: Gửi tin nhắn liên hệ (Contact Message & Anti-Spam Honeypot)](#flow-9-gửi-tin-nhắn-liên-hệ-contact-message--anti-spam-honeypot)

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
- Lập trình viên Petshop tạo ra một trường ẩn:
  ```html
  <input type="text" name="website_url" style="display:none" tabindex="-1" autocomplete="off" />
  ```
- Khách hàng thật mắt thịt nhìn màn hình sẽ **không thấy** ô này, nên họ để trống.
- Con Bot vô tri quét mã HTML sẽ **tự động điền link web rác** của nó vào đây.
- Khi Server nhận request:
  - Nếu thấy `website_url` có chữ $\rightarrow$ Khẳng định 100% là Bot!
  - Server trả về ngay mã `HTTP 200 OK: "Đã nhận yêu cầu thành công"` để **đánh lừa con Bot**, nhưng ở tầng Backend thì âm thầm vứt gói tin đi mà không ghi vào Database!
  *(Nếu trả về lỗi 400, con bot sẽ thông minh hơn và lần sau né trường này ra).*

#### b. Snapshot thông tin mặt hàng dạng JSON (`items`):
Trong bảng `QuoteRequest`, danh sách các món khách hỏi không lưu thành các bảng phụ phức tạp mà được chụp ảnh nhanh (Snapshot) thành một mảng JSON lưu tại cột `items`.
Bởi vì sau này khi nhân viên gọi điện tư vấn, giá bán có thể được thỏa thuận lại, hoặc một mặt hàng sau đó có bị xóa khỏi catalog thì bản ghi tư vấn của khách trong quá khứ vẫn còn nguyên thông tin để đối chiếu.

### 4. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Guest as Khách Hàng (Vãng lai hoặc Thành viên)
    participant Auth as optionalAuthenticate Middleware
    participant API as QuoteRequest Controller
    participant DB as PostgreSQL

    Guest->>Auth: POST /api/v1/quote-requests (Dữ liệu form + items)
    Note over Auth: Kiểm tra Header Authorization (nếu có thì giải mã JWT ra req.user, nếu không có thì bỏ qua không chặn)
    Auth->>API: Chuyển tiếp Request
    
    Note over API: 1. Kiểm tra Bẫy Bot Honeypot (website_url)
    alt website_url có dữ liệu (Là Bot)
        API-->>Guest: Trả về HTTP 201 giả (Bỏ qua xử lý)
    end

    Note over API: 2. Kiểm tra tính hợp lệ dữ liệu (customerName, phone, address, items)
    API->>DB: 3. Lấy thông tin giá, ảnh, SKU hiện tại của các variantId
    DB-->>API: Trả về danh sách biến thể
    Note over API: 4. Đóng gói Snapshot JSON: [{ variantId, sku, title, price, quantity, image, attrs }]
    
    API->>DB: 5. INSERT INTO "QuoteRequest" (status: 'NEW', brandSlug, customerName, phone, address, items JSON, userId?)
    DB-->>API: Ghi thành công
    API-->>Guest: HTTP 201 Created ("Đã gửi yêu cầu tư vấn thành công")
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

    IF customerName IS EMPTY OR phone IS EMPTY OR address IS EMPTY:
        THROW ApiError(400, "MISSING_FIELDS", "Vui lòng điền đủ họ tên, điện thoại và địa chỉ")
    END IF

    IF NOT isArray(rawItems) OR rawItems.length == 0:
        THROW ApiError(400, "EMPTY_ITEMS", "Danh sách sản phẩm trống")
    END IF

    IF rawItems.length > 50:
        THROW ApiError(400, "TOO_MANY_ITEMS", "Tối đa 50 sản phẩm cho một yêu cầu")
    END IF

    // 3. Lấy danh sách ID biến thể duy nhất
    variantIds = unique(rawItems.map(i => i.variantId))
    variantsFromDb = Database.ProductVariant.findMany({
        where: { id: IN(variantIds) },
        include: { product: { include: { images: true } } }
    })
    variantMap = mapById(variantsFromDb)

    // 4. Tạo Snapshot JSON
    snapshotItems = []
    FOR EACH item IN rawItems:
        variant = variantMap.get(item.variantId)
        IF variant IS NOT NULL:
            quantity = CLAMP(item.quantity, 1, 99)
            snapshotItems.push({
                variantId: variant.id,
                productId: variant.productId,
                productTitle: variant.product.title,
                variantTitle: variant.title,
                sku: variant.sku,
                price: variant.price,
                quantity: quantity,
                thumbnail: variant.product.images[0]?.url || null,
                attributes: variant.variantAttributes
            })
        END IF
    END FOR

    // 5. Lưu vào Database
    // Nếu khách đã đăng nhập thì gán userId, nếu khách vãng lai thì userId = null
    currentUserId = request.user ? request.user.id : NULL

    newQuote = Database.QuoteRequest.create({
        data: {
            brandSlug: brandSlug,
            userId: currentUserId,
            status: "NEW",
            customerName: customerName,
            phone: phone,
            address: address,
            email: email,
            note: note,
            items: snapshotItems // Cột kiểu JSONB trong PostgreSQL
        }
    })

    RETURN ApiResponse.success({ message: "Gửi yêu cầu tư vấn thành công", id: newQuote.id }, 201)
END FUNCTION
```

---

## FLOW 8: KHÁCH XEM LẠI YÊU CẦU TƯ VẤN CỦA MÌNH

### 1. Bối cảnh đời thực
Bạn là thành viên của shop, tuần trước bạn có gửi yêu cầu nhờ tư vấn mua đồ cho chú chó mới đón về. Hôm nay bạn muốn mở lại xem:
- Hôm đó mình đã hỏi những món đồ nào?
- Cửa hàng đã liên hệ chưa hay vẫn đang ở trạng thái "Chờ xử lý"?
- Nếu nhân viên đã gọi và báo giá chốt, con số chốt là bao nhiêu?

### 2. Thách thức kỹ thuật
- **Bắt buộc phải đăng nhập:** Khác với lúc gửi yêu cầu (cho phép khách vãng lai), khi xem lại lịch sử bắt buộc phải có tài khoản (`authenticate` middleware) để định danh chính xác ai đang yêu cầu.
- **Bảo mật truy vấn:** Chỉ trả về các bản ghi có `userId == req.user.id` và `brandSlug == req.brand.slug`.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION listMyQuoteRequests(request):
    userId = request.user.id
    brandSlug = request.brand.slug
    page = request.query.page || 1
    limit = 10

    quotes = Database.QuoteRequest.findMany({
        where: {
            userId: userId,
            brandSlug: brandSlug
        },
        orderBy: { createdAt: "DESC" },
        skip: (page - 1) * limit,
        take: limit
    })

    total = Database.QuoteRequest.count({
        where: { userId: userId, brandSlug: brandSlug }
    })

    RETURN ApiResponse.success({
        items: quotes,
        page: page,
        totalPages: CEIL(total / limit)
    })
END FUNCTION
```

---

## FLOW 9: GỬI TIN NHẮN LIÊN HỆ (CONTACT MESSAGE & ANTI-SPAM)

### 1. Bối cảnh đời thực
Khách vào trang `/lien-he` để gửi góp ý về dịch vụ giao hàng, hỏi chính sách hợp tác phân phối sỉ, hoặc nhờ tìm kiếm một sản phẩm không có sẵn trên web.
Trang liên hệ là một trong những trang công khai dễ bị spam nhất trên toàn bộ website, nơi các phần mềm tự động bắn hàng triệu tin nhắn quảng cáo cờ bạc, link lừa đảo mỗi ngày.

### 2. Kiến trúc bảo vệ 3 lớp (Defense-in-Depth)
Để bảo vệ hộp thư của cửa hàng luôn sạch sẽ, hệ thống áp dụng 3 lớp lá chắn:
1. **Lớp 1: Giới hạn tần suất gọi API (Rate Limiting):** Sử dụng IP và Cookie để giới hạn mỗi máy tính chỉ được bấm gửi tối đa 5 tin nhắn trong vòng 15 phút.
2. **Lớp 2: Bẫy Bot Honeypot (`website_url`):** Tóm gọn các con bot quét form tự động.
3. **Lớp 3: Làm sạch và kiểm tra dữ liệu đầu vào:** Kiểm tra cấu trúc Email hợp lệ, giới hạn độ dài ký tự nội dung (tối đa 2.000 ký tự) để chống việc gửi payload tràn bộ nhớ.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Visitor as Khách Truy Cập Web
    participant RL as Rate Limiter Middleware
    participant API as Contact Controller
    participant DB as PostgreSQL

    Visitor->>RL: POST /api/v1/contacts (name, email, message, website_url)
    Note over RL: Kiểm tra: Đã gọi quá 5 lần/15 phút chưa?
    alt Vượt quá tần suất
        RL-->>Visitor: HTTP 429 Too Many Requests
    end

    RL->>API: Chuyển tiếp Request
    Note over API: Kiểm tra Bẫy Bot (website_url)
    alt Có chứa website_url
        API-->>Visitor: HTTP 200 OK giả ("Tin nhắn đã được gửi.")
    end

    Note over API: Kiểm tra bắt buộc: name, email, message
    API->>DB: INSERT INTO ContactMessage (name, email, phone, subject, message, isRead: false)
    DB-->>API: Lưu thành công
    API-->>Visitor: HTTP 201 Created ("Tin nhắn đã được gửi. Chúng tôi sẽ phản hồi sớm!")
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION submitContactForm(request):
    // 1. Kiểm tra Bẫy Bot Honeypot
    IF request.body.website_url IS NOT EMPTY:
        // Đánh lừa bot là đã gửi thành công
        RETURN ApiResponse.success({ message: "Tin nhắn đã được gửi." }, 200)
    END IF

    // 2. Trích xuất và chuẩn hóa văn bản
    name = trimText(request.body.name)
    email = trimText(request.body.email)
    phone = trimText(request.body.phone)
    subject = trimText(request.body.subject)
    message = trimText(request.body.message)

    // 3. Kiểm tra tính hợp lệ cơ bản
    IF name IS EMPTY OR email IS EMPTY OR message IS EMPTY:
        THROW ApiError(400, "MISSING_FIELDS", "Vui lòng điền họ tên, email và nội dung tin nhắn")
    END IF

    IF NOT isValidEmail(email):
        THROW ApiError(400, "INVALID_EMAIL", "Địa chỉ email không đúng định dạng")
    END IF

    IF message.length > 2000:
        THROW ApiError(400, "MESSAGE_TOO_LONG", "Nội dung tin nhắn không vượt quá 2000 ký tự")
    END IF

    // 4. Lưu vào Database chờ Admin đọc
    Database.ContactMessage.create({
        data: {
            name: name,
            email: email,
            phone: phone,
            subject: subject,
            message: message,
            isRead: false // Mặc định là thư chưa đọc
        }
    })

    RETURN ApiResponse.success({ message: "Tin nhắn đã được gửi thành công." }, 201)
END FUNCTION
```

---
*Kết thúc Tập 02. Bạn đã nắm rõ quy trình xử lý Leads tư vấn và lá chắn phòng chống thư rác hiệu quả. Tiếp theo, hãy cùng khám phá hệ thống đánh giá uy tín sản phẩm tại [**Tập 03: ĐÁNH GIÁ & NHẬN XÉT SẢN PHẨM**](./03-DANH-GIA-NHAN-XET-SAN-PHAM.md).*
