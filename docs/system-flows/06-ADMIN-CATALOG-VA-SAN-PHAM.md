# TẬP 06: QUẢN TRỊ DANH MỤC & SẢN PHẨM (ADMIN CATALOG MANAGEMENT)
## (Deep-Dive Flows 25 - 32: Xây Dựng & Vận Hành Danh Mục Hàng Hóa)

> **Phân hệ:** Admin Catalog, Categories, Products & Variants  
> **Các luồng đảm nhiệm:** Flow 25 $\rightarrow$ Flow 32  
> **Thành phần phụ trách chính:**  
> - `backend/services/categoryAdmin.service.ts`  
> - `backend/controllers/category.controller.ts`  
> - `backend/controllers/product.controller.ts`  
> - `backend/services/productAdmin.service.ts` & `backend/services/catalog.service.ts` (`lockProduct`, `refreshMinPrice`)  
> - `backend/services/productRelated.service.ts`  
> - `backend/utils/categoryTree.ts`  
> - Giao diện: `/admin/danh-muc`, `/admin/san-pham` — trình duyệt gọi `/api/admin/<path>` (route BFF `frontend-petshop/app/api/admin/[...path]/route.ts`), Next.js chuyển tiếp tới Express `/api/v1/<path>` kèm access token lấy từ cookie httpOnly (ADR-029). Sau khi lưu, admin gọi `revalidateStorefront([...])` (`frontend-petshop/lib/adminRevalidate.ts`) để storefront thấy thay đổi ngay (Flow 47).

---

