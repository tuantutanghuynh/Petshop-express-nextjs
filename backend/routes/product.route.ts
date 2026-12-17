// [Giai đoạn 4 — Backend: Catalog Sản phẩm, Biến thể & Sổ kho Ledger | Bước 7/8] Xem: docs/REBUILD_INDEX.md
// Khai báo các route API cho danh mục sản phẩm (công khai cho storefront và quản trị cho admin).

import { Router } from 'express';
import { body, query, type Meta, type ValidationChain } from 'express-validator';
import { isImageUrl } from '../utils/imageUrl';
import { PRODUCT_SORTS, toSearchText } from '../utils/searchText';
import validate from '../middlewares/validate';
import authenticate from '../middlewares/authenticate';
import requireRole from '../middlewares/requireRole';
import resolveBrand from '../middlewares/resolveBrand';
import * as ctrl from '../controllers/product.controller';
import * as reviewCtrl from '../controllers/review.controller';
import { REVIEW_SORTS } from '../constants/review';
import { MAX_RELATED } from '../services/productRelated.service';
import { PRODUCT_STATUS_VALUES, MAX_DB_INT } from '../constants/product';
import { ADJUST_REASONS, MOVEMENT_REASON, STOCK_MOVEMENT_TYPE } from '../constants/inventory';

const router = Router();

// Các route admin bị giới hạn trong shop theo X-Brand-Slug: resolveBrand chạy sau cùng
// (sau bước kiểm tra token, quyền và validate dữ liệu rẻ hơn) để từ chối sớm mà không
// chạm DB; tài nguyên nằm ngoài cây danh mục của shop sẽ trả về 404 (spec 2026-11-04).
const admin = [authenticate, requireRole('admin')];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Quy tắc kiểm tra định dạng slug sản phẩm.
const slugRule = (rule: ValidationChain) =>
  rule
    .isString()
    .isLength({ max: 120 })
    .matches(SLUG)
    .withMessage('Slug chỉ gồm a-z, 0-9 và dấu - giữa các chữ (tối đa 120 ký tự)');

// Quy tắc kiểm tra tên sản phẩm.
const nameRule = (rule: ValidationChain) =>
  rule
    .isString()
    .trim()
    .isLength({ min: 1, max: 200 })
    .withMessage('Tên sản phẩm từ 1 đến 200 ký tự');

// Bộ quy tắc dùng chung cho các trường tùy chọn của sản phẩm.
const productFieldRules = () => [
  body('brand')
    .optional({ values: 'null' })
    .isString()
    .trim()
    .isLength({ max: 100 })
    .withMessage('Thương hiệu tối đa 100 ký tự'),
  body('description')
    .optional({ values: 'null' })
    .isString()
    .isLength({ max: 20_000 })
    .withMessage('Mô tả tối đa 20.000 ký tự'),
  body('status').optional().isIn(PRODUCT_STATUS_VALUES),
  body('attributes')
    .optional()
    .custom((v) => typeof v === 'object' && v !== null && !Array.isArray(v))
    .withMessage('Thông số không hợp lệ'),
];

// Bộ quy tắc dùng khi cập nhật một phần thông tin sản phẩm (PATCH).
const productPatchRules = () => [
  nameRule(body('name').optional()),
  slugRule(body('slug').optional()),
  body('categoryId').optional().isString().notEmpty(),
  ...productFieldRules(),
];

// Lấy phần tử tương ứng trong mảng variants[] từ meta.path (ví dụ "variants[2].sku").
function rowOf({ req, path }: Meta): { id?: unknown } | undefined {
  const index = /^variants\[(\d+)\]/.exec(path)?.[1];
  return index === undefined ? undefined : req.body?.variants?.[Number(index)];
}

// ---- [Giai đoạn 4 — Bước 4.1] Nhóm route đọc công khai và quản trị ----------------------------
// Bắt buộc khai báo `/admin/...` và `/resolve/...` trước `/:slug`. Express khớp route theo
// thứ tự khai báo nên nếu đảo ngược, từ "admin" sẽ bị hiểu nhầm là slug sản phẩm và trả 404.

