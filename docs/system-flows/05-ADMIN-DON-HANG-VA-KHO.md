# TẬP 05: QUẢN TRỊ ĐƠN HÀNG & KHO HÀNG (ADMIN FULFILMENT & STOCK)
## (Deep-Dive Flows 18 - 24: Vận Hành Kho Thực Tế & Kế Toán Kho Kép)

> **Phân hệ:** Admin Orders, Fulfilment & Inventory Ledger  
> **Các luồng đảm nhiệm:** Flow 18 $\rightarrow$ Flow 24  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/order.controller.ts`  
> - `backend/services/inventory.service.ts`  
> - `backend/controllers/product.controller.ts` (Stock Movements)

---

## 📑 MỤC LỤC TẬP 05
1. [Flow 18: Quản trị danh sách & Chi tiết đơn hàng](#flow-18-quản-trị-danh-sách--chi-tiết-đơn-hàng)
2. [Flow 19: Admin xác nhận thanh toán chuyển khoản (sellReserved & Bút toán xuất kho)](#flow-19-admin-xác-nhận-thanh-toán-chuyển-khoản-sellreserved--bút-toán-xuất-kho)
3. [Flow 20: Admin hủy đơn hàng & Hoàn kho (CANCEL_RESTOCK)](#flow-20-admin-hủy-đơn-hàng--hoàn-kho-cancel_restock)
4. [Flow 21: Admin cập nhật tiến độ giao hàng (Fulfilment Lifecycle & Thu hộ COD)](#flow-21-admin-cập-nhật-tiến-độ-giao-hàng-fulfilment-lifecycle--thu-hộ-cod)
5. [Flow 22: Admin điều chỉnh kho hàng (Delta Adjustment: Nhập hàng, Hàng hỏng, Trả hàng)](#flow-22-admin-điều-chỉnh-kho-hàng-delta-adjustment-nhập-hàng-hàng-hỏng-trả-hàng)
6. [Flow 23: Admin kiểm kê kho thực tế (Stocktake & Bù trừ tự động)](#flow-23-admin-kiểm-kê-kho-thực-tế-stocktake--bù-trừ-tự-động)
7. [Flow 24: Tra cứu sổ cái biến động kho (Audit Trail & Kế toán kho kép)](#flow-24-tra-cứu-sổ-cái-biến-động-kho-audit-trail--kế-toán-kho-kép)

---

## FLOW 18: QUẢN TRỊ DANH SÁCH & CHI TIẾT ĐƠN HÀNG

### 1. Bối cảnh đời thực
Mỗi buổi sáng, nhân viên trực đơn của Petshop mở màn hình quản trị `/admin/don-hang`. Hàng trăm đơn hàng mới đổ về trong đêm.
Nhân viên cần:
- Lọc xem có bao nhiêu đơn Chuyển khoản đang chờ kiểm tra sao kê ngân hàng (`PENDING_PAYMENT`).
- Lọc xem có bao nhiêu đơn COD đã xác nhận cần in phiếu đóng gói (`CONFIRMED`).
- Tìm nhanh đơn hàng khi có một vị khách gọi điện đọc số điện thoại hoặc mã đơn.

### 2. Thiết kế bộ lọc tối ưu hiệu năng
- Lọc theo thương hiệu (`brandSlug`).
- Lọc theo máy trạng thái đơn hàng (`orderStatus`).
- Lọc theo trạng thái tiền bạc (`paymentStatus`).
- Tìm kiếm từ khóa: hỗ trợ cả mã đơn `code` (ví dụ: `NP-261118-K3F9A2`) hoặc số điện thoại khách hàng (tìm kiếm mờ `ILIKE %phone%`).

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION adminListOrders(request):
    brandSlug = request.brand.slug
    { page, take, skip } = parsePagination(request.query)
    
    orderStatus = request.query.orderStatus
    paymentStatus = request.query.paymentStatus
    searchQuery = request.query.q

    whereCondition = { brandSlug: brandSlug }

    IF orderStatus IS NOT EMPTY:
        whereCondition.orderStatus = orderStatus
    END IF

    IF paymentStatus IS NOT EMPTY:
        whereCondition.paymentStatus = paymentStatus
    END IF

    IF searchQuery IS NOT EMPTY:
        cleanQuery = escapeLike(searchQuery.trim())
        whereCondition.OR = [
            { code: { contains: cleanQuery, mode: "insensitive" } },
            { shippingAddress: { path: ["phone"], string_contains: cleanQuery } }
        ]
    END IF

    orders = Database.Order.findMany({
        where: whereCondition,
        orderBy: [{ createdAt: "DESC" }, { id: "DESC" }],
        skip: skip,
        take: take,
        include: { items: true, user: { select: { email: true, fullName: true } } }
    })
    total = Database.Order.count({ where: whereCondition })

    RETURN ApiResponse.success(orders, { page, pageSize: take, total })
END FUNCTION
```

