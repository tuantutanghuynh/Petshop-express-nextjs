# Pseudo-Code Chi Tiết: Flow 1 - Tìm Kiếm & Lọc Danh Mục Sản Phẩm (Search & Catalog Filtering)

> **Mã luồng:** `FLOW-01`  
> **Dự án:** Woofle & Meowcaron (Next.js 16 App Router + Express 5 + PostgreSQL 15 / Prisma 7.9.1)  
> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
> **Tài liệu liên quan:** `ADR-009`, `ADR-011`, `ADR-012`, `ADR-016`, `ADR-018`  
> **Tệp mã nguồn chính:**  
> - Frontend: `frontend-petshop/app/san-pham/page.tsx`, `frontend-petshop/app/danh-muc/[slug]/page.tsx`, `frontend-petshop/app/tim-kiem/page.tsx`, `frontend-petshop/lib/catalogParams.ts`, `frontend-petshop/lib/pagination.ts`, `frontend-petshop/services/catalog.ts` (gọi API qua `apiFetch` trong `lib/apiClient.ts`)  
> - Backend: `backend/routes/product.route.ts`, `backend/controllers/product.controller.ts:list`, `backend/services/categoryScope.service.ts`, `backend/services/catalog.service.ts` (`lockProduct`, `refreshMinPrice`), `backend/utils/searchText.ts`, `backend/utils/pagination.ts`

---

