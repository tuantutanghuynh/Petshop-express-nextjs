# TẬP 01: MUA SẮM & ĐƠN HÀNG KHÁCH HÀNG (STOREFRONT)
## (Deep-Dive Flows 1 - 6: Trái Tim Vận Hành Của Cửa Hàng Trực Tuyến)

> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
> **Phân hệ:** Storefront & Customer Orders  
> **Các luồng đảm nhiệm:** Flow 1 $\rightarrow$ Flow 6  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/product.controller.ts`  
> - `backend/controllers/cart.controller.ts`  
> - `backend/controllers/order.controller.ts`  
> - `backend/services/inventory.service.ts`  
> - `backend/services/categoryScope.service.ts`, `backend/services/productRelated.service.ts`
> - Frontend: `frontend-petshop/services/catalog.ts`, `frontend-petshop/components/cart/CartProvider.tsx`, `frontend-petshop/components/checkout/CheckoutView.tsx`, `frontend-petshop/app/api/cart/**`, `frontend-petshop/app/api/orders/**`

> [!NOTE]
> **Đường đi thực tế của request (ADR-010, ADR-029):**
> - Trang public (danh mục, tìm kiếm, chi tiết sản phẩm) là **Server Component**, lấy dữ liệu qua `services/catalog.ts` → `apiFetch` (`lib/apiClient.ts`) → Express.
> - Giỏ hàng / đặt hàng / đơn của tôi: trình duyệt **không gọi Express trực tiếp**. Component gọi `bffFetch` (`lib/bffClient.ts`) → route handler Next.js `/api/cart/**`, `/api/orders/**` (BFF) → `proxy()` (`lib/bff/session.ts`) chuyển tiếp sang `/api/v1/...` kèm access token lấy từ **cookie httpOnly** và header `X-Brand-Slug`. Các sơ đồ bên dưới vẽ gọn phần Express; hiểu ngầm là có lớp BFF này đứng trước.

---

## 📑 MỤC LỤC TẬP 01
1. [Flow 1: Tìm kiếm & Lọc sản phẩm đa tiêu chí](#flow-1-tìm-kiếm--lọc-sản-phẩm-đa-tiêu-chí)
2. [Flow 2: Xem chi tiết sản phẩm & Gợi ý mua kèm (Upsell)](#flow-2-xem-chi-tiết-sản-phẩm--gợi-ý-mua-kèm-upsell)
3. [Flow 3: Quản lý giỏ hàng (Cart Lifecycle)](#flow-3-quản-lý-giỏ-hàng-cart-lifecycle)
4. [Flow 4: Đặt hàng & Checkout chống bán khống (Anti-Overselling Core)](#flow-4-đặt-hàng--checkout-chống-bán-khống-anti-overselling-core)
5. [Flow 5: Khách tra cứu lịch sử đơn hàng của tôi (Chống lỗi BOLA)](#flow-5-khách-tra-cứu-lịch-sử-đơn-hàng-của-tôi)
6. [Flow 6: Khách hàng tự hủy đơn hàng (chưa làm)](#flow-6-khách-hàng-tự-hủy-đơn-hàng)

---

## FLOW 1: TÌM KIẾM & LỌC SẢN PHẨM ĐA TIÊU CHÍ

### 1. Bối cảnh đời thực
Bạn bước vào một siêu thị thú cưng khổng lồ với hàng nghìn món đồ. Nếu không có các biển chỉ dẫn rõ ràng theo từng gian hàng ("Thức ăn cho chó" $\rightarrow$ "Hạt khô" $\rightarrow$ "Dành cho chó con"), và nếu nhân viên không thể tìm nhanh khi bạn hỏi "Bánh thưởng vị gà", bạn sẽ lập tức bỏ về. Trên website, việc tìm kiếm và lọc danh mục phải diễn ra trong vài phần mười giây dù dữ liệu có lớn đến đâu.

### 2. Thách thức kỹ thuật
- **Tiếng Việt có dấu và không dấu:** Khách gõ "thuc an" hay "thức ăn" đều phải tìm ra đúng sản phẩm. Nếu dùng lệnh SQL `ILIKE '%thức ăn%'` thông thường, Database sẽ phải quét toàn bộ bảng (Full Table Scan), gây chậm chạp khi có nhiều người truy cập.
- **Cây danh mục đa tầng:** Khi khách bấm vào danh mục cha "Chó", hệ thống phải tự động hiển thị toàn bộ sản phẩm của các danh mục con cháu bên dưới nó ("Thức ăn cho chó", "Đồ chơi cho chó", "Vòng cổ cho chó").

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant FE as Next.js Storefront
    participant BE as Express API (Product Controller)
    participant CS as CategoryScope Service
    participant DB as PostgreSQL Database

    User->>FE: Gõ từ khóa "banh thuong", chọn danh mục "cho" (/tim-kiem?q=banh+thuong&danh-muc=cho)
    FE->>BE: GET /api/v1/products?page=1&pageSize=24&categorySlug=cho&q=banh+thuong
    Note over BE: 1. Chuẩn hóa: toSearchText("banh thuong") -> "banh thuong"
    BE->>CS: 2. categoryScopeIds("cho")
    CS->>DB: Lấy cây danh mục cha - con trong bộ nhớ
    CS-->>BE: Danh sách [id_cho, id_thuc_an_cho, id_banh_thuong_cho]
    BE->>DB: 3. SELECT * FROM Product WHERE status = 'active'<br/>AND searchName LIKE '%banh thuong%' (đã escapeLike)<br/>AND categoryId IN (...)<br/>ORDER BY createdAt DESC, id DESC LIMIT 24 OFFSET 0<br/>+ COUNT(*) chạy song song
    DB-->>BE: Trả về tối đa 24 sản phẩm kèm category, biến thể & hình ảnh
    BE-->>FE: HTTP 200 JSON (Sản phẩm + Phân trang)
    FE-->>User: Hiển thị lưới sản phẩm mượt mà
```

### 4. Phân tích kỹ thuật chi tiết
1. **Cột tìm kiếm dẫn xuất `searchName`:**
   - Khi tạo hoặc sửa sản phẩm, tên sản phẩm được chuyển hóa qua hàm `toSearchText()` (`backend/utils/searchText.ts`): bỏ dấu tiếng Việt (NFD + xoá combining mark, `đ` → `d`), chuyển chữ thường, gộp khoảng trắng.
   - Từ khoá cũng qua `toSearchText()` rồi `escapeLike()` (chống `%`, `_`) trước khi so `contains`. Cột `searchName` **không có index riêng** (LIKE `%...%` quét các dòng `active`; chấp nhận được với catalog nhỏ). Index dùng cho danh sách là `(status, createdAt, id)` và `(status, minPrice, id)` trên `Product`.
   - `Product` **không có cột `brandSlug`**: giới hạn theo shop bằng cây danh mục — storefront luôn gửi `categorySlug` (danh mục khách chọn, hoặc danh mục gốc `BRAND_SLUG` của shop).
2. **Thuật toán gom danh mục con (`categoryScopeIds`):**
   - Không dùng đệ quy SQL phức tạp trên từng request. Vì số lượng danh mục của một shop chỉ khoảng vài chục dòng, hàm sẽ nạp nhanh cấu trúc `(id, slug, parentId)` vào RAM, rồi `categorySubtreeIds()` (`backend/utils/categoryTree.ts`) duyệt BFS (Breadth-First Search) để lấy toàn bộ ID con cháu.
3. Pseudo-code chi tiết từng tầng (URL params, robots/canonical, validation, phân trang): xem [`docs/features/FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md`](../features/FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md).

### 5. Mã giả (Pseudocode)

```typescript
FUNCTION listProducts(request):
    // 1. Trích xuất tham số từ Query String
    // (route đã validate: q 2-100 ký tự, sort thuộc PRODUCT_SORTS, brand 1-100 ký tự)
    searchQuery = request.query.q
    categorySlug = request.query.categorySlug   // storefront luôn gửi (BRAND_SLUG nếu không chọn)
    brand = request.query.brand                 // lọc thương hiệu từ mega menu (?thuong-hieu=)
    sortType = request.query.sort || "-createdAt"
    { page, take, skip } = parsePagination(request.query, 12, 50)   // storefront gửi pageSize=24

    // 2. Xây dựng bộ điều kiện WHERE cơ sở
    whereCondition = {
        status: "active"
    }

    // 3. Xử lý từ khóa tìm kiếm (nếu có)
    IF searchQuery IS NOT NULL:
        normalizedText = toSearchText(searchQuery) // "Bánh Thưởng" -> "banh thuong"
        whereCondition.searchName = CONTAINS(escapeLike(normalizedText))
    END IF
    IF brand IS NOT NULL:
        whereCondition.brand = { equals: TRIM(brand), mode: "insensitive" }
    END IF

    // 4. Mở rộng cây danh mục con (nếu có chọn danh mục)
    IF categorySlug IS NOT NULL:
        targetCategoryIds = categoryScopeIds(categorySlug) // slug lạ -> 404 CATEGORY_NOT_FOUND
        whereCondition.categoryId = IN(targetCategoryIds)
    END IF

    // 5. Xác định thứ tự sắp xếp tối ưu theo Composite Index (productOrderBy)
    IF sortType == "price":
        orderBy = [{ minPrice: { sort: "asc", nulls: "last" } }, { id: "asc" }]
    ELSE IF sortType == "-price":
        orderBy = [{ minPrice: { sort: "desc", nulls: "last" } }, { id: "desc" }]
    ELSE:
        orderBy = [{ createdAt: "desc" }, { id: "desc" }]
    END IF

    // 6. Truy vấn Database phân trang (2 lệnh chạy song song bằng Promise.all)
    [products, totalItems] = PARALLEL(
        Database.Product.findMany({
            where: whereCondition,
            orderBy: orderBy,
            skip: skip,
            take: take,
            include: { category: true, variants: { orderBy: { price: "asc" } }, images: { orderBy: { position: "asc" } } }
        }),
        Database.Product.count({ where: whereCondition })
    )

    RETURN sendSuccess(products, meta = { page, pageSize: take, total: totalItems })
END FUNCTION
```

---

## FLOW 2: XEM CHI TIẾT SẢN PHẨM & GỢI Ý MUA KÈM (UPSELL)

### 1. Bối cảnh đời thực
Khi bạn cầm một chiếc bát ăn tự động cho mèo lên xem tại quầy, nhân viên bán hàng khéo léo giới thiệu thêm: *"Bát này nếu anh mua kèm thêm gói pin sạc chuyên dụng và thảm lót chống trượt thì sẽ rất tiện lợi đấy ạ!"*. Khách hàng vừa mua được combo ưng ý, cửa hàng vừa tăng được giá trị đơn hàng trung bình (AOV - Average Order Value).

### 2. Thách thức kỹ thuật
- **Bảo vệ liên kết cũ (SEO Preservation):** Nếu hôm qua đường dẫn là `/san-pham/bat-an-meo`, hôm nay chủ shop sửa thành `/san-pham/bat-an-meo-tu-dong`, khách click link cũ từ tin nhắn Zalo hay Google không được phép bị lỗi 404.
- **Tính tồn kho khả dụng tức thời:** Khách nhìn thấy số lượng tồn kho hiển thị trên web phải là số lượng **thực sự có thể mua ngay**, không tính những món đang bị người khác giữ chỗ chờ chuyển khoản.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant FE as Next.js
    participant BE as Express API
    participant DB as PostgreSQL

    User->>FE: Bấm vào link /san-pham/bat-an-meo-cu
    Note over FE: Server Component app/san-pham/[slug]/page.tsx<br/>getShopProduct(slug) (services/catalog.ts)
    FE->>BE: GET /api/v1/products/bat-an-meo-cu
    BE->>DB: 1. SELECT Product WHERE slug = 'bat-an-meo-cu' (+ category, images, variants)
    alt Không tìm thấy (hoặc không active, hoặc không thuộc cây danh mục của shop)
        BE-->>FE: HTTP 404 PRODUCT_NOT_FOUND
        FE->>BE: resolveProductSlug: GET /api/v1/products/resolve/bat-an-meo-cu
        BE->>DB: ProductSlugRedirect WHERE oldSlug = 'bat-an-meo-cu' → Product.slug hiện tại
        BE-->>FE: { slug: 'bat-an-meo-tu-dong' } (hoặc 404 → trang 404)
        FE-->>User: permanentRedirect → HTTP 308 (Location: /san-pham/bat-an-meo-tu-dong)
    end
    BE->>DB: 2. publicRelated(productId): ProductRelated → sản phẩm "Thường mua kèm" đang active
    BE-->>FE: HTTP 200 JSON (Chi tiết sản phẩm + related)
    Note over FE: 3. variantOffer() (lib/storefront.ts) tính cho từng biến thể:<br/>available = MAX(0, stockQuantity - reservedQuantity)
    FE-->>User: Trang chi tiết + khối FrequentlyBought (chọn nhiều món → CartProvider.addItems)
```

### 4. Mã giả (Pseudocode)

```typescript
// Backend: product.controller.ts → getBySlug (GET /api/v1/products/:slug, public, không cần brand header)
FUNCTION getBySlug(slug):
    product = Database.Product.findUnique({
        where: { slug },   // slug là @unique toàn bảng
        include: {
            category: { include: { attributes: true } },
            images: { orderBy: { position: "asc" } },
            variants: { orderBy: { price: "asc" } }
        }
    })
    IF product IS NULL OR product.status != "active":
        THROW ApiError(404, "PRODUCT_NOT_FOUND", "Không tìm thấy sản phẩm")
    END IF
    // "Thường mua kèm" (ADR-026): chỉ sản phẩm đang bán, theo position admin đã chọn
    RETURN sendSuccess({ ...product, related: publicRelated(product.id) })
END FUNCTION

// Frontend: app/san-pham/[slug]/page.tsx (Server Component)
FUNCTION ProductPage(slug):
    product = getShopProduct(slug)   // null nếu 404 hoặc danh mục không thuộc cây của shop
    IF product IS NULL:
        moved = resolveProductSlug(slug)   // GET /api/v1/products/resolve/:slug (ADR-018)
        IF moved: permanentRedirect("/san-pham/" + moved)   // HTTP 308
        ELSE: notFound()
    END IF
    // Tồn kho khả dụng tính ở frontend, cùng quy tắc với checkout
    FOR EACH variant IN product.variants:
        offer = variantOffer(variant)   // available = MAX(0, stockQuantity - reservedQuantity)
    END FOR
    RENDER chi tiết + FrequentlyBought(product.related)
    // Bấm "Thêm tất cả": CartProvider.addItems(variantIds) gửi lần lượt từng
    // POST /api/cart/items { variantId, quantity: 1 }; món hết hàng không chặn các món khác,
    // giỏ chỉ được tải lại 1 lần ở cuối.
END FUNCTION
```

---

## FLOW 3: QUẢN LÝ GIỎ HÀNG (CART LIFECYCLE)

### 1. Bối cảnh đời thực
Giỏ hàng là chiếc xe đẩy mua sắm trong siêu thị. Mỗi khách hàng có một chiếc xe đẩy riêng. Khi bạn nhặt một món đồ bỏ vào xe:
- Nếu món đó đã có trong xe $\rightarrow$ bạn chỉ cần tăng số lượng lên.
- Bạn không thể nhặt quá 99 món giống hệt nhau một lúc (tránh hành vi phá hoại).
- Khi bạn đang đếm đồ trong xe để ra quầy tính tiền, không ai được phép thò tay vào xe của bạn để giật đồ ra (phải khóa xe đẩy lại).

### 2. Thách thức kỹ thuật
- **Thao tác thêm vào giỏ không bị chậm chạp:** Dùng kỹ thuật `UPSERT` (Insert on conflict) để không phải mất 2 lần truy vấn kiểm tra xem mặt hàng đã có trong giỏ hay chưa.
- **Xung đột giữa việc Sửa số lượng giỏ hàng và Tiến trình Thanh toán:** Nếu khách vừa bấm sửa số lượng trên một tab, vừa bấm thanh toán trên tab khác, dòng giỏ hàng phải được khóa bi quan `SELECT ... FOR UPDATE` để đảm bảo đơn hàng được tính đúng giá và đúng số lượng.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant BE as Cart Controller
    participant DB as PostgreSQL

    User->>BE: POST /api/cart/items (BFF) → POST /api/v1/cart/items (variantId, quantity 1-99)
    Note over BE: 0. Biến thể phải tồn tại, sản phẩm active và thuộc cây danh mục của shop (khác → 404 / 409)
    Note over BE: 1. Đảm bảo giỏ hàng đã tồn tại (Upsert Cart, trong cùng transaction)
    BE->>DB: INSERT INTO Cart (userId, brandSlug) VALUES (...)<br/>ON CONFLICT (userId, brandSlug) DO NOTHING
    
    Note over BE: 2. Thêm hoặc cộng dồn mặt hàng (Upsert CartItem)
    Note over BE: Giỏ đã có 50 dòng khác → 409 CART_FULL
    BE->>DB: INSERT INTO CartItem (cartId, variantId, quantity)<br/>VALUES (cartId, variantId, quantity)<br/>ON CONFLICT (cartId, variantId)<br/>DO UPDATE SET quantity = LEAST(CartItem.quantity + EXCLUDED.quantity, 99)
    
    DB-->>BE: Cập nhật thành công
    BE-->>User: HTTP 201 { id, quantity, available, warning } (warning = 'INSUFFICIENT_STOCK' nếu vượt tồn khả dụng)
    Note over User: CartProvider tải lại GET /api/cart
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION addCartItem(userId, brand, variantId, quantityToAdd):
    // 1. Kiểm tra biến thể: tồn tại, sản phẩm active, thuộc cây danh mục của shop
    variant = Database.ProductVariant.findUnique(variantId, include: product)
    IF variant IS NULL OR NOT brand.categoryIds.contains(variant.product.categoryId):
        THROW ApiError(404, "VARIANT_NOT_FOUND", "Không tìm thấy biến thể sản phẩm")
    IF variant.product.status != "active":
        THROW ApiError(409, "PRODUCT_UNAVAILABLE", "Sản phẩm hiện không bán")

    // 2. Chạy giao dịch đảm bảo nguyên tử (ghi dòng Cart cũng khóa luôn dòng đó)
    TRANSACTION tx:
        cart = tx.queryRaw(`
            INSERT INTO "Cart" ("id", "userId", "brandSlug", "updatedAt")
            VALUES (${uuid}, ${userId}, ${brand.slug}, now())
            ON CONFLICT ("userId", "brandSlug") DO UPDATE SET "updatedAt" = now()
            RETURNING "id";
        `)

        IF số dòng khác variantId trong giỏ >= MAX_CART_LINES (50):
            THROW ApiError(409, "CART_FULL", "Giỏ hàng chỉ chứa tối đa 50 sản phẩm khác nhau")

        // Upsert mặt hàng vào giỏ, chặn trần tối đa 99 món
        line = tx.queryRaw(`
            INSERT INTO "CartItem" ("id", "cartId", "variantId", "quantity")
            VALUES (${uuid}, ${cart.id}, ${variantId}, ${quantityToAdd})
            ON CONFLICT ("cartId", "variantId") 
            DO UPDATE SET "quantity" = LEAST("CartItem"."quantity" + EXCLUDED."quantity", 99)
            RETURNING "id", "quantity";
        `)
    COMMIT tx

    available = variant.stockQuantity - variant.reservedQuantity
    RETURN 201 { id: line.id, quantity: line.quantity, available,
                 warning: line.quantity > available ? "INSUFFICIENT_STOCK" : null }
END FUNCTION

FUNCTION updateCartItemQuantity(userId, brandSlug, cartItemId, newQuantity):
    // Route đã validate newQuantity là số nguyên 1..99 (sai → 422 VALIDATION_ERROR).
    // Muốn bỏ món thì gọi DELETE /api/v1/cart/items/:id (removeItem, cũng khóa giỏ như dưới).

    TRANSACTION tx:
        // Khóa giỏ hàng (lockCart) — cùng khóa createOrder lấy, nên sửa giỏ và checkout chạy tuần tự
        tx.queryRaw(`
            SELECT "id" FROM "Cart" 
            WHERE "userId" = ${userId} AND "brandSlug" = ${brandSlug} 
            FOR UPDATE
        `)

        // Tìm dòng qua chính giỏ của user (chống IDOR)
        item = tx.CartItem.findFirst({ where: { id: cartItemId, cart: { userId, brandSlug } }, include: variant })
        IF item IS NULL:
            THROW ApiError(404, "CART_ITEM_NOT_FOUND", "Không tìm thấy sản phẩm trong giỏ")
        END IF

        // Ghi đè số lượng (không cộng dồn, để retry không nhân đôi)
        updated = tx.CartItem.update({ where: { id: item.id }, data: { quantity: newQuantity } })
    COMMIT tx

    // KHÔNG chặn khi vượt tồn kho: chỉ cảnh báo; checkout mới là nơi kiểm tra thật
    available = item.variant.stockQuantity - item.variant.reservedQuantity
    RETURN { id, quantity: updated.quantity, available,
             warning: updated.quantity > available ? "INSUFFICIENT_STOCK" : null }
END FUNCTION
```

---

## FLOW 4: ĐẶT HÀNG & CHECKOUT CHỐNG BÁN KHỐNG (ANTI-OVERSELLING CORE)

> [!IMPORTANT]
> Đây là luồng quan trọng nhất trong toàn bộ hệ sinh thái E-commerce. Toàn bộ tiền bạc, tồn kho và danh tiếng của doanh nghiệp phụ thuộc vào tính chuẩn xác của Flow này.

### 1. Bối cảnh đời thực
Bạn ra quầy thu ngân với chiếc giỏ hàng đầy đồ.
- Thu ngân nhấc từng món ra, quét mã vạch để lấy giá niêm yết trên hệ thống (không bao giờ nghe khách tự đọc giá).
- Nếu bạn chọn thanh toán COD (Nhận hàng trả tiền): Nhân viên gói hàng cho vào thùng ngay $\rightarrow$ Hàng chính thức rời kệ.
- Nếu bạn chọn Chuyển khoản ngân hàng: Nhân viên dán tem "Đang giữ chỗ cho anh A trong 24 giờ". Món đồ vẫn còn ở tiệm nhưng người khác không được phép lấy.
- Trong lúc quét hàng, nếu thu ngân thấy mã giao dịch này đã được quét rồi (do khách quẹt thẻ 2 lần) $\rightarrow$ thu ngân in lại hóa đơn cũ, không trừ tiền lần 2.

### 2. Hai nhánh khấu trừ kho khác biệt hoàn toàn (ADR-007)
| Tiêu chí so sánh | Phương thức COD (Tiền mặt khi nhận) | Phương thức BANK_TRANSFER (Chuyển khoản) |
| :--- | :--- | :--- |
| **Bản chất tồn kho** | Hàng được đóng gói gửi đi ngay. | Khách chưa trả tiền, chỉ hứa trả. |
| **Thao tác DB** | Giảm trực tiếp `stockQuantity` (`claimForSale`). | Tăng `reservedQuantity` (Giữ chỗ). |
| **Ghi sổ cái kho** | Ghi dòng xuất kho `SALE` vào `InventoryMovement` ngay. | Chưa ghi sổ cái (vì hàng vẫn chưa rời kho). |
| **Trạng thái ban đầu** | `CONFIRMED` / `UNPAID` (thu tiền khi giao). | `PENDING_PAYMENT` / `PENDING`. |
| **Thời hạn giữ** | Không giới hạn thời gian giữ chỗ. | Giữ tối đa `PAYMENT_WINDOW_HOURS = 24` giờ (`expiresAt`, `backend/constants/order.ts`). Worker `releaseExpiredOrders` quét mỗi 15 phút, huỷ đơn quá hạn và nhả giữ chỗ. |

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Client as Trình Duyệt Khách Hàng
    participant API as Order Controller
    participant Inv as Inventory Service
    participant DB as PostgreSQL Database

    Client->>API: CheckoutView → POST /api/orders (BFF) → POST /api/v1/orders<br/>(Kèm Idempotency-Key & Thông tin nhận hàng)
    Note over API: BẮT ĐẦU TRANSACTION NGUYÊN TỬ (tx)
    
    API->>DB: 1. Khóa giỏ hàng của User:<br/>SELECT id FROM "Cart" WHERE userId = ... FOR UPDATE
    
    API->>DB: 2. Kiểm tra Idempotency-Key đã tồn tại chưa?
    alt Đã tồn tại đơn hàng cũ với Key này
        DB-->>API: Trả về đơn hàng cũ
        Note over API: REPLAY: Trả về ngay kết quả đơn cũ (HTTP 200)
    end

    API->>DB: 3. Lấy toàn bộ CartItem trong giỏ
    Note over API: Nếu giỏ rỗng -> THROW CART_EMPTY (422)<br/>Sản phẩm bị xoá / không active -> PRODUCT_UNAVAILABLE (409)<br/>Tổng tiền vượt Int -> ORDER_TOO_LARGE (422)

    Note over API: 4. DETERMINISTIC ORDERING (inLockOrder):<br/>Sắp xếp các variantId tăng dần để triệt tiêu Deadlock 100%!

    alt Phương thức COD
        loop Từng mặt hàng theo thứ tự đã sort
            API->>Inv: claimForSale(variantId, quantity)
            Inv->>DB: UPDATE "ProductVariant"<br/>SET stockQuantity = stockQuantity - qty<br/>WHERE id = ... AND (stockQuantity - reservedQuantity) >= qty
            Note over Inv,DB: Nếu rows affected == 0 -> THROW OUT_OF_STOCK (409)
        end
    else Phương thức Chuyển Khoản
        loop Từng mặt hàng theo thứ tự đã sort
            API->>DB: UPDATE "ProductVariant"<br/>SET reservedQuantity = reservedQuantity + qty<br/>WHERE id = ... AND (stockQuantity - reservedQuantity) >= qty
            Note over API,DB: Nếu rows affected == 0 -> THROW OUT_OF_STOCK (409)
        end
    end

    API->>DB: 5. Tạo dòng Order (Mã NP-YYMMDD-XXXXXX, expiresAt nếu CK)
    API->>DB: 6. Tạo OrderItem (Snapshot giá gốc từ DB, SKU, tên sản phẩm)
    
    opt Nếu là đơn COD
        API->>Inv: recordSale(tx, variantId, qty, orderId) (reason 'SALE')
        Inv->>DB: INSERT INTO InventoryMovement (...)
    end

    API->>DB: 7. Xóa sạch CartItem trong giỏ hàng
    Note over API: COMMIT TRANSACTION THÀNH CÔNG!
    
    API-->>Client: HTTP 201 Created (Chi tiết đơn hàng mới)<br/>Trùng mã đơn (P2002) → withFreshCode chạy lại cả transaction
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION createOrder(request):
    userId = request.user.id
    brandSlug = request.brand.slug
    idempotencyKey = request.headers["Idempotency-Key"]   // 8-100 ký tự [A-Za-z0-9_-], CheckoutView sinh bằng newIdempotencyKey()
    paymentMethod = request.body.paymentMethod // "COD" hoặc "BANK_TRANSFER"
    rawAddress = request.body.shippingAddress
    
    // Whitelist bảo vệ dữ liệu, chống client nhét JSON độc hại
    shippingAddress = {
        fullName: rawAddress.fullName,
        phone: rawAddress.phone,
        addressLine: rawAddress.addressLine,
        city: rawAddress.city
    }

    RESULT = Database.runTransaction(async (tx) => {
        // BƯỚC 1: Khóa giỏ hàng bi quan
        lockedCart = tx.queryRaw(`
            SELECT "id" FROM "Cart" 
            WHERE "userId" = ${userId} AND "brandSlug" = ${brandSlug} 
            FOR UPDATE
        `)

        // BƯỚC 2: Kiểm tra Lũy linh (Idempotency)
        IF idempotencyKey IS NOT NULL:
            existingOrder = tx.Order.findUnique({
                where: { userId_idempotencyKey: { userId, idempotencyKey } },
                include: { items: true }
            })
            IF existingOrder IS NOT NULL:
                RETURN { order: existingOrder, replayed: true }
            END IF
        END IF

        // BƯỚC 3: Lấy các mặt hàng trong giỏ
        cartItems = tx.CartItem.findMany({ where: { cartId: lockedCart.id }, include: { variant: true } })
        IF cartItems.length == 0:
            THROW ApiError(422, "CART_EMPTY", "Giỏ hàng đang trống")
        END IF
        IF có dòng mà sản phẩm đã bị xoá HOẶC status != "active":
            THROW ApiError(409, "PRODUCT_UNAVAILABLE", ...)
        END IF

        // BƯỚC 4: Sắp xếp theo ID biến thể để triệt tiêu DEADLOCK (backend/utils/orderItems.ts)
        cartItems = inLockOrder(cartItems)

        // Kiểm tra trước khi giữ kho: tổng phải vừa cột INTEGER
        subtotal = SUM(item.variant.price * item.quantity)
        IF subtotal > MAX_DB_INT: THROW ApiError(422, "ORDER_TOO_LARGE", ...)

        orderLines = []

        // BƯỚC 5: Khấu trừ tồn kho
        FOR EACH item IN cartItems:
            // Giá bán lấy trực tiếp từ Database, tuyệt đối không tin giá Client gửi lên
            currentPrice = item.variant.price

            IF paymentMethod == "COD":
                // claimForSale (inventory.service.ts): trừ thẳng vào kho vật lý nếu đủ số lượng khả dụng
                updatedRows = tx.executeRaw(`
                    UPDATE "ProductVariant"
                    SET "stockQuantity" = "stockQuantity" - ${item.quantity}
                    WHERE "id" = ${item.variantId} 
                      AND ("stockQuantity" - "reservedQuantity") >= ${item.quantity}
                `)
                IF updatedRows == 0:
                    THROW ApiError(409, "OUT_OF_STOCK", "Sản phẩm \"" + item.variant.product.name + "\" không đủ hàng")
                END IF
            ELSE IF paymentMethod == "BANK_TRANSFER":
                // Tăng số lượng giữ chỗ tạm thời trong 24 giờ
                updatedRows = tx.executeRaw(`
                    UPDATE "ProductVariant"
                    SET "reservedQuantity" = "reservedQuantity" + ${item.quantity}
                    WHERE "id" = ${item.variantId} 
                      AND ("stockQuantity" - "reservedQuantity") >= ${item.quantity}
                `)
                IF updatedRows == 0:
                    THROW ApiError(409, "OUT_OF_STOCK", "Sản phẩm \"" + item.variant.product.name + "\" không đủ hàng")
                END IF
            END IF

            // Snapshot, không tham chiếu: sau này sản phẩm đổi tên / giá / bị xoá, đơn vẫn đúng
            orderLines.push({
                variantId: item.variantId,
                productName: item.variant.product.name,
                sku: item.variant.sku,
                unitPrice: currentPrice,
                quantity: item.quantity,
                lineTotal: currentPrice * item.quantity
            })
        END FOR

        // BƯỚC 6: Sinh mã đơn hàng và ghi nhận đơn hàng
        orderCode = generateOrderCode() // Ví dụ: NP-261118-A7K9X2
        expiresAt = (paymentMethod == "BANK_TRANSFER") ? NOW() + PAYMENT_WINDOW_HOURS (24h) : NULL
        initialStatus = (paymentMethod == "COD") ? "CONFIRMED" : "PENDING_PAYMENT"

        newOrder = tx.Order.create({
            data: {
                code: orderCode,
                userId: userId,
                brandSlug: brandSlug,
                orderStatus: initialStatus,
                paymentMethod: paymentMethod,
                paymentStatus: (paymentMethod == "COD") ? "UNPAID" : "PENDING",
                subtotal: subtotal,
                shippingFee: SHIPPING_FEE_NOT_CALCULATED,   // 0: chưa tính phí ship (chưa làm)
                grandTotal: subtotal + SHIPPING_FEE_NOT_CALCULATED,
                shippingAddress: shippingAddress,
                note: request.body.note || null,
                idempotencyKey: idempotencyKey,
                expiresAt: expiresAt,
                items: { create: orderLines }
            }
        })

        // BƯỚC 7: Ghi sổ cái kế toán kho nếu là đơn COD
        IF paymentMethod == "COD":
            FOR EACH line IN orderLines:
                // recordSale(tx, variantId, quantity, orderId): ghi dòng delta = -quantity, reason 'SALE'
                recordSale(tx, line.variantId, line.quantity, newOrder.id)
            END FOR
        END IF

        // BƯỚC 8: Dọn sạch giỏ hàng
        tx.CartItem.deleteMany({ where: { cartId: lockedCart.id } })

        RETURN { order: newOrder, replayed: false }
    })

    statusHttp = RESULT.replayed ? 200 : 201
    RETURN ApiResponse.send(statusHttp, RESULT.order)
END FUNCTION
```

---

## FLOW 5: KHÁCH TRA CỨU LỊCH SỬ ĐƠN HÀNG CỦA TÔI

### 1. Bối cảnh đời thực
Bạn đăng nhập vào ứng dụng và vào mục "Đơn hàng của tôi". Bạn chỉ được phép nhìn thấy danh sách đơn do chính bạn đã đặt. Bạn không bao giờ được phép nhìn thấy đơn hàng của người khác (dù có cố tình thay đổi mã đơn trên thanh địa chỉ trình duyệt).

### 2. Thách thức kỹ thuật: Phòng chống lỗ hổng BOLA (Broken Object Level Authorization)
Trong bảng xếp hạng Top 10 rủi ro bảo mật API của tổ chức OWASP, **BOLA (hay IDOR - Insecure Direct Object References)** luôn đứng ở vị trí số 1.
Lỗ hổng xảy ra khi lập trình viên chỉ viết:
```typescript
// NGUY HIỂM CHẾT NGƯỜI:
const order = await prisma.order.findUnique({ where: { code: req.params.code } });
```
Nếu viết như trên, một kẻ xấu chỉ cần đoán được mã đơn của người khác (mã thật có đuôi ngẫu nhiên 6 ký tự base-36, ví dụ `NP-261118-K3F9A2`, nên rất khó đoán — nhưng không được dựa vào điều đó) là có thể xem trộm toàn bộ họ tên, số điện thoại, địa chỉ nhà riêng và món hàng người khác đã mua!

### 3. Giải pháp kỹ thuật chuẩn xác
Mọi truy vấn xem chi tiết đơn hàng của khách BẮT BUỘC phải kèm cả 2 điều kiện:
```sql
WHERE "code" = req.params.code AND "userId" = req.user.id
```
- Danh sách "Đơn của tôi" (`listMyOrders`, `GET /api/v1/orders`): `WHERE "userId" = req.user.id AND "brandSlug" = req.brand.slug`, sắp xếp `createdAt DESC, id DESC`, phân trang `parsePagination(query, 10, 50)`.
- Trình duyệt gọi qua BFF: `GET /api/orders` và `GET /api/orders/[code]` (`frontend-petshop/app/api/orders/**`), token lấy từ cookie httpOnly.

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION getMyOrderDetail(orderCode, currentUserId):
    order = Database.Order.findFirst({
        where: {
            code: orderCode,
            userId: currentUserId // Chốt chặn bảo mật BOLA
        },
        include: { items: { include: { variant: { select: { product: { select: { id, slug } } } } } } }
    })

    IF order IS NULL:
        // Trả về 404 thay vì 403 để kẻ xấu không đoán được mã đơn có tồn tại hay không
        THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng")
    END IF

    // Mỗi dòng kèm product { id, slug } (cho nút "Viết đánh giá", ADR-027); null nếu biến thể đã bị xoá
    RETURN sendSuccess({ ...order, items })
END FUNCTION
```

---

## FLOW 6: KHÁCH HÀNG TỰ HỦY ĐƠN HÀNG

> [!WARNING]
> **(chưa làm)** Backend hiện **không có** route `POST /api/v1/orders/{code}/cancel` cho khách (`backend/routes/order.route.ts` chỉ có `POST /`, `GET /`, `GET /:code` cho khách). Đơn chỉ bị huỷ bởi **admin** (`PATCH /api/v1/orders/admin/:id/cancel` → `cancelOrder`, xem [Tập 05](./05-ADMIN-DON-HANG-VA-KHO.md)) hoặc bởi worker `releaseExpiredOrders` khi đơn chuyển khoản quá hạn 24h. Phần dưới đây là **thiết kế đề xuất**, chưa có trong code.

### 1. Bối cảnh đời thực
Sau khi đặt hàng xong, bạn đổi ý không muốn mua nữa.
- Bạn chỉ được quyền tự hủy khi nhân viên **chưa đóng gói hàng** (đơn còn ở trạng thái Chờ thanh toán hoặc Đã xác nhận).
- Nếu gói hàng đã giao cho anh shipper chạy ngoài đường rồi (`PROCESSING`), bạn không thể bấm hủy ngang xương trên ứng dụng được nữa mà phải gọi hotline để xử lý ngoại lệ.
- Khi hủy thành công: Nếu bạn chưa trả tiền (đang giữ chỗ), cửa hàng nhả tem giữ chỗ ra; nếu là đơn đã trừ kho, cửa hàng xếp món đồ trở lại kệ bán lẻ.

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor User as Khách Hàng
    participant API as Order Controller
    participant Inv as Inventory Service
    participant DB as PostgreSQL

    User->>API: POST /api/v1/orders/{code}/cancel
    Note over API: BẮT ĐẦU TRANSACTION
    API->>DB: 1. SELECT * FROM Order WHERE code = ... AND userId = ... FOR UPDATE
    Note over API: 2. Kiểm tra máy trạng thái:<br/>Chỉ cho phép hủy nếu status == PENDING_PAYMENT hoặc CONFIRMED
    
    API->>DB: 3. UPDATE Order SET orderStatus = 'CANCELLED' WHERE id = ...
    
    alt Nếu đơn đang giữ chỗ (PENDING_PAYMENT)
        loop Từng mặt hàng trong đơn
            API->>DB: UPDATE ProductVariant<br/>SET reservedQuantity = reservedQuantity - qty
        end
    else Nếu đơn COD đã trừ kho (CONFIRMED)
        loop Từng mặt hàng trong đơn
            API->>Inv: restockCancelled(variantId, qty, reason: 'CANCEL_RESTOCK')
            Inv->>DB: UPDATE ProductVariant SET stockQuantity = stockQuantity + qty
            Inv->>DB: INSERT INTO InventoryMovement (delta: +qty, reason: 'CANCEL_RESTOCK')
        end
    end
    Note over API: COMMIT TRANSACTION THÀNH CÔNG!
    API-->>User: HTTP 200 (Đơn hàng đã được hủy an toàn)
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION cancelMyOrder(orderCode, userId):
    TRANSACTION tx:
        // 1. Tìm và khóa đơn hàng của user
        order = tx.Order.findFirst({
            where: { code: orderCode, userId: userId },
            include: { items: true }
        })
        IF order IS NULL:
            THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng")
        END IF

        // 2. Kiểm tra ràng buộc Máy trạng thái (FSM)
        allowedStatusesToCancel = ["PENDING_PAYMENT", "CONFIRMED"]
        IF NOT allowedStatusesToCancel.contains(order.orderStatus):
            THROW ApiError(409, "ORDER_CANNOT_BE_CANCELLED", 
                "Đơn hàng đang ở trạng thái " + order.orderStatus + ", không thể tự hủy")
        END IF

        // 3. Chuyển trạng thái sang CANCELLED
        tx.Order.update({
            where: { id: order.id },
            data: { orderStatus: "CANCELLED", updatedAt: NOW() }
        })

        // 4. Hoàn trả tồn kho tương ứng
        IF order.orderStatus == "PENDING_PAYMENT":
            // Nhả hàng giữ chỗ
            FOR EACH item IN order.items:
                tx.executeRaw(`
                    UPDATE "ProductVariant"
                    SET "reservedQuantity" = "reservedQuantity" - ${item.quantity}
                    WHERE "id" = ${item.variantId}
                `)
            END FOR
        ELSE IF order.orderStatus == "CONFIRMED":
            // Trả lại hàng lên kệ vật lý và ghi sổ cái
            FOR EACH item IN order.items:
                tx.executeRaw(`
                    UPDATE "ProductVariant"
                    SET "stockQuantity" = "stockQuantity" + ${item.quantity}
                    WHERE "id" = ${item.variantId}
                `)
                tx.executeRaw(`
                    INSERT INTO "InventoryMovement"
                    ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "orderId", "userId")
                    SELECT gen_random_uuid(), v."id", v."sku", ${item.quantity}, v."stockQuantity", 'CANCEL_RESTOCK', ${order.id}, ${userId}
                    FROM "ProductVariant" v WHERE v."id" = ${item.variantId}
                `)
            END FOR
        END IF
    COMMIT tx

    RETURN ApiResponse.success({ message: "Đã hủy đơn hàng thành công" })
END FUNCTION
```

---
*Kết thúc Tập 01. Bạn đã nắm trọn vẹn trái tim của phân hệ Mua hàng & Quản lý tồn kho chống bán khống. Tiếp theo, hãy cùng khám phá phân hệ Bán hàng tư vấn & Thu thập khách hàng tiềm năng tại [**Tập 02: BÁN HÀNG TƯ VẤN & LEADS**](./02-TU-VAN-BAO-GIA-LEADS.md).*