## 📑 MỤC LỤC TẬP 06
1. [Flow 25: Quản trị cây danh mục đa tầng (In-Memory Tree, SEO 308 & Cycle Detection)](#flow-25-quản-trị-cây-danh-mục-đa-tầng)
2. [Flow 26: Quản trị thuộc tính lọc động theo danh mục](#flow-26-quản-trị-thuộc-tính-lọc-động-theo-danh-mục)
3. [Flow 27: Admin tạo sản phẩm mới & Biến thể (Atomic Creation & Số dư đầu kỳ OPENING)](#flow-27-admin-tạo-sản-phẩm-mới--biến-thể-atomic-creation)
4. [Flow 28: Admin cập nhật thông tin chung sản phẩm (Bảo tồn SEO Slug Redirect)](#flow-28-admin-cập-nhật-thông-tin-chung-sản-phẩm)
5. [Flow 29: Quản trị vòng đời biến thể sản phẩm (Khóa sản phẩm cha & Bất biến Biến thể cuối)](#flow-29-quản-trị-vòng-đời-biến-thể-sản-phẩm)
6. [Flow 30: Quản trị hình ảnh sản phẩm (Thứ tự hiển thị & Alt Text SEO)](#flow-30-quản-trị-hình-ảnh-sản-phẩm)
7. [Flow 31: Cấu hình sản phẩm "Thường mua kèm" (Upsell ProductRelated)](#flow-31-cấu-hình-sản-phẩm-thường-mua-kèm-upsell)
8. [Flow 32: Xóa vĩnh viễn sản phẩm (Cascade Cleanup)](#flow-32-xóa-vĩnh-viễn-sản-phẩm-cascade-cleanup)

---

## FLOW 25: QUẢN TRỊ CÂY DANH MỤC ĐA TẦNG

### 1. Bối cảnh đời thực: Cây phả hệ hàng hóa
Một cửa hàng thú cưng không thể để tất cả đồ đạc lộn xộn trong một đống.
Hàng hóa được phân chia theo cấu trúc hình cây (Cây danh mục):
```
Dành cho Chó (Tầng 1 - Root/Species)
└── Thức ăn cho chó (Tầng 2 - Group)
    ├── Hạt khô dinh dưỡng (Tầng 3 - Leaf)
    └── Pate & Thức ăn ướt (Tầng 3 - Leaf)
```
Nếu nhân viên quản trị lỡ tay:
- Chuyển "Dành cho Chó" làm con của "Hạt khô" $\rightarrow$ Tạo ra **Vòng lặp luẩn quẩn vô tận (Cycle loop)** khiến website treo cứng.
- Tạo ra 10 tầng danh mục con $\rightarrow$ Màn hình điện thoại của khách hàng không thể nào hiển thị nổi Menu.

### 2. Các chốt chặn nghiệp vụ thép (ADR-017)
1. **Giới hạn độ sâu tối đa 3 tầng (`MAX_CATEGORY_DEPTH = 3`):** Cây chỉ được phép sâu tối đa 3 cấp: Loài (`Species`) $\rightarrow$ Nhóm (`Group`) $\rightarrow$ Lá (`Leaf`).
2. **Chặn vòng lặp cha - con (`CATEGORY_CYCLE`):** Tuyệt đối không cho phép chuyển một danh mục vào làm con của chính nó hoặc con cháu của nó.
3. **Chặn xóa danh mục đang có dữ liệu (`CATEGORY_NOT_EMPTY`):** Nếu danh mục đang chứa sản phẩm, bài viết blog, ảnh gallery hoặc danh mục con $\rightarrow$ Từ chối xóa với lỗi HTTP 409. Admin phải dọn sạch đồ trước khi xóa ngăn kéo!
4. **Bảo tồn SEO URL 308:** Khi đổi `slug` danh mục, tự động tạo bản ghi vào `CategorySlugRedirect`. Slug mới không được trùng slug đang dùng **hoặc** slug cũ đang chuyển hướng của danh mục khác (409 `SLUG_TAKEN`). Trang `/danh-muc/<slug-cũ>` gọi `GET /api/v1/categories/resolve/:slug` rồi `permanentRedirect` (308).
5. **Mọi thay đổi cây chạy tuần tự:** `changeTree()` mở transaction, khóa dòng danh mục gốc của shop (`SELECT ... FOR NO KEY UPDATE`) rồi mới đọc lại cây, nên hai thao tác đồng thời kiểu "A vào dưới B" và "B vào dưới A" không thể cùng lọt qua kiểm tra vòng lặp.
6. **Sắp xếp anh em:** `PUT /api/v1/categories/reorder { parentId, ids }` (nút ↑↓ trong admin, không kéo-thả); danh sách không khớp các danh mục cùng cấp → 422 `REORDER_MISMATCH`.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên
    participant BE as CategoryAdmin Service
    participant Tree as CategoryTree Utils
    participant DB as PostgreSQL

    Admin->>BE: PATCH /api/v1/categories/{id} { parentId, slug }
    Note over BE: BẮT ĐẦU TRANSACTION (changeTree):<br/>khóa dòng danh mục gốc của shop
    BE->>DB: 1. Lấy toàn bộ cặp (id, parentId) vào RAM
    DB-->>BE: Mảng danh mục
    
    opt Nếu thay đổi parentId
        BE->>Tree: Kiểm tra: parentId mới có nằm trong cây con của {id} không?
        Note over Tree: Dùng BFS duyệt cây con
        alt Phát hiện vòng lặp (parentId nằm trong con cháu)
            BE-->>Admin: HTTP 409 CATEGORY_CYCLE ("Không thể chuyển vào con cháu của nó")
        end
        BE->>Tree: Tính toán: độ sâu mới có vượt quá 3 tầng không?
        alt Vượt quá 3 tầng
            BE-->>Admin: HTTP 409 CATEGORY_TOO_DEEP ("Tối đa 3 tầng danh mục")
        end
    end

    opt Nếu thay đổi slug
        BE->>DB: Kiểm tra slug mới chưa bị danh mục khác dùng (kể cả slug cũ đang redirect)
        BE->>DB: Ghi slug cũ vào CategorySlugRedirect (HTTP 308)
    end
    BE->>DB: UPDATE Category SET ... WHERE id = ...
    Note over BE: COMMIT TRANSACTION

    BE-->>Admin: HTTP 200 OK (Danh mục đã cập nhật thành công)
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION updateShopCategory(brandScope, categoryId, input):
  TRANSACTION tx:  // changeTree()
    // Khóa dòng danh mục gốc: các thao tác đổi cây của shop chạy lần lượt
    tx.queryRaw(`SELECT 1 FROM "Category" WHERE "id" = ${brandScope.rootId} FOR NO KEY UPDATE`)
    allCategories = tx.Category.findMany({ select: { id: true, parentId: true } })

    assertEditable(brandScope, categoryId) // Không cho sửa Danh mục gốc, danh mục ngoài shop → 404
    currentCategory = tx.Category.findUniqueOrThrow(categoryId)

    // 1. Kiểm tra logic nếu đổi Danh mục cha (parentId)
    IF input.parentId IS NOT NULL AND input.parentId != currentCategory.parentId:
        // Kiểm tra vòng lặp cha-con
        descendantIds = CategoryTreeUtils.categorySubtreeIds(allCategories, categoryId)
        IF descendantIds.contains(input.parentId):
            THROW ApiError(409, "CATEGORY_CYCLE", "Không thể chuyển danh mục vào chính nó hoặc con của nó")
        END IF

        // Kiểm tra chiều sâu tối đa 3 tầng
        newParentDepth = CategoryTreeUtils.categoryDepth(allCategories, input.parentId, brandScope.rootId)
        mySubtreeHeight = CategoryTreeUtils.subtreeHeight(allCategories, categoryId)
        IF (newParentDepth + 1 + mySubtreeHeight) > 3:
            THROW ApiError(409, "CATEGORY_TOO_DEEP", "Cây danh mục chỉ được sâu tối đa 3 tầng")
        END IF
    END IF

    // 2. Nếu đổi URL (slug): lưu vết chuyển hướng 308 trong cùng transaction
    IF input.slug IS NOT NULL AND input.slug != currentCategory.slug:
        assertSlugFree(tx, input.slug, categoryId) // 409 SLUG_TAKEN nếu đang dùng hoặc là URL cũ của danh mục khác
        // Quay lại đúng slug cũ của chính nó → bỏ redirect trỏ ngược
        tx.CategorySlugRedirect.deleteMany({ where: { oldSlug: input.slug, categoryId: categoryId } })
        tx.CategorySlugRedirect.create({
            data: { oldSlug: currentCategory.slug, categoryId: categoryId }
        })
    END IF

    updated = tx.Category.update({ where: { id: categoryId }, data: input })
  COMMIT tx
  RETURN ApiResponse.success(updated)
END FUNCTION
```

---

## FLOW 26: QUẢN TRỊ THUỘC TÍNH LỌC ĐỘNG THEO DANH MỤC

### 1. Bối cảnh đời thực
Mỗi loại sản phẩm có các đặc tính hoàn toàn khác nhau:
- Quần áo thú cưng: cần lọc theo **Kích cỡ (Size S, M, L)**, **Màu sắc**.
- Thức ăn hạt: cần lọc theo **Độ tuổi (Chó con, Chó trưởng thành)**, **Hương vị (Vị bò, Vị gà)**.
Nếu tạo các cột cứng `size`, `color`, `flavor` trong bảng Sản phẩm: Bảng sẽ có hàng trăm cột rỗng (NULL), cực kỳ lãng phí và khó mở rộng.

### 2. Thiết kế linh hoạt: định nghĩa ở bảng `CategoryAttribute`, giá trị ở JSON `Product.attributes`
Admin định nghĩa cấu hình thuộc tính gắn liền với từng Danh mục (`POST /api/v1/categories/{id}/attributes { attributeLabel, attributeType }`, xóa bằng `DELETE /api/v1/categories/{id}/attributes/{attributeId}`):
- Kiểu dữ liệu API đang nhận: `text`, `number` (`ATTRIBUTE_TYPES`). Kiểu `select` (danh sách lựa chọn) **(chưa làm)** — cột `options` có trong schema nhưng API chưa ghi.
- `attributeKey` tự sinh từ nhãn; trùng nhãn trong cùng danh mục → 409 `ATTRIBUTE_EXISTS`.
- Cột `isFilterable` (mặc định `true`) có trong schema nhưng chưa được code đọc — thanh lọc theo thuộc tính động **(chưa làm)**.
- Khi tạo / sửa sản phẩm thuộc danh mục đó, form admin (`AttributeFields`) tự động vẽ ra các ô nhập liệu tương ứng. Xóa định nghĩa không xóa giá trị đã lưu trong `product.attributes`.

---

## FLOW 27: ADMIN TẠO SẢN PHẨM MỚI & BIẾN THỂ (ATOMIC CREATION)

### 1. Bối cảnh đời thực
Chủ shop nhập một dòng sản phẩm mới: "Pate Monge cho mèo".
Sản phẩm này có 2 vị: "Vị Cá Ngừ" (giá 35.000đ, có 50 hộp) và "Vị Thịt Gà" (giá 32.000đ, có 40 hộp).
- Một sản phẩm không thể tồn tại "trên mây" nếu không có biến thể nào để bán.
- Số lượng 50 hộp và 40 hộp ban đầu này đến từ đâu? Hệ thống kế toán bắt buộc phải ghi nhận đây là **Số dư đầu kỳ (`OPENING`)** vào sổ cái kho ngay tại thời điểm tạo!

### 2. Bốn công việc nguyên tử trong 1 Transaction (`POST /api/v1/products`)
Trước transaction: danh mục phải thuộc shop (`assertCategoryInShop`), slug chưa ai dùng kể cả slug cũ đang redirect (`assertProductSlugFree` → 409 `SLUG_TAKEN`), SKU không trùng nhau trong request (422 `DUPLICATE_SKU`) và chưa có trong DB (409 `SKU_TAKEN`).
1. Tạo bản ghi `Product` cha.
2. Tạo danh sách các biến thể `ProductVariant` con (`createMany`).
3. **Ghi nhận bút toán mở kho (`recordOpening`):** Tự động chèn dòng `InventoryMovement` với `reason = 'OPENING'` cho từng biến thể.
4. **Tính toán giá thấp nhất (`refreshMinPrice`):** Một câu `UPDATE "Product" SET "minPrice" = (SELECT MIN(price) ...)` lấy giá biến thể rẻ nhất (ở đây là 32.000đ) lưu vào cột `minPrice` của sản phẩm cha để phục vụ việc sắp xếp giá siêu nhanh ngoài trang chủ!

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION createProductWithVariants(brandScope, input, adminUserId):
    assertCategoryInShop(brandScope, input.categoryId)
    assertProductSlugFree(input.slug)

    // Kiểm tra trùng lặp SKU
    skus = input.variants.map(v => v.sku)
    IF hasDuplicates(skus):
        THROW ApiError(422, "DUPLICATE_SKU", "Các biến thể không được trùng SKU với nhau")
    END IF
    IF Database.ProductVariant.findFirst({ where: { sku: IN(skus) } }):
        THROW ApiError(409, "SKU_TAKEN", "SKU đã tồn tại")
    END IF

    TRANSACTION tx:
        // 1. Tạo sản phẩm cha
        newProduct = tx.Product.create({
            data: {
                categoryId: input.categoryId,
                name: input.name,
                slug: input.slug,
                description: input.description,
                brand: input.brand,
                status: input.status || "DRAFT",
                searchName: toSearchText(input.name), // Chuẩn hóa tiếng Việt tìm kiếm
                attributes: input.attributes || {}
            }
        })

        // 2. Tạo danh sách biến thể
        tx.ProductVariant.createMany({
            data: input.variants.map(v => ({
                productId: newProduct.id,
                sku: v.sku,
                price: v.price,
                compareAtPrice: v.compareAtPrice,
                stockQuantity: v.stockQuantity || 0,
                variantAttributes: v.label ? { label: v.label } : {},
                variantKey: v.sku
            }))
        })

        // 3. Ghi sổ cái số dư đầu kỳ (OPENING) cho từng biến thể
        FOR EACH variant IN tx.ProductVariant.findMany({ where: { productId: newProduct.id } }):
            InventoryService.recordOpening(tx, variant.id, adminUserId) // InventoryMovement reason = 'OPENING', delta = stockQuantity
        END FOR

        // 4. Đồng bộ giá thấp nhất minPrice vào sản phẩm cha (refreshMinPrice)
        tx.executeRaw(`
            UPDATE "Product" p
            SET "minPrice" = (SELECT MIN(v."price") FROM "ProductVariant" v WHERE v."productId" = p."id")
            WHERE p."id" = ${newProduct.id}
        `)

        // 5. Lưu hình ảnh nếu có
        IF input.images.length > 0:
            tx.ProductImage.createMany({
                data: input.images.map((img, idx) => ({
                    productId: newProduct.id,
                    url: img.url,
                    altText: img.altText,
                    position: idx
                }))
            })
        END IF
    COMMIT tx

    RETURN ApiResponse.success(newProduct, 201)
END FUNCTION
```

---

## FLOW 28: ADMIN CẬP NHẬT THÔNG TIN CHUNG SẢN PHẨM

### 1. Bối cảnh & Thách thức
Admin vào sửa mô tả (soạn bằng Tiptap, vẫn lưu Markdown — ADR-024), bổ sung thành phần dinh dưỡng hoặc đổi tên sản phẩm.
- **Tách biệt an toàn:** `PATCH /api/v1/products/{id}` chỉ sửa thông tin chung (`updateProduct`), **không sửa giá và tồn kho**. Giá / nhãn biến thể đi qua `PATCH /api/v1/products/variants/{variantId}`; **tồn kho của biến thể đã có chỉ đổi qua sổ kho** `POST /api/v1/products/variants/{variantId}/stock-movements` (hộp thoại điều chỉnh kho, xem Tập 05).
- **Lưu cả form một lần:** Màn hình sửa sản phẩm gọi `PATCH /api/v1/products/{id}/with-variants` (`saveProductForm`): thông tin chung + giá / nhãn biến thể cũ + biến thể mới (kèm tồn đầu `OPENING`) trong **một transaction** có `lockProduct`, rồi `refreshMinPrice`. Lỗi giữa chừng thì không còn sản phẩm "lưu dở".
- **Đổi slug giữ SEO 308:** Nếu admin đổi URL sản phẩm, hệ thống lưu vết ngay vào `ProductSlugRedirect` (`changeProductSlug`, ADR-018). `/san-pham/<slug-cũ>` gọi `GET /api/v1/products/resolve/:slug` (chỉ trả slug cho sản phẩm đang bán) rồi `permanentRedirect` 308.

---

## FLOW 29: QUẢN TRỊ VÒNG ĐỜI BIẾN THỂ SẢN PHẨM

### 1. Bối cảnh đời thực: Thêm size mới & Xóa size cũ
- Shop nhập thêm hộp loại to 2kg: Admin bấm "Thêm biến thể mới".
- Shop ngừng kinh doanh gói nhỏ 500g: Admin bấm "Xóa biến thể".

### 2. Hai quy tắc kỹ thuật bất biến
1. **Khóa sản phẩm cha (`lockProduct`):**
   Mọi thao tác Thêm, Sửa giá, hoặc Xóa biến thể đều phải chạy câu lệnh khóa sản phẩm cha (`backend/services/catalog.service.ts`):
   ```sql
   SELECT 1 FROM "Product" WHERE "id" = productId FOR UPDATE;
   ```
   Để tránh trường hợp 2 nhân viên cùng bấm sửa giá hoặc xóa biến thể ở cùng 1 giây làm sai lệch con số `minPrice`.
2. **Quy tắc không bao giờ xóa biến thể cuối cùng (`LAST_VARIANT`):**
   Một sản phẩm đang bán phải có ít nhất 1 biến thể. Nếu sản phẩm chỉ còn đúng 1 biến thể duy nhất mà admin bấm Xóa (`DELETE /api/v1/products/variants/{variantId}`) $\rightarrow$ Hệ thống từ chối ngay: `400 LAST_VARIANT: "Không thể xóa biến thể duy nhất của sản phẩm. Một sản phẩm phải có ít nhất một biến thể."`.
3. **Không xóa biến thể đang được giữ hàng (`assertNothingHeld`):** Nếu biến thể còn `reservedQuantity > 0` cho đơn chờ chuyển khoản $\rightarrow$ `409 VARIANT_HAS_PENDING_ORDERS` (xác nhận / hủy đơn trước, hoặc chuyển sản phẩm sang Lưu trữ).

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION removeVariant(variantId):
    variant = Database.ProductVariant.findUniqueOrThrow(variantId)

    TRANSACTION tx:
        // 1. Khóa sản phẩm cha
        tx.queryRaw(`SELECT 1 FROM "Product" WHERE "id" = ${variant.productId} FOR UPDATE`)

        // 2. Kiểm tra số lượng biến thể còn lại
        count = tx.ProductVariant.count({ where: { productId: variant.productId } })
        IF count <= 1:
            THROW ApiError(400, "LAST_VARIANT", "Một sản phẩm phải có ít nhất một biến thể")
        END IF

        // 3. Không xóa khi đơn chờ chuyển khoản đang giữ hàng của biến thể này
        assertNothingHeld(tx, { productId: variant.productId, variantId }) // 409 VARIANT_HAS_PENDING_ORDERS

        // 4. Xóa biến thể
        tx.ProductVariant.delete({ where: { id: variantId } })

        // 5. Tính toán lại minPrice mới cho sản phẩm cha (refreshMinPrice: MIN(price) bằng một câu UPDATE)
        refreshMinPrice(tx, variant.productId)
    COMMIT tx

    RETURN ApiResponse.success({ message: "Đã xóa biến thể" })
END FUNCTION
```

---

## FLOW 30: QUẢN TRỊ HÌNH ẢNH SẢN PHẨM

### 1. Quy trình xử lý
1. Ảnh được thu nhỏ ngay trong trình duyệt (`frontend-petshop/lib/imageShrink.ts`, relay BFF chặn file > 4MB) rồi tải lên Cloudinary qua `POST /api/v1/uploads/image` (nhận về URL).
2. Gọi API `POST /api/v1/products/{id}/images` với URL vừa nhận. Link ảnh phải là `https://` hoặc file cũ `/uploads/...` (`isImageUrl`, ADR-034).
3. Ảnh mới luôn được xếp vào **vị trí cuối cùng (`position = last + 1`)** để không vô tình làm thay đổi ảnh bìa đại diện (Cover photo) đang hiển thị ngoài trang chủ. Không nhập `altText` thì mặc định lấy tên sản phẩm.
4. Admin đổi thứ tự bằng nút ↑↓ (không kéo-thả) — `PUT /api/v1/products/{id}/images/order` gửi cả danh sách id, ảnh đầu là ảnh bìa; danh sách lệch với ảnh hiện có → 422 `REORDER_MISMATCH`. Sửa `altText` (thẻ mô tả ảnh giúp Google hiểu nội dung ảnh để tăng điểm SEO hình ảnh) qua `PATCH /api/v1/products/images/{imageId}`.

---

## FLOW 31: CẤU HÌNH SẢN PHẨM "THƯỜNG MUA KÈM" (UPSELL)

### 1. Bối cảnh đời thực
Bạn xem món "Chuồng nuôi Hamster", ngay phía dưới có mục gợi ý: "Thường mua kèm: Mùn cưa lót chuồng, Bình nước gắn lồng, Thức ăn hạt dưa".
Đây là chiến lược Upsell/Cross-sell kích thích khách hàng mua trọn bộ giải pháp.

### 2. Thiết kế Batch Replace Transaction (ADR-026)
- Endpoint: `PUT /api/v1/products/{id}/related { ids }` (`setRelated`), ô "Thường mua kèm" trong trang sửa sản phẩm (`RelatedPicker`, lưu ngay).
- Giới hạn tối đa: Chọn tối đa 4 sản phẩm liên quan (`MAX_RELATED = 4`). Liên kết **một chiều**: A gợi ý B chỉ hiện trên trang A.
- Kiểm tra tính hợp lệ: Các sản phẩm gợi ý bắt buộc phải thuộc cây danh mục của cùng shop (`categoryId IN scope.shopIds`), không gợi ý sản phẩm của shop khác.
- Lưu trữ: Chạy Transaction xóa sạch danh sách cũ và tạo lại danh sách mới theo đúng thứ tự ưu tiên `position` (0, 1, 2, 3).
- Trang public chỉ hiện sản phẩm đang bán (`publicRelated`); khách tick chọn rồi thêm từng món vào giỏ, giá là giá thật từng món (không có combo giảm giá).

---

## FLOW 32: XÓA VĨNH VIỄN SẢN PHẨM (CASCADE CLEANUP)

### 1. Bối cảnh & Thách thức
Khi chủ shop quyết định xóa bỏ hoàn toàn một sản phẩm ra khỏi hệ thống.
Nếu chỉ xóa dòng trong bảng `Product`, các hình ảnh `ProductImage` và biến thể `ProductVariant` sẽ trở thành "dữ liệu mồ côi" (Orphaned records) nằm rác trong Database.

### 2. Giải pháp Transaction có khóa (`DELETE /api/v1/products/{id}`)
Thực hiện dọn dẹp theo thứ tự chuẩn xác:
```typescript
await prisma.$transaction(async (tx) => {
    await lockProduct(tx, id);
    await assertNothingHeld(tx, { productId: id }); // 409 VARIANT_HAS_PENDING_ORDERS nếu đơn chờ chuyển khoản còn giữ hàng
    await tx.productImage.deleteMany({ where: { productId: id } });
    await tx.productVariant.deleteMany({ where: { productId: id } });
    await tx.product.delete({ where: { id } });
});
```
Các bảng còn lại tự dọn bằng khóa ngoại: `ProductSlugRedirect`, `ProductRelated`, `ProductReview` (`onDelete: Cascade`); dòng `OrderItem` và `InventoryMovement` của đơn cũ chỉ bị đặt `variantId = NULL` (`SetNull`) — đơn hàng vẫn giữ ảnh chụp tên / giá lúc mua.

---
*Kết thúc Tập 06. Bạn đã nắm trọn vẹn nghiệp vụ tổ chức cây danh mục và catalog sản phẩm. Tiếp theo, hãy cùng bước sang phân hệ chăm sóc khách hàng và kiểm duyệt tại [**Tập 07: QUẢN TRỊ CRM & KHÁCH HÀNG**](./07-ADMIN-CRM-VA-TU-VAN.md).*