## Mục Lục
1. [Sơ Đồ Kiến Trúc Luồng Dữ Liệu](#1-sơ-đồ-kiến-trúc-luồng-dữ-liệu)
2. [Tầng 1: Frontend Server Component & Xử Lý URL SearchParams](#2-tầng-1-frontend-server-component--xử-lý-url-searchparams)
3. [Tầng 2: Express Route Validation & Chống DoS / Injection](#3-tầng-2-express-route-validation--chống-dos--injection)
4. [Tầng 3: Chuẩn Hóa Tiếng Việt Không Dấu & Escape LIKE](#4-tầng-3-chuẩn-hóa-tiếng-việt-không-dấu--escape-like)
5. [Tầng 4: Mở Rộng Cây Danh Mục Cha - Con (Recursive Subtree Scope)](#5-tầng-4-mở-rộng-cây-danh-mục-cha---con-recursive-subtree-scope)
6. [Tầng 5: Sắp Xếp Dựa Trên Cột Dẫn Xuất Giá Thấp Nhất (`minPrice`)](#6-tầng-5-sắp-xếp-dựa-trên-cột-dẫn-xuất-giá-thấp-nhất-minprice)
7. [Tầng 6: Phân Trang Chống Lỗi Âm (`parsePagination`)](#7-tầng-6-phân-trang-chống-lỗi-âm-parsepagination)
8. [Tầng 7: Thực Thi Truy Vấn Song Song Tại PostgreSQL](#8-tầng-7-thực-thi-truy-vấn-song-song-tại-postgresql)
9. [Toàn Bộ Luồng Tổng Hợp (End-to-End Master Pseudo-Code)](#9-toàn-bộ-luồng-tổng-hợp-end-to-end-master-pseudo-code)
10. [Chiến Lược Tối Ưu Hóa Index & Phòng Vệ Bảo Mật](#10-chiến-lược-tối-ưu-hóa-index--phòng-vệ-bảo-mật)

---

## 1. Sơ Đồ Kiến Trúc Luồng Dữ Liệu

```
[ NGƯỜI DÙNG ]
    │  Nhập "pate meo", chọn danh mục "Chó", chọn sắp xếp "Giá tăng dần", Trang 2
    ▼
[ BROWSER URL ]  ───>  /tim-kiem?q=pate+meo&danh-muc=cho&sort=price&page=2
    │
    ▼
[ NEXT.JS 16 (App Router Server Component) ]
    │  - Bóc tách & Chuẩn hóa SearchParams (lib/catalogParams.ts, lib/pagination.ts)
    │  - Thẻ Robots: /tim-kiem luôn noindex, follow; /danh-muc, /san-pham noindex khi lọc / trang 2+
    │  - Gọi API qua services/catalog.ts → apiFetch (cache revalidate, tag 'products')
    │    luôn gửi categorySlug (danh mục chọn, hoặc gốc shop BRAND_SLUG) + pageSize=24
    ▼
[ EXPRESS 5 API - GET /api/v1/products ]
    │
    ├─► 1. VALIDATION: q là 1 chuỗi ≤ 100 ký tự và ≥ 2 ký tự sau toSearchText, whitelist sort, brand 1-100 ký tự
    │
    ├─► 2. TÌM KIẾM KHÔNG DẤU: toSearchText("pate meo") -> "pate meo"
    │      Escape ký tự đặc biệt LIKE SQL: escapeLike() -> chống `%` và `_`
    │
    ├─► 3. CÂY DANH MỤC ĐA TẦNG: categoryScopeIds("cho")
    │      Đệ quy tìm tất cả danh mục con: ["id-cho", "id-hat-cho", "id-pate-cho", ...]
    │
    ├─► 4. SẮP XẾP GIÁ NHANH: productOrderBy("price")
    │      Dùng cột tính sẵn Product.minPrice (tránh quét JOIN bảng biến thể)
    │
    ├─► 5. PHÂN TRANG AN TOÀN: parsePagination()
    │      page = 2, take = 24 (pageSize do Next gửi; mặc định 12, trần 50), skip = 24
    │
    ▼
[ POSTGRESQL ENGINE ]
    │  Chạy song song:
    │  - SELECT products ... WHERE ... ORDER BY minPrice ASC, id ASC LIMIT 24 OFFSET 24
    │  - SELECT COUNT(*) FROM Product WHERE ...
    ▼
[ KẾT QUẢ JSON ] ───> Render ProductGrid + SortLinks + Pagination (+ Breadcrumb ở /danh-muc)
```

---

## 2. Tầng 1: Frontend Server Component & Xử Lý URL SearchParams

### Trách nhiệm:
Bóc tách query string từ URL người dùng, ngăn chặn các tham số rác, thiết lập thẻ SEO chuẩn (tránh trùng lặp nội dung duplicate content) và gọi dữ liệu.

```python
FUNCTION RenderSearchOrCategoryPage(searchParams):
    # /tim-kiem đọc: q, danh-muc, sort, page
    # /danh-muc/[slug] đọc: slug (path), thuong-hieu, sort, page   |   /san-pham đọc: sort, page
    INPUT: raw_q, raw_category, raw_brand, raw_sort, raw_page

    # --- 1. CHUẨN HÓA THAM SỐ TỪ URL (lib/catalogParams.ts, lib/pagination.ts) ---
    # Mảng ("?q=a&q=b") bị coi là không hợp lệ, không lấy phần tử đầu
    q = parseSearchQuery(raw_q)               # trim + gộp khoảng trắng; null nếu không đủ 2-100 ký tự
    categorySlug = parseCategoryParam(raw_category)  # undefined nếu rỗng; null nếu sai mẫu [a-z0-9-]{1,80}
    brand = parseBrandParam(raw_brand)        # ?thuong-hieu=, 1-100 ký tự sau trim
    sort = parseSortParam(raw_sort)           # Whitelist '-createdAt' | 'price' | '-price'; thiếu = '-createdAt'
                                              # "?sort=-createdAt" ghi rõ mặc định -> null (mỗi trạng thái list 1 URL)
    page = parsePageParam(raw_page)           # Chuỗi số nguyên 1..MAX_PAGE (10.000), thiếu = 1

    NẾU sort == null HOẶC page == null HOẶC categorySlug == null HOẶC brand == null:
        TRẢ VỀ HTTP 404 (notFound)

    # --- 2a. /tim-kiem: danh-muc phải thuộc cây danh mục của shop ---
    NẾU categorySlug ĐƯỢC CHỈ ĐỊNH VÀ KHÔNG CÓ trong getShopCategories():
        TRẢ VỀ HTTP 404          # trang tìm kiếm không chuyển hướng slug cũ

    # --- 2b. /danh-muc/[slug]: CHUYỂN HƯỚNG SEO 308 NẾU DANH MỤC BỊ ĐỔI TÊN (ADR-017) ---
    category = getShopCategory(slug)          # chỉ danh mục trong cây của shop
    NẾU KHÔNG TÌM THẤY category:
        # GET /api/v1/categories/resolve/:slug (bảng slug cũ -> slug hiện tại)
        currentSlug = resolveCategorySlug(slug)
        NẾU CÓ currentSlug VÀ các tham số hợp lệ:
            permanentRedirect (308) tới listHref(categoryPath(currentSlug), { brand, sort, page })
        NGƯỢC LẠI:
            TRẢ VỀ HTTP 404

    # --- 3. BẢO VỆ CHỈ MỤC SEO (ROBOTS TAG) ---
    # /tim-kiem: LUÔN { index: False, follow: True } và bị Disallow trong robots.txt (lib/seo/robots.ts)
    # /danh-muc/[slug], /san-pham:
    NẾU page > 1 HOẶC sort != DEFAULT_SORT HOẶC brand:
        metadata.robots = { index: False, follow: True }
    # canonical: có sort/brand -> trang danh mục gốc; chỉ có page -> tự canonical (listHref(path, { page }))

    # --- 4. GỌI API BACKEND (services/catalog.ts -> listProducts -> apiFetch) ---
    result = API.get("/api/v1/products", {
        categorySlug: categorySlug ?? BRAND_SLUG,   # gốc shop = toàn bộ sản phẩm của shop
        q: q,                                       # chỉ /tim-kiem, và chỉ gọi API khi q != null
        brand: brand,                               # chỉ /danh-muc
        sort: sort (bỏ qua nếu là mặc định),
        page: page,
        pageSize: CATEGORY_PAGE_SIZE                # 24
    })
    # Lỗi CATEGORY_NOT_FOUND từ backend -> trang rỗng { products: [], total: 0 }

    totalPages = pageCount(result.total, 24)        # tối thiểu 1
    /tim-kiem:   NẾU result.total > 0 VÀ page > totalPages: TRẢ VỀ HTTP 404
    /danh-muc:   NẾU page > totalPages: TRẢ VỀ HTTP 404 (trang 1 của danh mục rỗng vẫn hiện EmptyState)

    RENDER Giao diện:
        - Breadcrumb + JSON-LD BreadcrumbList (chỉ /danh-muc)
        - SearchForm (chỉ /tim-kiem; gõ < 2 ký tự -> "Nhập ít nhất 2 ký tự để tìm.")
        - SortLinks (khi có > 1 sản phẩm)
        - Danh sách ProductGrid (hoặc EmptyState nếu 0 kết quả)
        - Thanh phân trang Pagination
```

---

## 3. Tầng 2: Express Route Validation & Chống DoS / Injection

### Trách nhiệm:
Kiểm tra tính hợp lệ của request trước khi chạm vào Controller; Express 5 bảo vệ `req.query` ở chế độ read-only.

```python
FUNCTION validateProductListQuery(request):
    # Ràng buộc từ khóa tìm kiếm `q`
    NẾU request.query.q TỒN TẠI:
        KIỂM TRA q phải là 1 chuỗi (string), không phải mảng
        KIỂM TRA độ dài chuỗi gốc: length(q) <= 100
        # Nếu nhập toàn dấu cách "   " -> toSearchText(q).length < 2 -> TỪ CHỐI
        NẾU toSearchText(request.query.q).length < 2:
            TRẢ VỀ LỖI 422 ("Từ khoá tìm kiếm phải có từ 2 đến 100 ký tự")

    # Ràng buộc kiểu sắp xếp `sort` (Whitelist hoàn toàn)
    NẾU request.query.sort TỒN TẠI:
        HỢP_LỆ = ['-createdAt', 'price', '-price']
        NẾU request.query.sort KHÔNG NẰM TRONG HỢP_LỆ:
            TRẢ VỀ LỖI 422 ("Kiểu sắp xếp không hợp lệ")

    # Ràng buộc thương hiệu `brand`
    NẾU request.query.brand TỒN TẠI:
        KIỂM TRA độ dài: 1 <= length(trim(brand)) <= 100

    CHO PHÉP ĐI TIẾP VÀO CONTROLLER
```

---

## 4. Tầng 3: Chuẩn Hóa Tiếng Việt Không Dấu & Escape LIKE

### Trách nhiệm:
Khách hàng gõ tiếng Việt thường không dấu ("pate meo"), có dấu ("pate mèo"), hoặc lẫn lộn chữ hoa/thường ("PATE Meo"). Cả hai bên (từ khóa và tên sản phẩm trong DB) đều được chuyển về dạng chuẩn tắc (canonical representation) để so sánh khớp 100%.

```python
FUNCTION toSearchText(inputString):
    """
    Chuyển đổi chuỗi tiếng Việt có dấu thành chuỗi không dấu, chữ thường, chuẩn hóa khoảng trắng.
    Ví dụ: '  Pâté MÈO Đẹp   ' -> 'pate meo dep'
    """
    # 1. Tách các ký tự tổ hợp Unicode (Canonical Decomposition)
    decomposed = inputString.normalize("NFD")

    # 2. Xóa bỏ toàn bộ các dấu thanh/dấu phụ (Unicode Combining Diacritical Marks)
    withoutAccents = regexReplace(decomposed, pattern=r"\p{M}", replacement="")

    # 3. Ký tự 'đ'/'Đ' trong tiếng Việt không phải là combining mark nên phải thay thế thủ công
    withoutD = regexReplace(withoutAccents, pattern=r"[đĐ]", replacement="d")

    # 4. Chuyển toàn bộ về chữ thường
    lowercased = withoutD.toLowerCase()

    # 5. Gộp nhiều khoảng trắng liên tiếp thành 1 dấu cách đơn và cắt khoảng trắng đầu/cuối
    normalized = regexReplace(lowercased, pattern=r"\s+", replacement=" ").trim()

    TRẢ VỀ normalized


FUNCTION escapeLike(rawSearchText):
    """
    Chống lỗi SQL LIKE Wildcard Injection trong Prisma/PostgreSQL.
    Mặc định '%' khớp mọi chuỗi, '_' khớp ký tự bất kỳ. Cần thêm escape ký tự '\'.
    """
    # Thay thế '\' thành '\\', '%' thành '\%', '_' thành '\_'
    TRẢ VỀ regexReplace(rawSearchText, pattern=r"[\\%_]", replacement=r"\$0")
```

---

## 5. Tầng 4: Mở Rộng Cây Danh Mục Cha - Con (Recursive Subtree Scope)

### Trách nhiệm:
Trong thương mại điện tử, danh mục được thiết kế theo cấu trúc cây (Tree Hierarchy).
- Khi khách xem danh mục cha **"Chó"**, hệ thống **phải hiển thị toàn bộ** sản phẩm nằm trong: "Chó" $\rightarrow$ "Thức ăn cho chó" $\rightarrow$ "Hạt khô cho chó", "Pate cho chó", v.v.
- Hệ thống tải toàn bộ cây danh mục vào RAM (do cây danh mục nhỏ, chỉ vài chục node) và đệ quy tìm ID để chỉ tốn **1 lần gọi Database**.

```python
FUNCTION categoryScopeIds(categorySlug):
    # 1. Tải toàn bộ cây danh mục (chỉ lấy id, slug, parentId để siêu nhẹ)
    allCategories = DB.Category.findMany(select: ["id", "slug", "parentId"])

    # 2. Tìm danh mục mục tiêu theo slug
    targetCategory = allCategories.find(c => c.slug == categorySlug)
    NẾU KHÔNG CÓ targetCategory:
        TRẢ VỀ LỖI 404 ("CATEGORY_NOT_FOUND")

    # 3. Đệ quy thu thập ID của danh mục này và TẤT CẢ các danh mục con cháu
    FUNCTION collectSubtreeIds(categoriesList, rootId):
        collectedIds = [rootId]
        children = categoriesList.filter(c => c.parentId == rootId)
        CHO MỖI child TRONG children:
            # Gọi đệ quy cho từng nhánh con
            collectedIds = collectedIds + collectSubtreeIds(categoriesList, child.id)
        TRẢ VỀ collectedIds

    matchingCategoryIds = collectSubtreeIds(allCategories, targetCategory.id)

    TRẢ VỀ matchingCategoryIds
    # Kết quả trả về: ["id-cho", "id-thuc-an-cho", "id-pate-cho", "id-hat-cho", ...]
```

---

## 6. Tầng 5: Sắp Xếp Dựa Trên Cột Dẫn Xuất Giá Thấp Nhất (`minPrice`)

### Trách nhiệm:
Một sản phẩm có nhiều biến thể (ví dụ: Gói 500g giá 50.000đ, Gói 2kg giá 180.000đ).
- **Vấn đề hiệu năng:** Nếu mỗi lần sắp xếp theo giá đều phải chạy câu lệnh `JOIN ProductVariant` và `MIN(price)` trên toàn bộ bảng, cơ sở dữ liệu sẽ bị quá tải (N+1 và table scan).
- **Giải pháp của dự án (ADR-011):** Bảng `Product` lưu sẵn một cột tính trước `minPrice`. Mỗi khi admin thêm/sửa/xóa biến thể, hệ thống gọi `lockProduct()` (`SELECT ... FOR UPDATE` trên dòng `Product`) rồi `refreshMinPrice()` trong cùng transaction (`backend/services/catalog.service.ts`), để hai admin sửa giá cùng lúc không ghi đè `MIN()` của nhau. Khi khách lọc sắp xếp, chỉ cần sắp xếp trên cột `minPrice` này kèm index.

```python
FUNCTION productOrderBy(sortParam):
    """
    Sinh mệnh đề ORDER BY cho Prisma.
    Luôn luôn thêm tie-breaker là `id` để đảm bảo kết quả phân trang có tính xác định (Deterministic),
    tránh hiện tượng cùng 1 sản phẩm xuất hiện ở cả Trang 1 và Trang 2.
    """
    SWITCH (sortParam):
        CASE 'price':
            # Giá tăng dần: Sản phẩm rẻ nhất lên đầu; sản phẩm chưa có giá đẩy xuống cuối
            TRẢ VỀ [
                { minPrice: { sort: 'asc', nulls: 'last' } },
                { id: 'asc' }
            ]

        CASE '-price':
            # Giá giảm dần: Sản phẩm đắt nhất lên đầu; sản phẩm chưa có giá đẩy xuống cuối
            TRẢ VỀ [
                { minPrice: { sort: 'desc', nulls: 'last' } },
                { id: 'desc' }
            ]

        DEFAULT ('-createdAt'):
            # Mới nhất: Sản phẩm mới đăng lên đầu
            TRẢ VỀ [
                { createdAt: 'desc' },
                { id: 'desc' }
            ]
```

---

## 7. Tầng 6: Phân Trang Chống Lỗi Âm (`parsePagination`)

### Trách nhiệm:
Bảo vệ backend trước các request cố tình gửi `page=-1` hoặc `pageSize=1000000` làm tràn RAM hoặc đảo chiều truy vấn Prisma.

```python
FUNCTION parsePagination(query, defaultPageSize=12, maxPageSize=50):
    INPUT: query.page, query.pageSize

    # 1. Chuẩn hóa số trang (page) — chỉ nhận chuỗi (positiveInt)
    rawPage = Number(query.page) NẾU query.page là string NGƯỢC LẠI NaN
    NẾU rawPage là số nguyên VÀ rawPage >= 1:
        page = rawPage
    NGƯỢC LẠI:
        page = 1 # Mặc định về trang 1

    # 2. Chuẩn hóa kích thước trang (take / limit)
    rawPageSize = Number(query.pageSize) NẾU query.pageSize là string NGƯỢC LẠI NaN
    NẾU rawPageSize là số nguyên VÀ rawPageSize >= 1:
        validSize = rawPageSize
    NGƯỢC LẠI:
        validSize = defaultPageSize

    # Giới hạn trần tối đa không vượt quá maxPageSize (50)
    take = Math.min(validSize, maxPageSize)

    # 3. Tính toán vị trí bỏ qua (skip / offset)
    skip = (page - 1) * take

    TRẢ VỀ { page: page, take: take, skip: skip }
```

---

## 8. Tầng 7: Thực Thi Truy Vấn Song Song Tại PostgreSQL

### Trách nhiệm:
Chạy đồng thời lệnh lấy dữ liệu trang hiện tại (`findMany`) và đếm tổng số kết quả (`count`) bằng `Promise.all` để giảm một nửa thời gian chờ (I/O latency).

```python
FUNCTION executeDatabaseQuery(whereConditions, orderConditions, skip, take):
    # Khởi chạy 2 Promise song song trong PostgreSQL connection pool
    [items, totalCount] = CHẠY_SONG_SONG (
        # LỆNH 1: Lấy danh sách sản phẩm thuộc trang hiện tại
        DB.Product.findMany({
            where: whereConditions,
            orderBy: orderConditions,
            include: {
                category: True,
                images: { orderBy: { position: 'asc' } },
                variants: { orderBy: { price: 'asc' } }
            },
            skip: skip,
            take: take
        }),

        # LỆNH 2: Đếm tổng số sản phẩm khớp bộ lọc (để vẽ thanh phân trang)
        DB.Product.count({
            where: whereConditions
        })
    )

    TRẢ VỀ { items, totalCount }
```

---

## 9. Toàn Bộ Luồng Tổng Hợp (End-to-End Master Pseudo-Code)

Đây là toàn bộ logic thực thi hoàn chỉnh bên trong controller [`product.controller.ts:list`](../../backend/controllers/product.controller.ts):

```python
FUNCTION handlePublicProductList(request, response):
    """
    Điểm tiếp nhận HTTP GET /api/v1/products
    """
    BẮT ĐẦU:
        # BƯỚC 1: ĐỌC VÀ PHÂN TRANG THAM SỐ
        { categorySlug, q, sort, brand } = request.query   # storefront luôn gửi categorySlug (BRAND_SLUG nếu không chọn)
        { page, take, skip } = parsePagination(request.query, defaultPageSize=12, maxPageSize=50)

        # BƯỚC 2: KHỞI TẠO ĐIỀU KIỆN LỌC (WHERE CLAUSE)
        # Bất biến an toàn: Khách công khai CHỈ ĐƯỢC THẤY sản phẩm ACTIVE
        whereClause = {
            status: "active"
        }

        # BƯỚC 3: XỬ LÝ TÌM KIẾM THEO TỪ KHÓA KHÔNG DẤU (NẾU CÓ)
        NẾU q CÓ GIÁ TRỊ VÀ LÀ CHUỖI:
            searchNormalized = toSearchText(q)           # "Pate Mèo" -> "pate meo"
            searchEscaped = escapeLike(searchNormalized) # Chống injection ký tự % _ \
            
            # So khớp trên cột dẫn xuất searchName
            whereClause.searchName = {
                contains: searchEscaped
            }

        # BƯỚC 4: XỬ LÝ LỌC THEO THƯƠNG HIỆU (NẾU CÓ)
        NẾU brand CÓ GIÁ TRỊ VÀ LÀ CHUỖI:
            # So khớp không phân biệt chữ hoa thường (Case-insensitive)
            whereClause.brand = {
                equals: brand.trim(),
                mode: "insensitive"
            }

        # BƯỚC 5: XỬ LÝ LỌC CÂY DANH MỤC CHA - CON (NẾU CÓ)
        NẾU categorySlug CÓ GIÁ TRỊ VÀ LÀ CHUỖI:
            # Lấy toàn bộ ID của danh mục này và các danh mục con cháu của nó
            descendantCategoryIds = AWAIT categoryScopeIds(categorySlug)
            
            # Điều kiện SQL: WHERE "categoryId" IN ('id-1', 'id-2', 'id-3', ...)
            whereClause.categoryId = {
                in: descendantCategoryIds
            }

        # BƯỚC 6: XÁC ĐỊNH THỨ TỰ SẮP XẾP (ORDER BY)
        sortKey = sort NẾU HỢP LỆ NGƯỢC LẠI '-createdAt'
        orderByClause = productOrderBy(sortKey)

        # BƯỚC 7: THỰC THI TRUY VẤN SONG SONG TẠI CƠ SỞ DỮ LIỆU
        [productList, totalRecords] = CHẠY_ĐỒNG_THỜI (
            DB.Product.findMany(
                where: whereClause,
                orderBy: orderByClause,
                include: {
                    category: True,
                    images: { orderBy: { position: 'asc' } },
                    variants: { orderBy: { price: 'asc' } }
                },
                skip: skip,
                take: take
            ),
            DB.Product.count(where: whereClause)
        )

        # BƯỚC 8: TRẢ VỀ PHẢN HỒI ENVELOPE CHUẨN
        sendSuccess(response, data = productList, meta = {
            page: page,
            pageSize: take,
            total: totalRecords
        })
    KẾT THÚC
```

---

## 10. Chiến Lược Tối Ưu Hóa Index & Phòng Vệ Bảo Mật

### 10.1. Tận dụng tối đa Composite Index của PostgreSQL
Trong `backend/prisma/schema.prisma`, bảng `Product` được định nghĩa sẵn 3 index chiến lược phục vụ trực tiếp cho Flow này:

1. **`@@index([status, createdAt, id])`**:
   - Tối ưu cho chế độ xem mặc định: `WHERE status = 'active' ORDER BY createdAt DESC, id DESC`.
   - Engine chỉ cần quét index xuôi từ trên xuống (Index Scan), không cần tốn chi phí Disk Sort.
2. **`@@index([status, minPrice, id])`**:
   - Tối ưu cho chế độ lọc giá tăng/giảm: `WHERE status = 'active' ORDER BY minPrice ASC/DESC, id`.
   - Nhờ cột `minPrice` được tính toán sẵn từ trước, không cần join bảng `ProductVariant`.
3. **`@@index([categoryId])`**:
   - Tối ưu cho mệnh đề `WHERE categoryId IN (...)`.

### 10.2. Các cơ chế phòng vệ bảo mật tích hợp
* **Chống ReDoS & Buffer Exhaustion:** Giới hạn độ dài từ khóa $2 \le \text{length}(q) \le 100$. Ngăn chặn chuỗi tìm kiếm dài bất thường gây treo Event Loop của Node.js.
* **Chống SQL Wildcard Injection:** Hàm `escapeLike` ngăn kẻ tấn công gửi từ khóa `%%%%%` khiến database phải thực hiện full-table regex match.
* **Chống rò rỉ sản phẩm ẩn:** Luôn ép cứng điều kiện `{ status: 'active' }` ngay tại controller công khai, đảm bảo dù client có can thiệp query params cũng không bao giờ xem được sản phẩm nháp (`draft`) hay lưu trữ (`archived`).
* **Bảo vệ chỉ mục tìm kiếm (SEO Canonical):** Ở `/danh-muc/[slug]` và `/san-pham`, Next.js đặt `robots: { index: false, follow: true }` khi có `sort`, `thuong-hieu` hoặc `page > 1`; trang có `sort`/`thuong-hieu` canonical về trang gốc, trang 2+ thứ tự mặc định tự canonical. `/tim-kiem` luôn `noindex, follow` và bị chặn trong `robots.txt` (`PRIVATE_PATHS` trong `frontend-petshop/lib/seo/robots.ts`). Googlebot vẫn đi theo link tới từng sản phẩm mà không bị loãng xếp hạng.
