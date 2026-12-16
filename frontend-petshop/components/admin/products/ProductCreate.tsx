'use client';

// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Màn hình tạo mới sản phẩm trong trang quản trị (/admin/san-pham/moi).

import { useRouter } from 'next/navigation';
import type { ProductFormValues } from '../../../lib/adminProducts';
import type { AdminProduct } from '../../../lib/types';
import { ProductForm } from './ProductForm';
import { jsonBody, productApi, refreshProducts } from './productApi';
import { errorResult, productFields, variantBody } from './productSave';

// Giá trị mặc định cho form tạo sản phẩm mới; luôn khởi đầu ở trạng thái nháp.
const EMPTY: ProductFormValues = {
  name: '',
  slug: '',
  brand: '',
  description: '',
  status: 'draft',
  categoryId: '',
  attributes: {},
  variants: [
    {
      id: null,
      label: '',
      sku: '',
      price: '',
      compareAtPrice: '',
      stock: '0',
      reserved: 0,
    },
  ],
};

// Trang /admin/san-pham/moi: gửi thông tin sản phẩm, các biến thể (kèm tồn kho ban đầu)
// và danh sách hình ảnh trong một request duy nhất. Sản phẩm mới bắt đầu ở trạng thái nháp
// để tránh hiển thị sản phẩm chưa hoàn thiện ra cửa hàng.
export function ProductCreate() {
  const router = useRouter();

  return (
    <ProductForm
      mode="create"
      initial={EMPTY}
      initialImages={[]}
      onSave={async (v, images, defs) => {
        const res = await productApi<AdminProduct>(
          '',
          jsonBody('POST', {
            ...productFields(v, defs),
            slug: v.slug,
            variants: v.variants.map(variantBody),
            images: images.map((img, position) => ({
              url: img.url,
              altText: img.altText.trim() || null,
              position,
            })),
          }),
        );

        if (res.error || !res.data) {
          return errorResult(res.error, 'Chưa tạo được sản phẩm, vui lòng thử lại.');
        }

        // Làm mới cache danh sách sản phẩm rồi chuyển sang trang chi tiết sản phẩm vừa tạo.
        await refreshProducts();
        router.replace(`/admin/san-pham/${res.data.id}?da-tao=1`);
        return null;
      }}
    />
  );
}