// Danh sách sản phẩm công khai: hỗ trợ tìm kiếm (q), sắp xếp (sort) và lọc thương hiệu (brand).
// q phải là chuỗi đơn (tránh ?q=a&q=b thành mảng) và còn ít nhất 2 ký tự sau khi chuẩn hóa.
// Chỉ dùng validator, không dùng sanitizer vì Express 5 đặt req.query là read-only.
router.get(
  '/',
  [
    query('q')
      .optional()
      .custom((v) => typeof v === 'string' && v.length <= 100 && toSearchText(v).length >= 2)
      .withMessage('Từ khoá tìm kiếm phải có từ 2 đến 100 ký tự'),
    query('sort').optional().isIn(PRODUCT_SORTS).withMessage('Kiểu sắp xếp không hợp lệ'),
    query('brand')
      .optional()
      .custom((v) => typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 100)
      .withMessage('Thương hiệu phải có từ 1 đến 100 ký tự'),
    validate,
  ],
  ctrl.list,
);

router.get('/admin/list', ...admin, resolveBrand, ctrl.adminList);
router.get('/admin/:id', ...admin, resolveBrand, ctrl.adminGet);

// [Giai đoạn 4 — Bước 4.3] Ánh xạ slug cũ sang slug hiện tại của sản phẩm đang bán để storefront redirect 308 (ADR-018).
router.get('/resolve/:slug', ctrl.resolve);

// [Giai đoạn 6C — Mở rộng sau khi làm Đánh giá] Lấy danh sách đánh giá đã duyệt của sản phẩm đang bán kèm thống kê số sao (ADR-027).
router.get(
  '/:slug/reviews',
  [
    query('rating')
      .optional({ values: 'falsy' })
      .isInt({ min: 1, max: 5 })
      .withMessage('Số sao không hợp lệ'),
    query('hasImages')
      .optional({ values: 'falsy' })
      .isIn(['true', 'false'])
      .withMessage('Giá trị không hợp lệ'),
    query('sort')
      .optional({ values: 'falsy' })
      .isIn([...REVIEW_SORTS])
      .withMessage('Cách sắp xếp không hợp lệ'),
    validate,
  ],
  reviewCtrl.publicList,
);

router.get('/:slug', ctrl.getBySlug);

// ---- [Giai đoạn 4 — Bước 4.1] Nhóm route ghi dữ liệu sản phẩm & biến thể (admin) --------------

// Tạo mới sản phẩm cùng biến thể và ảnh ban đầu. Giá bắt buộc là số nguyên không âm trong
// giới hạn Int của DB để tránh chuỗi bị biến thành NaN hoặc giá âm làm sai tổng tiền đơn hàng.
router.post(
  '/',
  ...admin,
  [
    body('categoryId').isString().notEmpty().withMessage('Chọn danh mục'),
    nameRule(body('name')),
    slugRule(body('slug')),
    ...productFieldRules(),
    body('variants').isArray({ min: 1 }).withMessage('Sản phẩm phải có ít nhất một biến thể'),
    body('variants.*.sku')
      .isString()
      .trim()
      .isLength({ min: 1, max: 64 })
      .withMessage('SKU từ 1 đến 64 ký tự'),
    body('variants.*.label')
      .optional()
      .isString()
      .isLength({ max: 100 })
      .withMessage('Nhãn biến thể tối đa 100 ký tự'),
    body('variants.*.price').isInt({ min: 0, max: MAX_DB_INT }),
    body('variants.*.compareAtPrice')
      .optional({ nullable: true })
      .isInt({ min: 0, max: MAX_DB_INT }),
    body('variants.*.stockQuantity').optional().isInt({ min: 0, max: MAX_DB_INT }),
    body('variants.*.imageUrl')
      .optional({ values: 'null' })
      .custom(isImageUrl)
      .withMessage('Link ảnh phải bắt đầu bằng https://'),
    body('images').optional().isArray(),
    body('images.*.url').custom(isImageUrl).withMessage('Link ảnh phải bắt đầu bằng https://'),
    validate,
  ],
  resolveBrand,
  ctrl.create,
);

// Thêm một biến thể mới cho sản phẩm đã có.
router.post(
  '/:id/variants',
  ...admin,
  [
    body('sku')
      .isString()
      .trim()
      .isLength({ min: 1, max: 64 })
      .withMessage('SKU từ 1 đến 64 ký tự'),
    body('price').isInt({ min: 0, max: MAX_DB_INT }).withMessage('Giá không hợp lệ'),
    body('compareAtPrice').optional({ nullable: true }).isInt({ min: 0, max: MAX_DB_INT }),
    body('stockQuantity').optional().isInt({ min: 0, max: MAX_DB_INT }),
    body('label')
      .optional()
      .isString()
      .isLength({ max: 100 })
      .withMessage('Nhãn biến thể tối đa 100 ký tự'),
    validate,
  ],
  resolveBrand,
  ctrl.addVariant,
);

