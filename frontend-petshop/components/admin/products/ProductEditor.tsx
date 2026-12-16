'use client';

// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Trang chỉnh sửa chi tiết sản phẩm trong admin (/admin/san-pham/[id]),
// hỗ trợ cập nhật thông tin chung, biến thể, ảnh, sản phẩm mua kèm và xoá sản phẩm.

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ProductFormValues } from '../../../lib/adminProducts';
import { productPath } from '../../../lib/seo/structuredData';
import type { AdminProduct, ProductImage } from '../../../lib/types';
import type { ImageItem, ImageOps } from './ImageList';
import { ProductForm } from './ProductForm';
import { RelatedPicker } from './RelatedPicker';
import { jsonBody, productApi, refreshProducts } from './productApi';
import { errorResult, productFields, variantRows } from './productSave';

type Load =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'error' }
  | { state: 'ready'; product: AdminProduct; version: number };

// Gọi API lấy chi tiết sản phẩm và gắn kèm version để reset form sau mỗi lần lưu.
async function fetchProduct(id: string, version: number): Promise<Load> {
  const res = await productApi<AdminProduct>(`/admin/${encodeURIComponent(id)}`);
  if (res.data) {
    return { state: 'ready', product: res.data, version };
  }
  return res.error?.code === 'PRODUCT_NOT_FOUND'
    ? { state: 'missing' }
    : { state: 'error' };
}

// Chuyển dữ liệu sản phẩm từ API sang định dạng giá trị ban đầu của ProductForm.
function toForm(p: AdminProduct): ProductFormValues {
  return {
    name: p.name,
    slug: p.slug,
    brand: p.brand ?? '',
    description: p.description ?? '',
    status: p.status,
    categoryId: p.categoryId,
    attributes: Object.fromEntries(
      Object.entries(p.attributes ?? {}).map(([k, v]) => [k, String(v)]),
    ),
    variants: p.variants.map((x) => ({
      id: x.id,
      label: x.variantAttributes.label ?? '',
      sku: x.sku,
      price: String(x.price),
      compareAtPrice: x.compareAtPrice === null ? '' : String(x.compareAtPrice),
      stock: String(x.stockQuantity),
      reserved: x.reservedQuantity,
    })),
  };
}

// Chuyển bản ghi ảnh từ API sang cấu trúc item dùng trong ImageList.
const toImage = (i: ProductImage): ImageItem => ({
  id: i.id,
  url: i.url,
  altText: i.altText ?? '',
});

// Lấy thông báo lỗi từ kết quả API hoặc dùng câu thông báo mặc định nếu thất bại.
const failure = (res: { error: { message: string } | null }, fallback: string) => (
  res.error ? res.error.message || fallback : null
);

