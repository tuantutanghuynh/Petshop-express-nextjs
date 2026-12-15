# TẬP 05: QUẢN TRỊ ĐƠN HÀNG & KHO HÀNG (ADMIN FULFILMENT & STOCK)
## (Deep-Dive Flows 18 - 24: Vận Hành Kho Thực Tế & Kế Toán Kho Kép)

> **Cập nhật:** 2026-12-15 (đối chiếu code hiện tại)  
> **Phân hệ:** Admin Orders, Fulfilment & Inventory Ledger (ADR-007, ADR-031)  
> **Các luồng đảm nhiệm:** Flow 18 $\rightarrow$ Flow 24  
> **Thành phần phụ trách chính:**  
> - `backend/controllers/order.controller.ts`  
> - `backend/services/inventory.service.ts`  
> - `backend/controllers/product.controller.ts` (`createStockMovement`, `listStockMovements`)  
> - `backend/constants/order.ts`, `backend/constants/inventory.ts`  
> - Frontend: `frontend-petshop/lib/adminOrders.ts`, `frontend-petshop/lib/adminStock.ts`, `frontend-petshop/components/admin/products/StockDialog.tsx`

> [!NOTE]
> **Đường đi request admin (ADR-029):** trang `/admin/*` gọi `authFetch` (`lib/adminAuth.ts`) → route handler `/api/admin/[...path]` (BFF, chỉ cho các tiền tố trong `lib/bff/adminPaths.ts`) → Express `/api/v1/...` kèm access token từ **cookie httpOnly** và `X-Brand-Slug`. Mọi route admin đơn hàng nằm dưới `authenticate` + `resolveBrand` + `requireRole('admin')` và tìm đơn theo **`id` + `brandSlug`** (đơn của shop khác → 404). Các thao tác đổi trạng thái đều theo mẫu: đọc đơn → `assertTransition` → trong transaction `updateMany` có điều kiện trạng thái vừa đọc → không khớp thì `409 ORDER_STATE_CHANGED`.

---