router.delete('/variants/:variantId', ...admin, resolveBrand, ctrl.removeVariant);

router.patch(
  '/:id',
  ...admin,
  [...productPatchRules(), validate],
  resolveBrand,
  ctrl.update,
);

// [Giai đoạn 4 — Bước 4.3] Lưu toàn bộ form admin (thông tin sản phẩm + danh sách biến thể) trong 1 request.
// Dòng có `id` sẽ cập nhật biến thể đã lưu (trường bỏ trống được giữ nguyên); dòng chưa có `id`
// sẽ tạo biến thể mới và giữ đúng vị trí chỉ số để trả lỗi theo từng dòng (ví dụ variants[2].sku).
const isNewRow = (value: unknown, meta: Meta) => !rowOf(meta)?.id;

router.patch(
  '/:id/with-variants',
  ...admin,
  [
    ...productPatchRules(),
    body('variants').isArray({ max: 200 }).withMessage('Danh sách biến thể không hợp lệ'),
    body('variants.*').isObject().withMessage('Biến thể không hợp lệ'),
    body('variants.*.id')
      .optional()
      .isString()
      .isLength({ min: 1, max: 64 })
      .withMessage('Mã biến thể không hợp lệ'),
    body('variants.*.sku')
      .custom(
        (v, meta) =>
          !isNewRow(v, meta) ||
          (typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 64),
      )
      .withMessage('SKU từ 1 đến 64 ký tự'),
    // Phải tách thành chain riêng: nếu gắn optional() chung chain trên sẽ vô hiệu hóa rule bắt buộc.
    body('variants.*.sku').optional().trim(),
    body('variants.*.price')
      .custom((v, meta) => !isNewRow(v, meta) || v !== undefined)
      .withMessage('Giá không hợp lệ')
      .bail()
      .optional()
      .isInt({ min: 0, max: MAX_DB_INT })
      .withMessage('Giá không hợp lệ'),
    body('variants.*.compareAtPrice')
      .optional({ nullable: true })
      .isInt({ min: 0, max: MAX_DB_INT })
      .withMessage('Giá gạch không hợp lệ'),
    body('variants.*.label')
      .optional()
      .isString()
      .isLength({ max: 100 })
      .withMessage('Nhãn biến thể tối đa 100 ký tự'),
    body('variants.*.stockQuantity')
      .custom((v, meta) => v === undefined || isNewRow(v, meta))
      .withMessage('Không sửa tồn kho của biến thể đã lưu ở đây')
      .bail()
      .optional()
      .isInt({ min: 0, max: MAX_DB_INT })
      .withMessage('Tồn đầu không hợp lệ'),
    validate,
  ],
  resolveBrand,
  ctrl.updateWithVariants,
);

// Cập nhật giá và nhãn của một biến thể. Không cho phép sửa stockQuantity ở đây vì ghi đè
// giá trị tuyệt đối sẽ làm mất các đơn bán phát sinh giữa lúc đọc và lúc lưu (ADR-007);
// gửi stockQuantity sẽ trả về 422 để client cũ báo lỗi rõ ràng thay vì bị bỏ qua âm thầm.
router.patch(
  '/variants/:variantId',
  ...admin,
  [
    body('price').optional().isInt({ min: 0, max: MAX_DB_INT }),
    body('label')
      .optional()
      .isString()
      .isLength({ max: 100 })
      .withMessage('Nhãn biến thể tối đa 100 ký tự'),
    body('compareAtPrice').optional({ nullable: true }).isInt({ min: 0, max: MAX_DB_INT }),
    body('stockQuantity')
      .not()
      .exists()
      .withMessage('Không sửa tồn kho ở đây — dùng POST /products/variants/:id/stock-movements'),
    validate,
  ],
  resolveBrand,
  ctrl.updateVariant,
);

// ---- [Giai đoạn 4 — Bước 4.2] Sổ kho Inventory Ledger (ADJUST / STOCKTAKE / lịch sử) ----------
// Ghi nhận biến động tồn kho vào sổ kho: ADJUST (nhập/hỏng/trả hàng theo delta) hoặc
// STOCKTAKE (kiểm kê theo số đếm thực tế). SALE, CANCEL_RESTOCK và OPENING chỉ do hệ thống ghi.
const IN_REASONS: unknown[] = [MOVEMENT_REASON.PURCHASE, MOVEMENT_REASON.RETURN];
const OUT_REASONS: unknown[] = [MOVEMENT_REASON.DAMAGED];
const isAdjust = body('type').equals(STOCK_MOVEMENT_TYPE.ADJUST);
const isStocktake = body('type').equals(STOCK_MOVEMENT_TYPE.STOCKTAKE);