---

## FLOW 19: ADMIN XÁC NHẬN THANH TOÁN CHUYỂN KHOẢN (SELLRESERVED)

> [!IMPORTANT]
> Đây là điểm giao thoa quan trọng giữa Kế toán và Kho hàng. Việc xác nhận tiền về tài khoản sẽ biến "hàng giữ chỗ tạm thời" thành "hàng chính thức xuất kho bán lẻ".

### 1. Bối cảnh đời thực
Khách đặt mua một chiếc chuồng chó trị giá 2.000.000 VNĐ chọn phương thức Chuyển khoản. Lúc đặt hàng (Flow 4), hệ thống chỉ mới giữ chỗ (`reservedQuantity = 1`), hàng vẫn nằm trên kệ kho.
9h sáng, kế toán nhận được tin nhắn báo tiền vào tài khoản Vietcombank khớp với mã đơn hàng. Kế toán bấm nút **"Xác nhận đã nhận tiền"**.
Tại thời điểm này:
1. Đơn hàng chuyển từ Chờ thanh toán (`PENDING_PAYMENT`) sang Đã xác nhận (`CONFIRMED`).
2. Trạng thái thanh toán đổi thành Đã thanh toán (`PAID`), ghi nhận thời điểm trả tiền (`paidAt = now()`).
3. **Thao tác kho cốt tử (`sellReserved`):**
   - Giảm số lượng giữ chỗ: `reservedQuantity = reservedQuantity - 1`.
   - Giảm số lượng tồn vật lý: `stockQuantity = stockQuantity - 1`.
   - Ghi một bút toán xuất kho bán lẻ `SALE` vào sổ cái `InventoryMovement`.

