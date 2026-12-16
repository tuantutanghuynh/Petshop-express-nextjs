// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Các hàm chuẩn hoá dữ liệu gửi API và ánh xạ lỗi lưu sản phẩm dùng chung cho màn hình tạo và sửa.

import {
  attributeValues,
  normalizeErrorKeys,
  parseMoney,
  variantChanges,
  type ProductFormValues,
  type VariantForm,
} from '../../../lib/adminProducts';
import { fieldErrors } from '../../../lib/forms';
import type { ApiError } from '../../../lib/types';
import type { SaveResult } from './ProductForm';

// Chuyển một dòng biến thể trên form sang payload gửi lên API.
export function variantBody(r: VariantForm) {
  return {
    sku: r.sku.trim(),
    ...(r.label.trim() && { label: r.label.trim() }),
    price: parseMoney(r.price) ?? 0,
    compareAtPrice: r.compareAtPrice.trim() ? parseMoney(r.compareAtPrice) : null,
    stockQuantity: Number(r.stock.trim() || 0),
  };
}

// Giữ nguyên thứ tự từng dòng biến thể của form sửa để đường dẫn lỗi ("variants[2].price") khớp đúng dòng.
// Với biến thể đã lưu, chỉ gửi các trường có thay đổi để giá chưa sửa không ghi đè giá mới hơn trên server.
export function variantRows(before: VariantForm[], after: VariantForm[]) {
  const changes = new Map(variantChanges(before, after).map((c) => [c.id, c.body]));
  return after.map((r) => (r.id === null ? variantBody(r) : { id: r.id, ...changes.get(r.id) }));
}

// Gom và chuẩn hoá các trường thông tin chính cùng danh sách thuộc tính của sản phẩm.
export function productFields(
  v: ProductFormValues,
  defs: { attributeKey: string; attributeType: string }[],
) {
  return {
    categoryId: v.categoryId,
    name: v.name.trim(),
    brand: v.brand.trim() || null,
    description: v.description.trim() || null,
    status: v.status,
    attributes: attributeValues(v.attributes, defs),
  };
}

// Chuyển lỗi từ API thành SaveResult: lỗi 422 gắn vào từng trường, trùng slug gắn vào ô slug,
// các lỗi còn lại hiển thị thành thông báo chung ở đầu form.
export function errorResult(error: ApiError | null, fallback: string): SaveResult {
  if (!error) {
    return { message: fallback };
  }
  if (error.code === 'VALIDATION_ERROR') {
    const errors = normalizeErrorKeys(fieldErrors(error.details));
    return Object.keys(errors).length > 0 ? { errors } : { message: error.message };
  }
  if (error.code === 'SLUG_TAKEN') {
    return { errors: { slug: error.message } };
  }
  return { message: error.message || fallback };
}