router.post(
  '/variants/:variantId/stock-movements',
  ...admin,
  [
    body('type').isIn(Object.values(STOCK_MOVEMENT_TYPE)),
    body('delta')
      .if(isAdjust)
      .isInt({ min: -MAX_DB_INT, max: MAX_DB_INT })
      .custom((v) => Number(v) !== 0)
      .withMessage('Số lượng thay đổi phải là số nguyên khác 0')
      .bail()
      // Dấu của delta phải khớp với chiều nhập/xuất của lý do; riêng OTHER chấp nhận cả hai chiều.
      .custom(
        (v, { req }) =>
          !(OUT_REASONS.includes(req.body.reason) && Number(v) > 0) &&
          !(IN_REASONS.includes(req.body.reason) && Number(v) < 0),
      )
      .withMessage('Nhập hàng và khách trả hàng là số dương, hàng hỏng là số âm'),
    body('reason').if(isAdjust).isIn(ADJUST_REASONS).withMessage('Lý do không hợp lệ'),
    body('countedQuantity')
      .if(isStocktake)
      .isInt({ min: 0, max: MAX_DB_INT })
      .withMessage('Số đếm được không hợp lệ'),
    body('note').optional({ nullable: true }).isString().isLength({ max: 500 }),
    validate,
  ],
  resolveBrand,
  ctrl.createStockMovement,
);

router.get(
  '/variants/:variantId/stock-movements',
  ...admin,
  resolveBrand,
  ctrl.listStockMovements,
);

// ---- [Giai đoạn 4 — Bước 4.1] Quản lý ảnh sản phẩm --------------------------------------------
// Quản lý từng ảnh riêng lẻ thay vì gửi đè toàn bộ mảng ảnh, tránh trường hợp một request lỗi
// vô tình xóa sạch toàn bộ ảnh của sản phẩm.
router.post(
  '/:id/images',
  ...admin,
  [
    body('url').custom(isImageUrl).withMessage('Link ảnh phải bắt đầu bằng https://').trim(),
    body('altText')
      .optional({ values: 'null' })
      .isString()
      .isLength({ max: 200 })
      .withMessage('Mô tả ảnh tối đa 200 ký tự'),
    validate,
  ],
  resolveBrand,
  ctrl.addImage,
);

router.patch(
  '/images/:imageId',
  ...admin,
  [
    body('position').optional().isInt({ min: 0, max: 1000 }),
    body('altText')
      .optional({ values: 'null' })
      .isString()
      .isLength({ max: 200 })
      .withMessage('Mô tả ảnh tối đa 200 ký tự'),
    validate,
  ],
  resolveBrand,
  ctrl.updateImage,
);

router.put(
  '/:id/images/order',
  ...admin,
  [
    body('ids').isArray({ min: 1, max: 200 }).withMessage('Danh sách ảnh không hợp lệ'),
    body('ids.*').isString().withMessage('Mã ảnh không hợp lệ'),
    validate,
  ],
  resolveBrand,
  ctrl.updateImageOrder,
);

router.delete('/images/:imageId', ...admin, resolveBrand, ctrl.removeImage);

// ---- [Giai đoạn 4 — Bước 4.3] "Thường mua kèm" (ProductRelated) & Xóa sản phẩm ----------------
// Cập nhật danh sách "Thường mua kèm" (ADR-026): tối đa MAX_RELATED sản phẩm, không trùng, không tự chọn mình.
router.put(
  '/:id/related',
  ...admin,
  [
    body('ids')
      .isArray({ max: MAX_RELATED })
      .withMessage(`Chọn tối đa ${MAX_RELATED} sản phẩm`)
      .bail()
      .custom((ids: unknown[]) => new Set(ids).size === ids.length)
      .withMessage('Có sản phẩm bị chọn trùng')
      .bail()
      .custom((ids: unknown[], { req }) => !ids.includes(req.params?.id))
      .withMessage('Không chọn chính sản phẩm này'),
    body('ids.*')
      .isString()
      .withMessage('Mã sản phẩm không hợp lệ')
      .bail()
      .isLength({ min: 1, max: 64 })
      .withMessage('Mã sản phẩm không hợp lệ'),
    validate,
  ],
  resolveBrand,
  ctrl.updateRelated,
);

router.delete('/:id', ...admin, resolveBrand, ctrl.remove);

export default router;