// Giao diện chỉnh sửa sản phẩm tại /admin/san-pham/[id].
// Thông tin sản phẩm và các biến thể sửa/thêm mới được lưu chung trong một request khi bấm
// "Lưu thay đổi" (thành công toàn bộ hoặc không lưu gì); riêng xoá biến thể và mọi thao tác
// ảnh được lưu ngay lập tức.
export function ProductEditor({ id }: { id: string }) {
  const router = useRouter();
  const justCreated = useSearchParams().get('da-tao') === '1';
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [notice, setNotice] = useState<string | null>(
    justCreated ? 'Đã tạo sản phẩm.' : null,
  );

  // Tải thông tin sản phẩm theo id; dùng cờ active để tránh cập nhật state sau khi unmount.
  useEffect(() => {
    let active = true;
    fetchProduct(id, 0).then((next) => active && setLoad(next));
    return () => {
      active = false;
    };
  }, [id]);

  if (load.state === 'loading') {
    return (
      <div
        aria-busy="true"
        aria-label="Đang tải sản phẩm"
        className="h-64 animate-pulse rounded-card bg-surface"
      />
    );
  }

  if (load.state === 'missing') {
    return (
      <p className="rounded-card border border-line bg-surface p-4">
        Không tìm thấy sản phẩm. <Link
          href="/admin/san-pham"
          className="inline-flex min-h-11 items-center font-bold text-brand-ink underline"
        >
          Về danh sách
        </Link>
      </p>
    );
  }

  if (load.state === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card bg-pink-bg px-4 py-3 text-sm text-pink-ink"
      >
        Chưa tải được sản phẩm.
        <button
          type="button"
          onClick={() => fetchProduct(id, 0).then(setLoad)}
          className="min-h-11 rounded-full border border-pink-ink px-4 font-bold"
        >
          Thử lại
        </button>
      </div>
    );
  }

  const { product, version } = load;
  const initial = toForm(product);
  const touched = async () => refreshProducts();

  // Các thao tác thêm, sửa mô tả, sắp xếp và xoá ảnh (lưu trực tiếp lên server ngay khi đổi).
  const imageOps: ImageOps = {
    add: async (url) => {
      const res = await productApi<ProductImage>(
        `/${product.id}/images`,
        jsonBody('POST', { url }),
      );
      if (!res.data) {
        return res.error?.message ?? 'Chưa thêm được ảnh';
      }
      await touched();
      return toImage(res.data);
    },
    setAlt: async (imageId, altText) =>
      failure(
        await productApi(
          `/images/${imageId}`,
          jsonBody('PATCH', { altText: altText || null }),
        ),
        'Chưa lưu được mô tả ảnh',
      ),
    reorder: async (next) => {
      const failed = failure(
        await productApi(
          `/${product.id}/images/order`,
          jsonBody('PUT', { ids: next.map((i) => i.id) }),
        ),
        'Chưa đổi được thứ tự ảnh',
      );
      if (!failed) {
        await touched();
      }
      return failed;
    },
    remove: async (imageId) => {
      const failed = failure(
        await productApi(`/images/${imageId}`, { method: 'DELETE' }),
        'Chưa xoá được ảnh',
      );
      if (!failed) {
        await touched();
      }
      return failed;
    },
  };

  // Xác nhận trước khi xoá vĩnh viễn sản phẩm và điều hướng về trang danh sách nếu thành công.
  async function onDelete() {
    if (
      !window.confirm(
        `Xoá vĩnh viễn «${product.name}»? Sản phẩm đã có người mua nên chuyển sang Lưu trữ thay vì xoá.`,
      )
    ) {
      return;
    }
    const failed = failure(
      await productApi(`/${product.id}`, { method: 'DELETE' }),
      'Chưa xoá được sản phẩm',
    );
    if (failed) {
      return setNotice(failed);
    }
    await refreshProducts();
    router.replace('/admin/san-pham');
  }

  return (
    <div className="flex flex-col gap-4">
      {product.status === 'active' && (
        <Link
          href={productPath(product.slug)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center self-start font-bold text-brand-ink underline"
        >
          Xem trên web ↗
        </Link>
      )}
      <ProductForm
        // Tăng version sau mỗi lần lưu để form khởi tạo lại từ đúng dữ liệu server đang giữ.
        key={version}
        mode="edit"
        initial={initial}
        initialImages={product.images.map(toImage)}
        wasActive={product.status === 'active'}
        notice={notice}
        imageOps={imageOps}
        onDelete={onDelete}
        onRemoveVariant={async (variantId) => {
          const failed = failure(
            await productApi(`/variants/${variantId}`, { method: 'DELETE' }),
            'Chưa xoá được biến thể',
          );
          if (!failed) {
            await touched();
          }
          return failed;
        }}
        onSave={async (v, _images, defs) => {
          setNotice(null);
          // Chỉ gửi trường slug khi người dùng có thay đổi để tránh tạo redirect thừa.
          const body = {
            ...productFields(v, defs),
            ...(v.slug !== initial.slug && { slug: v.slug }),
            variants: variantRows(initial.variants, v.variants),
          };
          const res = await productApi<AdminProduct>(
            `/${product.id}/with-variants`,
            jsonBody('PATCH', body),
          );
          if (res.error) {
            return errorResult(res.error, 'Chưa lưu được sản phẩm.');
          }
          await refreshProducts();
          const next = await fetchProduct(product.id, version + 1);
          setLoad(next);
          setNotice('Đã lưu thay đổi.');
          return null;
        }}
      />
      <RelatedPicker productId={product.id} initial={product.related ?? []} />
    </div>
  );
}
