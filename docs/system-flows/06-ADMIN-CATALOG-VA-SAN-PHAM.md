# TẬP 06: QUẢN TRỊ DANH MỤC & SẢN PHẨM (ADMIN CATALOG MANAGEMENT)
## (Deep-Dive Flows 25 - 32: Xây Dựng & Vận Hành Danh Mục Hàng Hóa)

> **Phân hệ:** Admin Catalog, Categories, Products & Variants  
> **Các luồng đảm nhiệm:** Flow 25 $\rightarrow$ Flow 32  
> **Thành phần phụ trách chính:**  
> - `backend/services/categoryAdmin.service.ts`  
> - `backend/controllers/category.controller.ts`  
> - `backend/controllers/product.controller.ts`  
> - `backend/services/productRelated.service.ts`  
> - `backend/utils/categoryTree.ts`

---

## 📑 MỤC LỤC TẬP 06
1. [Flow 25: Quản trị cây danh mục đa tầng (In-Memory Tree, SEO 308 & Cycle Detection)](#flow-25-quản-trị-cây-danh-mục-đa-tầng)
2. [Flow 26: Quản trị thuộc tính lọc động theo danh mục](#flow-26-quản-trị-thuộc-tính-lọc-động-theo-danh-mục)
3. [Flow 27: Admin tạo sản phẩm mới & Biến thể (Atomic Creation & Số dư đầu kỳ OPENING)](#flow-27-admin-tạo-sản-phẩm-mới--biến-thể)
4. [Flow 28: Admin cập nhật thông tin chung sản phẩm (Bảo tồn SEO Slug Redirect)](#flow-28-admin-cập-nhật-thông-tin-chung-sản-phẩm)
5. [Flow 29: Quản trị vòng đời biến thể sản phẩm (Khóa sản phẩm cha & Bất biến Biến thể cuối)](#flow-29-quản-trị-vòng-đời-biến-thể-sản-phẩm)
6. [Flow 30: Quản trị hình ảnh sản phẩm (Thứ tự hiển thị & Alt Text SEO)](#flow-30-quản-trị-hình-ảnh-sản-phẩm)
7. [Flow 31: Cấu hình sản phẩm "Thường mua kèm" (Upsell ProductRelated)](#flow-31-cấu-hình-sản-phẩm-thường-mua-kèm-upsell)
8. [Flow 32: Xóa vĩnh viễn sản phẩm (Cascade Cleanup)](#flow-32-xóa-vĩnh-viễn-sản-phẩm)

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
4. **Bảo tồn SEO URL 308:** Khi đổi `slug` danh mục, tự động tạo bản ghi vào `CategorySlugRedirect`.

### 3. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Quản Trị Viên
    participant BE as CategoryAdmin Service
    participant Tree as CategoryTree Utils
    participant DB as PostgreSQL

    Admin->>BE: PUT /api/v1/categories/{id} { parentId, slug }
    BE->>DB: 1. Lấy toàn bộ cặp (id, parentId) của shop vào RAM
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
        BE->>DB: Kiểm tra slug mới có bị trùng không?
        Note over BE: BẮT ĐẦU TRANSACTION:
        BE->>DB: Ghi slug cũ vào CategorySlugRedirect (HTTP 308)
        BE->>DB: UPDATE Category SET slug = newSlug WHERE id = ...
        Note over BE: COMMIT TRANSACTION
    end

    BE-->>Admin: HTTP 200 OK (Danh mục đã cập nhật thành công)
```

### 4. Mã giả (Pseudocode)

```typescript
FUNCTION updateCategory(brandScope, categoryId, input):
    assertEditable(brandScope, categoryId) // Không cho sửa Danh mục gốc của Brand
    currentCategory = Database.Category.findUniqueOrThrow(categoryId)

    allCategories = Database.Category.findMany({ select: { id: true, parentId: true } })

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

    // 2. Chạy Transaction nếu có đổi URL (slug)
    IF input.slug IS NOT NULL AND input.slug != currentCategory.slug:
        assertSlugFree(input.slug) // Kiểm tra chưa ai dùng
        TRANSACTION tx:
            // Lưu vết chuyển hướng 308 vĩnh viễn
            tx.CategorySlugRedirect.create({
                data: { oldSlug: currentCategory.slug, categoryId: categoryId }
            })
            // Cập nhật danh mục
            updated = tx.Category.update({
                where: { id: categoryId },
                data: { ...input, slug: input.slug }
            })
        COMMIT tx
        RETURN ApiResponse.success(updated)
    END IF

    // Cập nhật thông thường
    updated = Database.Category.update({ where: { id: categoryId }, data: input })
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

### 2. Thiết kế linh hoạt dạng JSON-Schema
Admin định nghĩa cấu hình thuộc tính gắn liền với từng Danh mục:
- Kiểu dữ liệu: `text`, `number`, `select` (danh sách lựa chọn).
- Cờ `isFilterable = true`: Có đưa lên thanh lọc ở trang chủ không?
- Khi tạo sản phẩm thuộc danh mục đó, form admin sẽ tự động vẽ ra các ô nhập liệu tương ứng.

---

## FLOW 27: ADMIN TẠO SẢN PHẨM MỚI & BIẾN THỂ (ATOMIC CREATION)

### 1. Bối cảnh đời thực
Chủ shop nhập một dòng sản phẩm mới: "Pate Monge cho mèo".
Sản phẩm này có 2 vị: "Vị Cá Ngừ" (giá 35.000đ, có 50 hộp) và "Vị Thịt Gà" (giá 32.000đ, có 40 hộp).
- Một sản phẩm không thể tồn tại "trên mây" nếu không có biến thể nào để bán.
- Số lượng 50 hộp và 40 hộp ban đầu này đến từ đâu? Hệ thống kế toán bắt buộc phải ghi nhận đây là **Số dư đầu kỳ (`OPENING`)** vào sổ cái kho ngay tại thời điểm tạo!

### 2. Bốn công việc nguyên tử trong 1 Transaction
1. Tạo bản ghi `Product` cha.
2. Tạo danh sách các biến thể `ProductVariant` con (kiểm tra không trùng mã SKU).
3. **Ghi nhận bút toán mở kho (`recordOpening`):** Tự động chèn dòng `InventoryMovement` với `reason = 'OPENING'` cho từng biến thể.
4. **Tính toán giá thấp nhất (`minPrice`):** Tự động tìm giá của biến thể rẻ nhất (ở đây là 32.000đ) và lưu vào cột `minPrice` của sản phẩm cha để phục vụ việc sắp xếp giá siêu nhanh ngoài trang chủ!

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
        createdVariants = []
        lowestPrice = INFINITY
        FOR EACH v IN input.variants:
            variant = tx.ProductVariant.create({
                data: {
                    productId: newProduct.id,
                    sku: v.sku,
                    price: v.price,
                    compareAtPrice: v.compareAtPrice,
                    stockQuantity: v.stockQuantity || 0,
                    variantAttributes: v.label ? { label: v.label } : {}
                }
            })
            createdVariants.push(variant)
            IF v.price < lowestPrice: lowestPrice = v.price END IF

            // 3. Ghi sổ cái số dư đầu kỳ (OPENING)
            tx.executeRaw(`
                INSERT INTO "InventoryMovement"
                ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "userId")
                VALUES (gen_random_uuid(), ${variant.id}, ${variant.sku}, ${variant.stockQuantity}, ${variant.stockQuantity}, 'OPENING', ${adminUserId})
            `)
        END FOR

        // 4. Đồng bộ giá thấp nhất minPrice vào sản phẩm cha
        tx.Product.update({
            where: { id: newProduct.id },
            data: { minPrice: lowestPrice }
        })

        // 5. Lưu hình ảnh nếu có
        IF input.images.length > 0:
            tx.ProductImage.createMany({
                data: input.images.map((img, idx) => ({
                    productId: newProduct.id,
                    url: img.url,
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
Admin vào sửa mô tả, bổ sung thành phần dinh dưỡng hoặc đổi tên sản phẩm.
- **Tách biệt an toàn:** API này **tuyệt đối không cho phép sửa giá và tồn kho**. Giá và tồn kho là những trường dữ liệu nhạy cảm liên quan đến kế toán, bắt buộc phải đi qua các endpoint riêng biệt có kiểm soát.
- **Đổi slug giữ SEO 308:** Nếu admin đổi URL sản phẩm, hệ thống lưu vết ngay vào `ProductSlugRedirect`.

---

## FLOW 29: QUẢN TRỊ VÒNG ĐỜI BIẾN THỂ SẢN PHẨM

### 1. Bối cảnh đời thực: Thêm size mới & Xóa size cũ
- Shop nhập thêm hộp loại to 2kg: Admin bấm "Thêm biến thể mới".
- Shop ngừng kinh doanh gói nhỏ 500g: Admin bấm "Xóa biến thể".

### 2. Hai quy tắc kỹ thuật bất biến
1. **Khóa sản phẩm cha (`lockProduct`):**
   Mọi thao tác Thêm, Sửa giá, hoặc Xóa biến thể đều phải chạy câu lệnh khóa sản phẩm cha:
   ```sql
   SELECT "id" FROM "Product" WHERE "id" = productId FOR UPDATE;
   ```
   Để tránh trường hợp 2 nhân viên cùng bấm sửa giá hoặc xóa biến thể ở cùng 1 giây làm sai lệch con số `minPrice`.
2. **Quy tắc không bao giờ xóa biến thể cuối cùng (`LAST_VARIANT`):**
   Một sản phẩm đang bán phải có ít nhất 1 biến thể. Nếu sản phẩm chỉ còn đúng 1 biến thể duy nhất mà admin bấm Xóa $\rightarrow$ Hệ thống từ chối ngay: `400 LAST_VARIANT: "Không thể xóa biến thể cuối cùng. Nếu không muốn bán nữa, hãy ẩn sản phẩm!"`.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION removeVariant(variantId):
    variant = Database.ProductVariant.findUniqueOrThrow(variantId)

    TRANSACTION tx:
        // 1. Khóa sản phẩm cha
        tx.queryRaw(`SELECT "id" FROM "Product" WHERE "id" = ${variant.productId} FOR UPDATE`)

        // 2. Kiểm tra số lượng biến thể còn lại
        count = tx.ProductVariant.count({ where: { productId: variant.productId } })
        IF count <= 1:
            THROW ApiError(400, "LAST_VARIANT", "Một sản phẩm phải có ít nhất một biến thể")
        END IF

        // 3. Xóa biến thể
        tx.ProductVariant.delete({ where: { id: variantId } })

        // 4. Tính toán lại minPrice mới cho sản phẩm cha
        cheapest = tx.ProductVariant.findFirst({
            where: { productId: variant.productId },
            orderBy: { price: "ASC" }
        })
        tx.Product.update({
            where: { id: variant.productId },
            data: { minPrice: cheapest.price }
        })
    COMMIT tx

    RETURN ApiResponse.success({ message: "Đã xóa biến thể thành công" })
END FUNCTION
```

---

## FLOW 30: QUẢN TRỊ HÌNH ẢNH SẢN PHẨM

### 1. Quy trình xử lý
1. Ảnh được tải lên Cloudinary trước qua API Upload (nhận về URL).
2. Gọi API `POST /api/v1/products/{id}/images` với URL vừa nhận.
3. Ảnh mới luôn được xếp vào **vị trí cuối cùng (`position = last + 1`)** để không vô tình làm thay đổi ảnh bìa đại diện (Cover photo) đang hiển thị ngoài trang chủ.
4. Admin có thể kéo thả để đổi số thứ tự `position` hoặc sửa `altText` (thẻ mô tả ảnh giúp Google hiểu nội dung ảnh để tăng điểm SEO hình ảnh).

---

## FLOW 31: CẤU HÌNH SẢN PHẨM "THƯỜNG MUA KÈM" (UPSELL)

### 1. Bối cảnh đời thực
Bạn xem món "Chuồng nuôi Hamster", ngay phía dưới có mục gợi ý: "Thường mua kèm: Mùn cưa lót chuồng, Bình nước gắn lồng, Thức ăn hạt dưa".
Đây là chiến lược Upsell/Cross-sell kích thích khách hàng mua trọn bộ giải pháp.

### 2. Thiết kế Batch Replace Transaction (ADR-026)
- Giới hạn tối đa: Chọn tối đa 4 sản phẩm liên quan (`MAX_RELATED = 4`).
- Kiểm tra tính hợp lệ: Các sản phẩm gợi ý bắt buộc phải cùng thuộc một thương hiệu (`brandSlug`), không gợi ý sản phẩm của shop khác.
- Lưu trữ: Chạy Transaction xóa sạch danh sách cũ và tạo lại danh sách mới theo đúng thứ tự ưu tiên `position` (0, 1, 2, 3).

---

## FLOW 32: XÓA VĨNH VIỄN SẢN PHẨM (CASCADE CLEANUP)

### 1. Bối cảnh & Thách thức
Khi chủ shop quyết định xóa bỏ hoàn toàn một sản phẩm ra khỏi hệ thống.
Nếu chỉ xóa dòng trong bảng `Product`, các hình ảnh `ProductImage` và biến thể `ProductVariant` sẽ trở thành "dữ liệu mồ côi" (Orphaned records) nằm rác trong Database.

### 2. Giải pháp Batch Transaction
Thực hiện dọn dẹp theo thứ tự chuẩn xác:
```typescript
await prisma.$transaction([
    prisma.productImage.deleteMany({ where: { productId: id } }),
    prisma.productVariant.deleteMany({ where: { productId: id } }),
    prisma.product.delete({ where: { id } }),
]);
```

---
*Kết thúc Tập 06. Bạn đã nắm trọn vẹn nghiệp vụ tổ chức cây danh mục và catalog sản phẩm. Tiếp theo, hãy cùng bước sang phân hệ chăm sóc khách hàng và kiểm duyệt tại [**Tập 07: QUẢN TRỊ CRM & KHÁCH HÀNG**](./07-ADMIN-CRM-VA-TU-VAN.md).*