### 2. Sơ đồ xử lý (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Kế Toán / Quản Trị Viên
    participant BE as Order Controller
    participant Inv as Inventory Service
    participant DB as PostgreSQL Database

    Admin->>BE: POST /api/v1/orders/{code}/confirm-payment
    Note over BE: BẮT ĐẦU TRANSACTION
    BE->>DB: 1. SELECT * FROM Order WHERE code = ... FOR UPDATE
    
    Note over BE: 2. Kiểm tra máy trạng thái:<br/>Chỉ cho phép nếu status == PENDING_PAYMENT
    
    BE->>DB: 3. UPDATE Order SET orderStatus = 'CONFIRMED',<br/>paymentStatus = 'PAID', paidAt = NOW()<br/>WHERE id = ... AND orderStatus = 'PENDING_PAYMENT'

    loop Từng mặt hàng trong đơn
        BE->>Inv: sellReserved(variantId, quantity, orderId, userId)
        Inv->>DB: UPDATE ProductVariant<br/>SET stockQuantity = stockQuantity - qty,<br/>reservedQuantity = reservedQuantity - qty<br/>WHERE id = ...
        Inv->>DB: INSERT INTO InventoryMovement<br/>(delta: -qty, reason: 'SALE', orderId, userId)
    end

    Note over BE: COMMIT TRANSACTION THÀNH CÔNG!
    BE-->>Admin: HTTP 200 OK ("Đã xác nhận thanh toán và xuất kho thành công")
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION confirmPayment(orderCode, adminUserId):
    TRANSACTION tx:
        // 1. Khóa và lấy thông tin đơn hàng
        order = tx.Order.findUnique({
            where: { code: orderCode },
            include: { items: true }
        })
        IF order IS NULL:
            THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng")
        END IF

        // 2. Chặn chuyển đổi sai máy trạng thái
        assertTransition(order.orderStatus, "CONFIRMED")
        IF order.orderStatus != "PENDING_PAYMENT":
            THROW ApiError(409, "INVALID_STATE", "Đơn hàng không ở trạng thái chờ thanh toán")
        END IF

        // 3. Cập nhật trạng thái đơn hàng có điều kiện (Optimistic Check)
        updatedRows = tx.executeRaw(`
            UPDATE "Order"
            SET "orderStatus" = 'CONFIRMED',
                "paymentStatus" = 'PAID',
                "paidAt" = NOW(),
                "updatedAt" = NOW()
            WHERE "id" = ${order.id} AND "orderStatus" = 'PENDING_PAYMENT'
        `)
        IF updatedRows != 1:
            THROW ApiError(409, "ORDER_STATE_CHANGED", "Đơn hàng vừa bị thay đổi bởi thao tác khác")
        END IF

        // 4. Biến hàng giữ chỗ thành hàng đã bán chính thức (sellReserved)
        FOR EACH item IN order.items:
            IF item.variantId IS NULL: CONTINUE // Biến thể đã bị xóa trước đó
            
            // Giảm đồng thời cả stock vật lý và reserved giữ chỗ
            tx.executeRaw(`
                UPDATE "ProductVariant"
                SET "stockQuantity" = "stockQuantity" - ${item.quantity},
                    "reservedQuantity" = "reservedQuantity" - ${item.quantity}
                WHERE "id" = ${item.variantId}
            `)

            // Ghi nhận dòng sổ cái bán hàng SALE
            tx.executeRaw(`
                INSERT INTO "InventoryMovement" 
                ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "orderId", "userId")
                SELECT gen_random_uuid(), v."id", v."sku", ${-item.quantity}, v."stockQuantity", 'SALE', ${order.id}, ${adminUserId}
                FROM "ProductVariant" v WHERE v."id" = ${item.variantId}
            `)
        END FOR
    COMMIT tx

    RETURN ApiResponse.success({ message: "Xác nhận thanh toán thành công" })
END FUNCTION
```

---

## FLOW 20: ADMIN HỦY ĐƠN HÀNG & HOÀN KHO (CANCEL_RESTOCK)

### 1. Bối cảnh đời thực
Khách gọi điện xin hủy đơn hoặc admin phát hiện đơn hàng có địa chỉ giao hàng giả mạo (boom hàng). Admin bấm nút "Hủy đơn hàng".
Hệ thống phải xử lý thế nào để số lượng hàng hóa không bị thất thoát?
- **Nếu đơn chưa thanh toán (`PENDING_PAYMENT`):** Hàng mới chỉ giữ chỗ, chưa trừ kho vật lý $\rightarrow$ Chỉ cần giảm `reservedQuantity` xuống, giải phóng hàng cho khách khác mua.
- **Nếu đơn đã xác nhận (`CONFIRMED`):** Hàng đã bị trừ khỏi kho vật lý $\rightarrow$ Bắt buộc phải cộng trả lại số lượng vào `stockQuantity`, và **ghi ngay một bút toán hoàn kho `CANCEL_RESTOCK`** vào sổ cái kèm mã đơn và ID của nhân viên hủy!

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION adminCancelOrder(orderCode, adminUserId, cancelReason):
    TRANSACTION tx:
        order = tx.Order.findUnique({ where: { code: orderCode }, include: { items: true } })
        IF order IS NULL: THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn") END IF

        assertTransition(order.orderStatus, "CANCELLED")

        // Chuyển đơn sang CANCELLED
        updatedRows = tx.executeRaw(`
            UPDATE "Order" SET "orderStatus" = 'CANCELLED', "updatedAt" = NOW()
            WHERE "id" = ${order.id} AND "orderStatus" IN ('PENDING_PAYMENT', 'CONFIRMED')
        `)
        IF updatedRows != 1:
            THROW ApiError(409, "ORDER_STATE_CHANGED", "Không thể hủy đơn hàng ở trạng thái hiện tại")
        END IF

        // Hoàn kho tương ứng
        IF order.orderStatus == "PENDING_PAYMENT":
            FOR EACH item IN order.items:
                IF NOT item.variantId: CONTINUE
                tx.executeRaw(`
                    UPDATE "ProductVariant" SET "reservedQuantity" = "reservedQuantity" - ${item.quantity}
                    WHERE "id" = ${item.variantId}
                `)
            END FOR
        ELSE IF order.orderStatus == "CONFIRMED":
            FOR EACH item IN order.items:
                IF NOT item.variantId: CONTINUE
                // Cộng lại kho vật lý
                tx.executeRaw(`
                    UPDATE "ProductVariant" SET "stockQuantity" = "stockQuantity" + ${item.quantity}
                    WHERE "id" = ${item.variantId}
                `)
                // Ghi sổ cái CANCEL_RESTOCK
                tx.executeRaw(`
                    INSERT INTO "InventoryMovement"
                    ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "note", "orderId", "userId")
                    SELECT gen_random_uuid(), v."id", v."sku", ${item.quantity}, v."stockQuantity", 'CANCEL_RESTOCK', ${cancelReason}, ${order.id}, ${adminUserId}
                    FROM "ProductVariant" v WHERE v."id" = ${item.variantId}
                `)
            END FOR
        END IF
    COMMIT tx

    RETURN ApiResponse.success({ message: "Đã hủy đơn và hoàn kho thành công" })
END FUNCTION
```