## 📑 MỤC LỤC TẬP 05
1. [Flow 18: Quản trị danh sách & Chi tiết đơn hàng](#flow-18-quản-trị-danh-sách--chi-tiết-đơn-hàng)
2. [Flow 19: Admin xác nhận thanh toán chuyển khoản (sellReserved & Bút toán xuất kho)](#flow-19-admin-xác-nhận-thanh-toán-chuyển-khoản-sellreserved)
3. [Flow 20: Admin hủy đơn hàng & Hoàn kho (CANCEL_RESTOCK)](#flow-20-admin-hủy-đơn-hàng--hoàn-kho-cancel_restock)
4. [Flow 21: Admin cập nhật tiến độ giao hàng (Fulfilment Lifecycle & Thu hộ COD)](#flow-21-admin-cập-nhật-tiến-độ-giao-hàng-fulfilment)
5. [Flow 22: Admin điều chỉnh kho hàng (Delta Adjustment: Nhập hàng, Hàng hỏng, Trả hàng)](#flow-22-admin-điều-chỉnh-kho-hàng-delta-adjustment)
6. [Flow 23: Admin kiểm kê kho thực tế (Stocktake & Bù trừ tự động)](#flow-23-admin-kiểm-kê-kho-thực-tế-stocktake)
7. [Flow 24: Tra cứu sổ cái biến động kho (Audit Trail & Kế toán kho kép)](#flow-24-tra-cứu-sổ-cái-biến-động-kho-audit-trail)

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
- Tìm kiếm từ khóa `?q=` (2–50 ký tự, route kiểm tra): mã đơn `code` (ví dụ: `NP-261118-K3F9A2`, không phân biệt hoa thường), họ tên / email tài khoản, hoặc số điện thoại (so **chỉ phần chữ số**: `regexp_replace("shippingAddress"->>'phone', '[^0-9]', '', 'g') LIKE %digits%`, chỉ khi có ≥ 3 chữ số).
- Endpoint: `GET /api/v1/orders/admin/list`, phân trang mặc định 20, tối đa 100.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION adminListOrders(request):
    brandSlug = request.brand.slug
    { page, take, skip } = parsePagination(request.query, 20, 100)
    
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
        term = escapeLike(searchQuery.trim())
        digits = searchQuery.replace(/\D/g, "")
        phoneMatchIds = (digits.length >= 3)
            ? $queryRaw`SELECT id FROM "Order" WHERE "brandSlug" = ${brandSlug}
                        AND regexp_replace("shippingAddress"->>'phone', '[^0-9]', '', 'g') LIKE ${'%' + digits + '%'}`
            : []
        whereCondition.OR = [
            { code: { contains: term, mode: "insensitive" } },
            ...(phoneMatchIds.length > 0 ? [{ id: { in: phoneMatchIds } }] : []),
            { user: { fullName: { contains: term, mode: "insensitive" } } },
            { user: { email: { contains: term, mode: "insensitive" } } }
        ]
    END IF

    [orders, total] = PARALLEL(
        Database.Order.findMany({
            where: whereCondition,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: skip,
            take: take,
            include: { items: true, user: { select: { id: true, email: true, fullName: true } } }
        }),
        Database.Order.count({ where: whereCondition })
    )

    RETURN sendSuccess(orders, { page, pageSize: take, total })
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
2. Trạng thái thanh toán đổi thành Đã thanh toán (`PAID`), ghi nhận thời điểm trả tiền (`paidAt = now()`), xoá hạn giữ hàng (`expiresAt = null`).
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

    Admin->>BE: PATCH /api/admin/orders/admin/{id}/confirm-payment (BFF)<br/>→ PATCH /api/v1/orders/admin/{id}/confirm-payment
    BE->>DB: 1. SELECT Order WHERE id = ... AND brandSlug = ... (+ items)
    Note over BE: 2. Đã PAID → 409 ALREADY_PAID<br/>assertTransition(orderStatus, 'CONFIRMED') → sai thì 409 INVALID_STATE_TRANSITION
    Note over BE: BẮT ĐẦU TRANSACTION
    BE->>DB: 3. UPDATE Order SET orderStatus = 'CONFIRMED',<br/>paymentStatus = 'PAID', paidAt = NOW(), expiresAt = NULL<br/>WHERE id = ... AND orderStatus = <trạng thái vừa đọc> AND paymentStatus != 'PAID'
    Note over BE: Không khớp dòng nào (bấm đúp, worker vừa huỷ) → 409 ORDER_STATE_CHANGED

    loop Từng mặt hàng (inLockOrder: theo variantId tăng dần, bỏ dòng variant đã xoá)
        BE->>Inv: sellReserved(variantId, quantity, orderId, userId)
        Inv->>DB: UPDATE ProductVariant<br/>SET stockQuantity = stockQuantity - qty,<br/>reservedQuantity = reservedQuantity - qty<br/>WHERE id = ...
        Inv->>DB: INSERT INTO InventoryMovement<br/>(delta: -qty, reason: 'SALE', orderId, userId)
    end

    Note over BE: COMMIT TRANSACTION THÀNH CÔNG!
    BE-->>Admin: HTTP 200 OK (đơn hàng sau khi cập nhật, kèm items)
```

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION confirmPayment(orderId, brandSlug, adminUserId):
    // 1. Đọc đơn (ngoài transaction), giới hạn trong shop
    order = Database.Order.findFirst({
        where: { id: orderId, brandSlug: brandSlug },
        include: { items: true }
    })
    IF order IS NULL:
        THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng")
    END IF

    // 2. Chặn chuyển đổi sai máy trạng thái
    IF order.paymentStatus == "PAID":
        THROW ApiError(409, "ALREADY_PAID", "Đơn hàng đã được thanh toán")
    END IF
    assertTransition(order.orderStatus, "CONFIRMED")   // sai → 409 INVALID_STATE_TRANSITION

    TRANSACTION tx:
        // 3. "Giành" đơn bằng UPDATE có điều kiện trạng thái vừa đọc (không đọc-rồi-ghi)
        claimed = tx.Order.updateMany({
            where: { id: order.id, orderStatus: order.orderStatus, paymentStatus: { not: "PAID" } },
            data: { orderStatus: "CONFIRMED", paymentStatus: "PAID", paidAt: NOW(), expiresAt: NULL }
        })
        IF claimed.count != 1:
            THROW ApiError(409, "ORDER_STATE_CHANGED", "Đơn hàng vừa được cập nhật bởi thao tác khác, vui lòng tải lại")
        END IF

        // 4. Biến hàng giữ chỗ thành hàng đã bán chính thức
        FOR EACH item IN inLockOrder(order.items):
            IF item.variantId IS NULL: CONTINUE // Biến thể đã bị xóa trước đó
            // sellReserved (inventory.service.ts): giảm đồng thời stockQuantity và reservedQuantity,
            // rồi ghi dòng sổ cái delta = -quantity, reason 'SALE', orderId, userId
            sellReserved(tx, item.variantId, item.quantity, order.id, adminUserId)
        END FOR
    COMMIT tx

    RETURN sendSuccess(updatedOrder)
END FUNCTION
```

---

## FLOW 20: ADMIN HỦY ĐƠN HÀNG & HOÀN KHO (CANCEL_RESTOCK)

### 1. Bối cảnh đời thực
Khách gọi điện xin hủy đơn hoặc admin phát hiện đơn hàng có địa chỉ giao hàng giả mạo (boom hàng). Admin bấm nút "Hủy đơn hàng".
Hệ thống phải xử lý thế nào để số lượng hàng hóa không bị thất thoát?
- **Nếu đơn chưa thanh toán (`PENDING_PAYMENT`):** Hàng mới chỉ giữ chỗ, chưa trừ kho vật lý $\rightarrow$ Chỉ cần giảm `reservedQuantity` xuống, giải phóng hàng cho khách khác mua.
- **Nếu đơn đã xác nhận (`CONFIRMED`):** Hàng đã bị trừ khỏi kho vật lý $\rightarrow$ Bắt buộc phải cộng trả lại số lượng vào `stockQuantity`, và **ghi ngay một bút toán hoàn kho `CANCEL_RESTOCK`** vào sổ cái kèm mã đơn và ID của nhân viên hủy!
- **Trạng thái tiền đi theo (ADR-031):** đã `PAID` → `REFUND_PENDING` (shop còn nợ khách; chuyển tiền lại xong thì admin bấm "Đã hoàn tiền" → `PATCH /api/v1/orders/admin/:id/refunded` → `REFUNDED`); chuyển khoản chưa trả `PENDING` → `EXPIRED`; COD giữ nguyên `UNPAID`.
- Endpoint: `PATCH /api/v1/orders/admin/:id/cancel` (không có lý do huỷ / ghi chú). Đơn `PROCESSING` trở đi không huỷ được (`ORDER_TRANSITIONS`).

### 2. Mã giả (Pseudocode)

```typescript
FUNCTION cancelOrder(orderId, brandSlug, adminUserId):
    order = Database.Order.findFirst({ where: { id: orderId, brandSlug }, include: { items: true } })
    IF order IS NULL: THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng") END IF

    assertTransition(order.orderStatus, "CANCELLED")   // chỉ từ PENDING_PAYMENT hoặc CONFIRMED
    wasHoldingReservation = (order.orderStatus == "PENDING_PAYMENT")

    TRANSACTION tx:
        // Chuyển đơn sang CANCELLED — chỉ khi đơn VẪN ở đúng trạng thái + trạng thái tiền vừa đọc
        claimed = tx.Order.updateMany({
            where: { id: order.id, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus },
            data: {
                orderStatus: "CANCELLED",
                paymentStatus: PAYMENT_AFTER_CANCEL[order.paymentStatus] ?? order.paymentStatus,  // PAID→REFUND_PENDING, PENDING→EXPIRED
                expiresAt: NULL
            }
        })
        IF claimed.count != 1:
            THROW ApiError(409, "ORDER_STATE_CHANGED", "Đơn hàng vừa được cập nhật bởi thao tác khác, vui lòng tải lại")
        END IF

        // Hoàn kho tương ứng
        FOR EACH item IN inLockOrder(order.items):
            IF NOT item.variantId: CONTINUE
            IF wasHoldingReservation:
                // Nhả giữ chỗ — không phải biến động kho vật lý nên không ghi sổ
                tx.executeRaw(`
                    UPDATE "ProductVariant" SET "reservedQuantity" = "reservedQuantity" - ${item.quantity}
                    WHERE "id" = ${item.variantId}
                `)
            ELSE:
                // restockCancelled: cộng lại stockQuantity + ghi sổ cái CANCEL_RESTOCK (orderId, userId)
                restockCancelled(tx, item.variantId, item.quantity, order.id, adminUserId)
            END IF
        END FOR
    COMMIT tx

    RETURN sendSuccess(updatedOrder)
END FUNCTION
```

---

## FLOW 21: ADMIN CẬP NHẬT TIẾN ĐỘ GIAO HÀNG (FULFILMENT)

### 1. Bối cảnh đời thực
1. **Đóng gói xuất kho:** Nhân viên đóng thùng carton, dán mã vận đơn và giao cho anh bưu tá $\rightarrow$ Đổi trạng thái từ `CONFIRMED` sang `PROCESSING` (Đang giao hàng).
2. **Giao hàng thành công:** Bưu tá giao tận tay khách, thu tiền mặt $\rightarrow$ Đổi trạng thái sang `COMPLETED` (Hoàn tất).
   - Nếu là đơn COD (`paymentStatus = 'UNPAID'`): Khách vừa đưa tiền mặt cho bưu tá. Hệ thống tự động kích hoạt nghiệp vụ kép:
     `paymentStatus = 'PAID'` và `paidAt = now()` để ghi nhận bưu tá đã thu hộ tiền thành công! (Đơn chuyển khoản đã `PAID` từ trước, giữ nguyên `paidAt` cũ.)
3. Endpoint: `PATCH /api/v1/orders/admin/:id/status` với body `{ status: 'PROCESSING' | 'COMPLETED' }` (giá trị khác → 422). Kho **không** bị đụng ở bước này.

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
FUNCTION updateFulfilmentStatus(orderId, brandSlug, targetStatus):
    order = Database.Order.findFirst({ where: { id: orderId, brandSlug } })
    IF order IS NULL: THROW ApiError(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn hàng") END IF

    // Kiểm tra tính hợp lệ của chuyển đổi
    assertTransition(order.orderStatus, targetStatus)

    // Tự động thu tiền COD khi đơn giao thành công
    collectsCodCash = (targetStatus == "COMPLETED" AND order.paymentStatus == "UNPAID")

    TRANSACTION tx:
        claimed = tx.Order.updateMany({
            where: { id: order.id, orderStatus: order.orderStatus },   // điều kiện trạng thái vừa đọc
            data: {
                orderStatus: targetStatus,
                ...(collectsCodCash && { paymentStatus: "PAID", paidAt: NOW() })
            }
        })
        IF claimed.count != 1:
            THROW ApiError(409, "ORDER_STATE_CHANGED", "Đơn hàng vừa được cập nhật bởi thao tác khác, vui lòng tải lại")
        END IF
    COMMIT tx

    RETURN sendSuccess(updatedOrder)
END FUNCTION
```

---

## FLOW 22: ADMIN ĐIỀU CHỈNH KHO HÀNG (DELTA ADJUSTMENT)

### 1. Bối cảnh đời thực
Trong quá trình vận hành cửa hàng, tồn kho trên kệ thường xuyên biến động ngoài luồng bán lẻ:
- **Nhập thêm hàng từ nhà cung cấp (`PURCHASE`):** Nhập thêm 50 bao hạt.
- **Hàng hỏng hóc, rơi vỡ (`DAMAGED`):** Nhân viên làm rơi vỡ 2 lọ sữa tắm, phải bỏ đi.
- **Khách đổi trả hàng (`RETURN`):** Khách mang đổi lại chiếc áo cho chó vì mặc chật.
- **Lý do khác (`OTHER`):** ghi rõ trong `note`.

Endpoint: `POST /api/v1/products/variants/:variantId/stock-movements` với body `{ type: 'ADJUST', delta, reason, note? }`. Route kiểm tra: `delta` là số nguyên khác 0; `reason` ∈ `ADJUST_REASONS` (`PURCHASE`, `DAMAGED`, `RETURN`, `OTHER`); chiều phải khớp lý do (`PURCHASE` / `RETURN` dương, `DAMAGED` âm); `note` ≤ 500 ký tự. `SALE`, `CANCEL_RESTOCK`, `OPENING` chỉ hệ thống ghi. Biến thể ngoài shop → 404.

### 2. Thách thức: Không được phép điều chỉnh kho thấp hơn số lượng đã hứa giữ cho khách!
Giả sử trên hệ thống có 10 sản phẩm, trong đó có **4 sản phẩm đang giữ chỗ cho khách chuyển khoản** (`reservedQuantity = 4`).
Nếu thủ kho lỡ tay nhập điều chỉnh giảm `-8` sản phẩm:
Tồn kho mới sẽ là $10 - 8 = 2$.
Con số 2 này **nhỏ hơn 4 chiếc đang giữ chỗ**! Điều này có nghĩa là khi khách chuyển khoản xong, cửa hàng sẽ không có đủ hàng để giao!
$\rightarrow$ Hệ thống sẽ ném lỗi ngay: `409 STOCK_BELOW_RESERVED: "Không thể đặt tồn kho thấp hơn 4 đang giữ cho đơn chờ thanh toán"`.

### 3. Mã giả (Pseudocode)

```typescript
// product.controller.ts → createStockMovement → adjustStockByAdmin (inventory.service.ts)
FUNCTION adjustStockByAdmin(tx, variantId, { type: "ADJUST", delta, reason, note }, adminUserId):
    // (Controller đã kiểm tra variantInShop: biến thể thuộc cây danh mục của shop)
    // 1. Khóa bi quan dòng biến thể để đọc dữ liệu chính xác nhất
    row = tx.queryRaw(`
        SELECT "stockQuantity", "reservedQuantity" 
        FROM "ProductVariant" WHERE "id" = ${variantId} 
        FOR UPDATE
    `)
    IF row IS NULL: THROW ApiError(404, "VARIANT_NOT_FOUND", "Không tìm thấy biến thể") END IF

    newStock = row.stockQuantity + delta

    // 2. Chặn không cho giảm dưới mức giữ chỗ
    IF newStock < row.reservedQuantity:
        THROW ApiError(409, "STOCK_BELOW_RESERVED",
            "Không thể đặt tồn kho thấp hơn " + row.reservedQuantity + " đang giữ cho đơn chờ thanh toán")
    END IF
    IF newStock > MAX_DB_INT:
        THROW ApiError(422, "VALIDATION_ERROR", "Tồn kho vượt giới hạn cho phép")
    END IF

    // 3. Cập nhật tồn kho mới
    tx.ProductVariant.update({ where: { id: variantId }, data: { stockQuantity: newStock } })

    // 4. Ghi bút toán sổ cái biến động kho (writeMovement: quantityAfter, sku đọc lại từ dòng variant)
    writeMovement(tx, { variantId, delta, reason, note, userId: adminUserId })

    RETURN variant sau khi cập nhật   // controller trả HTTP 201
END FUNCTION
```

---

## FLOW 23: ADMIN KIỂM KÊ KHO THỰC TẾ (STOCKTAKE)

### 1. Bối cảnh đời thực
Cuối mỗi tháng, chủ cửa hàng đi một vòng quanh các kệ hàng, cầm bảng kiểm kê và đếm từng món đồ ngoài thực tế.
Trên phần mềm đang báo còn 20 gói snack thưởng. Nhưng chủ shop đếm thực tế ngoài kệ chỉ thấy còn 17 gói (thất thoát 3 gói).
Thay vì bắt chủ shop phải tự tính nhẩm $17 - 20 = -3$ rồi nhập âm 3, màn hình Kiểm kê (`StockDialog`) cho phép nhập thẳng con số thực đếm: `countedQuantity = 17` — cùng endpoint `POST /api/v1/products/variants/:variantId/stock-movements` với body `{ type: 'STOCKTAKE', countedQuantity, note? }`.

### 2. Thuật toán tự động bù trừ
Hệ thống sẽ khóa dòng `FOR UPDATE`, tự động làm phép toán:
$$\text{delta} = \text{countedQuantity} - \text{stockQuantity hiện tại}$$
Ghi nhận một dòng sổ cái với lý do `STOCKTAKE` và cập nhật kho về đúng con số 17.

### 3. Mã giả (Pseudocode)

```typescript
// Cùng hàm adjustStockByAdmin, nhánh type = "STOCKTAKE"
FUNCTION adjustStockByAdmin(tx, variantId, { type: "STOCKTAKE", countedQuantity, note }, adminUserId):
    // Route đã kiểm tra countedQuantity là số nguyên 0..MAX_DB_INT (sai → 422 VALIDATION_ERROR)

    row = tx.queryRaw(`
        SELECT "stockQuantity", "reservedQuantity" 
        FROM "ProductVariant" WHERE "id" = ${variantId} 
        FOR UPDATE
    `)
    IF row IS NULL: THROW ApiError(404, "VARIANT_NOT_FOUND", "Không tìm thấy biến thể") END IF

    newStock = countedQuantity
    delta = newStock - row.stockQuantity

    // Kiểm tra an toàn giữ chỗ
    IF newStock < row.reservedQuantity:
        THROW ApiError(409, "STOCK_BELOW_RESERVED",
            "Không thể đặt tồn kho thấp hơn " + row.reservedQuantity + " đang giữ cho đơn chờ thanh toán")
    END IF

    // Cập nhật tồn kho theo số đếm thực tế
    tx.ProductVariant.update({ where: { id: variantId }, data: { stockQuantity: newStock } })

    // Ghi sổ cái kiểm kê
    writeMovement(tx, { variantId, delta, reason: "STOCKTAKE", note, userId: adminUserId })

    RETURN variant sau khi cập nhật   // controller trả HTTP 201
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
Mỗi dòng trong `InventoryMovement` đều có một cột số nguyên tự tăng `seq` (Sequence). Nhờ cột `seq` này, ngay cả khi 2 giao dịch diễn ra trong cùng 1 mili-giây, hệ thống vẫn biết chính xác giao dịch nào diễn ra trước, giao dịch nào diễn ra sau (dòng sổ được ghi trong lúc dòng variant đang bị khóa; `createdAt` thì không tin được vì là thời điểm **bắt đầu** transaction).

Endpoint: `GET /api/v1/products/variants/:variantId/stock-movements?page=&pageSize=` (admin, biến thể phải thuộc shop), hiển thị trong `StockDialog`.

### 3. Mã giả (Pseudocode)

```typescript
FUNCTION listStockMovements(request):
    variantId = request.params.variantId
    variantInShop(scope(request), variantId)   // ngoài shop → 404
    { page, take, skip } = parsePagination(request.query, 20, 100)

    [movements, total] = PARALLEL(
        Database.InventoryMovement.findMany({
            where: { variantId: variantId },
            orderBy: { seq: "desc" }, // Mới nhất lên đầu
            skip: skip,
            take: take,
            select: {
                id, delta, quantityAfter, reason, note, orderId, createdAt,
                user: { select: { id: true, fullName: true, email: true } },
                order: { select: { code: true } }   // admin mở đơn theo mã: /admin/don-hang?ma=…
            }
        }),
        Database.InventoryMovement.count({ where: { variantId: variantId } })
    )

    RETURN sendSuccess(movements, { page, pageSize: take, total })
END FUNCTION
```

---
*Kết thúc Tập 05. Bạn đã thành thục nghệ thuật quản trị đơn hàng và vận hành kho hàng chuẩn mực kế toán. Tiếp theo, hãy cùng khám phá phân hệ quản trị danh mục và sản phẩm tại [**Tập 06: QUẢN TRỊ CATALOG & SẢN PHẨM**](./06-ADMIN-CATALOG-VA-SAN-PHAM.md).*