---

## FLOW 21: ADMIN CẬP NHẬT TIẾN ĐỘ GIAO HÀNG (FULFILMENT)

### 1. Bối cảnh đời thực
1. **Đóng gói xuất kho:** Nhân viên đóng thùng carton, dán mã vận đơn và giao cho anh bưu tá $\rightarrow$ Đổi trạng thái từ `CONFIRMED` sang `PROCESSING` (Đang giao hàng).
2. **Giao hàng thành công:** Bưu tá giao tận tay khách, thu tiền mặt $\rightarrow$ Đổi trạng thái sang `COMPLETED` (Hoàn tất).
   - Nếu là đơn COD: Khách vừa đưa tiền mặt cho bưu tá. Hệ thống tự động kích hoạt nghiệp vụ kép:
     `paymentStatus = 'PAID'` và `paidAt = now()` để ghi nhận bưu tá đã thu hộ tiền thành công!

### 2. Sơ đồ máy trạng thái giao hàng

```mermaid
stateDiagram-v2
    direction LR
    CONFIRMED --> PROCESSING: Giao cho bưu tá
    PROCESSING --> COMPLETED: Giao thành công
    note right of COMPLETED
        Nếu là đơn COD:
        Tự động cập nhật:
        paymentStatus = PAID
        paidAt = NOW()
    end note
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION updateFulfilmentStatus(orderCode, targetStatus):
    TRANSACTION tx:
        order = tx.Order.findUnique({ where: { code: orderCode } })
        IF order IS NULL: THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn") END IF

        // Kiểm tra tính hợp lệ của chuyển đổi
        assertTransition(order.orderStatus, targetStatus)

        // Chuẩn bị dữ liệu cập nhật
        updateData = {
            orderStatus: targetStatus,
            updatedAt: NOW()
        }

        // Tự động thu tiền COD khi đơn giao thành công
        IF targetStatus == "COMPLETED" AND order.paymentMethod == "COD":
            updateData.paymentStatus = "PAID"
            updateData.paidAt = NOW()
        END IF

        tx.Order.update({
            where: { id: order.id },
            data: updateData
        })
    COMMIT tx

    RETURN ApiResponse.success({ message: "Cập nhật tiến độ giao hàng thành công" })
END FUNCTION
```

---

## FLOW 22: ADMIN ĐIỀU CHỈNH KHO HÀNG (DELTA ADJUSTMENT)

### 1. Bối cảnh đời thực
Trong quá trình vận hành cửa hàng, tồn kho trên kệ thường xuyên biến động ngoài luồng bán lẻ:
- **Nhập thêm hàng từ nhà cung cấp (`PURCHASE`):** Nhập thêm 50 bao hạt.
- **Hàng hỏng hóc, rơi vỡ (`DAMAGED`):** Nhân viên làm rơi vỡ 2 lọ sữa tắm, phải bỏ đi.
- **Khách đổi trả hàng (`RETURN`):** Khách mang đổi lại chiếc áo cho chó vì mặc chật.

### 2. Thách thức: Không được phép điều chỉnh kho thấp hơn số lượng đã hứa giữ cho khách!
Giả sử trên hệ thống có 10 sản phẩm, trong đó có **4 sản phẩm đang giữ chỗ cho khách chuyển khoản** (`reservedQuantity = 4`).
Nếu thủ kho lỡ tay nhập điều chỉnh giảm `-8` sản phẩm:
Tồn kho mới sẽ là $10 - 8 = 2$.
Con số 2 này **nhỏ hơn 4 chiếc đang giữ chỗ**! Điều này có nghĩa là khi khách chuyển khoản xong, cửa hàng sẽ không có đủ hàng để giao!
$\rightarrow$ Hệ thống sẽ ném lỗi ngay: `409 STOCK_BELOW_RESERVED: "Không thể chỉnh tồn kho thấp hơn 4 món đang giữ cho khách!"`.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION adjustStockDelta(variantId, delta, reason, note, adminUserId):
    TRANSACTION tx:
        // 1. Khóa bi quan dòng biến thể để đọc dữ liệu chính xác nhất
        row = tx.queryRaw(`
            SELECT "stockQuantity", "reservedQuantity" 
            FROM "ProductVariant" WHERE "id" = ${variantId} 
            FOR UPDATE
        `)
        IF row IS NULL: THROW ApiError(404, "VARIANT_NOT_FOUND", "Biến thể không tồn tại") END IF

        newStock = row.stockQuantity + delta

        // 2. Chặn không cho giảm dưới mức giữ chỗ
        IF newStock < row.reservedQuantity:
            THROW ApiError(409, "STOCK_BELOW_RESERVED", 
                "Tồn kho mới (" + newStock + ") không được nhỏ hơn số lượng giữ chỗ (" + row.reservedQuantity + ")")
        END IF

        // 3. Cập nhật tồn kho mới
        tx.executeRaw(`
            UPDATE "ProductVariant"
            SET "stockQuantity" = ${newStock}
            WHERE "id" = ${variantId}
        `)

        // 4. Ghi bút toán sổ cái biến động kho
        tx.executeRaw(`
            INSERT INTO "InventoryMovement" 
            ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "note", "userId")
            SELECT gen_random_uuid(), v."id", v."sku", ${delta}, ${newStock}, ${reason}, ${note}, ${adminUserId}
            FROM "ProductVariant" v WHERE v."id" = ${variantId}
        `)
    COMMIT tx

    RETURN ApiResponse.success({ message: "Điều chỉnh kho thành công", newStock })
END FUNCTION
```

---

## FLOW 23: ADMIN KIỂM KÊ KHO THỰC TẾ (STOCKTAKE)

### 1. Bối cảnh đời thực
Cuối mỗi tháng, chủ cửa hàng đi một vòng quanh các kệ hàng, cầm bảng kiểm kê và đếm từng món đồ ngoài thực tế.
Trên phần mềm đang báo còn 20 gói snack thưởng. Nhưng chủ shop đếm thực tế ngoài kệ chỉ thấy còn 17 gói (thất thoát 3 gói).
Thay vì bắt chủ shop phải tự tính nhẩm $17 - 20 = -3$ rồi nhập âm 3, màn hình Kiểm kê cho phép nhập thẳng con số thực đếm: `countedQuantity = 17`.

### 2. Thuật toán tự động bù trừ
Hệ thống sẽ khóa dòng `FOR UPDATE`, tự động làm phép toán:
$$\text{delta} = \text{countedQuantity} - \text{stockQuantity hiện tại}$$
Ghi nhận một dòng sổ cái với lý do `STOCKTAKE` và cập nhật kho về đúng con số 17.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION performStocktake(variantId, countedQuantity, note, adminUserId):
    IF countedQuantity < 0:
        THROW ApiError(422, "INVALID_INPUT", "Số lượng kiểm kê không được âm")
    END IF

    TRANSACTION tx:
        row = tx.queryRaw(`
            SELECT "stockQuantity", "reservedQuantity" 
            FROM "ProductVariant" WHERE "id" = ${variantId} 
            FOR UPDATE
        `)
        IF row IS NULL: THROW ApiError(404, "VARIANT_NOT_FOUND", "Không tìm thấy biến thể") END IF

        // Kiểm tra an toàn giữ chỗ
        IF countedQuantity < row.reservedQuantity:
            THROW ApiError(409, "STOCK_BELOW_RESERVED", 
                "Số đếm thực tế không được nhỏ hơn số lượng hàng đang giữ cho khách (" + row.reservedQuantity + ")")
        END IF

        delta = countedQuantity - row.stockQuantity

        // Cập nhật tồn kho theo số đếm thực tế
        tx.executeRaw(`
            UPDATE "ProductVariant"
            SET "stockQuantity" = ${countedQuantity}
            WHERE "id" = ${variantId}
        `)

        // Ghi sổ cái kiểm kê
        tx.executeRaw(`
            INSERT INTO "InventoryMovement"
            ("id", "variantId", "sku", "delta", "quantityAfter", "reason", "note", "userId")
            SELECT gen_random_uuid(), v."id", v."sku", ${delta}, ${countedQuantity}, 'STOCKTAKE', ${note}, ${adminUserId}
            FROM "ProductVariant" v WHERE v."id" = ${variantId}
        `)
    COMMIT tx

    RETURN ApiResponse.success({ message: "Đã cập nhật kiểm kê kho thành công", countedQuantity })
END FUNCTION
```

---

## FLOW 24: TRA CỨU SỔ CÁI BIẾN ĐỘNG KHO (AUDIT TRAIL)

### 1. Bối cảnh đời thực
Khi kiểm toán viên hoặc chủ cửa hàng nghi ngờ số lượng hàng hóa bị sai lệch, họ mở màn hình "Lịch sử biến động kho" của một sản phẩm.
Màn hình này hiển thị toàn bộ lịch sử như một cuốn sổ nhật ký không thể xóa sửa:
- Món đồ này sinh ra ngày nào? Lúc tạo có bao nhiêu cái (`OPENING`)?
- Ai đã mua? Mã đơn hàng nào (`SALE`)?
- Nhân viên nào nhập thêm hàng (`PURCHASE`)?
- Ngày nào kiểm kê thấy thiếu và ai là người chịu trách nhiệm (`STOCKTAKE`)?

### 2. Cột `seq` tự tăng: Thứ tự thời gian tuyệt đối
Mỗi dòng trong `InventoryMovement` đều có một cột số nguyên tự tăng `seq` (Sequence). Nhờ cột `seq` này, ngay cả khi 2 giao dịch diễn ra trong cùng 1 mili-giây, hệ thống vẫn biết chính xác giao dịch nào diễn ra trước, giao dịch nào diễn ra sau.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION getStockMovements(variantId, page = 1, limit = 20):
    movements = Database.InventoryMovement.findMany({
        where: { variantId: variantId },
        orderBy: { seq: "DESC" }, // Mới nhất lên đầu
        skip: (page - 1) * limit,
        take: limit,
        include: {
            user: { select: { fullName: true, email: true } },
            order: { select: { code: true } }
        }
    })

    total = Database.InventoryMovement.count({ where: { variantId: variantId } })

    RETURN ApiResponse.success({
        movements,
        total,
        page,
        totalPages: CEIL(total / limit)
    })
END FUNCTION
```

---
*Kết thúc Tập 05. Bạn đã thành thục nghệ thuật quản trị đơn hàng và vận hành kho hàng chuẩn mực kế toán. Tiếp theo, hãy cùng khám phá phân hệ quản trị danh mục và sản phẩm tại [**Tập 06: QUẢN TRỊ CATALOG & SẢN PHẨM**](./06-ADMIN-CATALOG-VA-SAN-PHAM.md).*
