// [Giai đoạn 10 — Frontend Test: Catalog, Giỏ hàng, Checkout & Đánh giá] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử logic nghiệp vụ của khối "Thường mua kèm" (ADR-026):
 * - Mỗi dòng sản phẩm mặc định chọn biến thể rẻ nhất còn hàng (`defaultVariantId`).
 * - Tổng tiền và số lượng hiển thị trên nút mua chỉ tính các dòng đang được tick chọn
 *   và có biến thể thực sự mua được (`bundleSelection`).
 */

import { describe, expect, it } from 'vitest';
import {
  bundleSelection,
  defaultVariantId,
  type BundleLine,
} from '../lib/bundle';
import type { ProductVariant } from '../lib/types';

// Helper tạo biến thể sản phẩm mẫu với giá, tồn kho và số lượng đã giữ chỗ (reserved)
const variant = (
  id: string,
  price: number,
  stock = 5,
  reserved = 0,
): ProductVariant => ({
  id,
  sku: id,
  price,
  compareAtPrice: null,
  stockQuantity: stock,
  reservedQuantity: reserved,
  variantAttributes: { label: id },
  imageUrl: null,
});

// Helper tạo nhanh một dòng sản phẩm trong khối mua kèm, mặc định đang được tick chọn
const line = (over: Partial<BundleLine>): BundleLine => ({
  key: 'p',
  name: 'Pate',
  variants: [variant('a', 10_000)],
  variantId: 'a',
  checked: true,
  ...over,
});

// Nhóm kiểm thử chọn biến thể mặc định cho mỗi dòng sản phẩm mua kèm
describe('defaultVariantId', () => {
  // Bối cảnh: danh sách gồm biến thể đắt còn hàng (30k), rẻ nhất nhưng hết hàng (10k, stock=0), và giá trung bình còn hàng (20k)
  // Hành động: gọi `defaultVariantId`
  // Mong đợi: bỏ qua biến thể hết hàng và chọn biến thể rẻ nhất còn hàng (`mid`) bất kể thứ tự mảng
  it('picks the cheapest variant in stock, whatever the order', () => {
    expect(
      defaultVariantId([
        variant('big', 30_000),
        variant('small', 10_000, 0),
        variant('mid', 20_000),
      ]),
    ).toBe('mid');
  });

  // Bối cảnh: biến thể có tồn kho bằng đúng số lượng đã giữ chỗ (stock=2, reserved=2) hoặc mảng rỗng
  // Hành động: gọi `defaultVariantId`
  // Mong đợi: coi như không còn hàng bán được và trả về `null`
  it('counts reservations, and is null when nothing can be sold', () => {
    expect(defaultVariantId([variant('a', 10_000, 2, 2)])).toBeNull();
    expect(defaultVariantId([])).toBeNull();
  });
});

// Nhóm kiểm thử tính toán tổng tiền, số lượng và danh sách variantId của khối mua kèm
describe('bundleSelection', () => {
  // Bối cảnh: 2 dòng được tick chọn (sản phẩm chính chọn biến thể 140k, pate 10k) và 1 dòng bỏ tick (`checked: false`)
  // Hành động: gọi `bundleSelection(lines)`
  // Mong đợi: cộng đúng 2 dòng được tick theo giá biến thể đã chọn (`count: 2`, `total: 150_000`, `variantIds: ['m2', 'p1']`)
  it('adds up the ticked lines at the chosen variant price', () => {
    const lines = [
      line({
        key: 'main',
        variants: [variant('m1', 119_000), variant('m2', 140_000)],
        variantId: 'm2',
      }),
      line({
        key: 'pate',
        variants: [variant('p1', 10_000)],
        variantId: 'p1',
      }),
      line({
        key: 'cat',
        variants: [variant('c1', 70_000)],
        variantId: 'c1',
        checked: false,
      }),
    ];

    expect(bundleSelection(lines)).toEqual({
      count: 2,
      total: 150_000,
      variantIds: ['m2', 'p1'],
    });
  });

  // Bối cảnh: 3 dòng đều được tick nhưng lần lượt rơi vào tình huống hết hàng, `variantId: null`, và `variantId` không tồn tại
  // Hành động: gọi `bundleSelection(lines)`
  // Mong đợi: loại bỏ tất cả các dòng không mua được, trả về `count: 0`, `total: 0`, `variantIds: []`
  it('leaves out a ticked line whose variant is sold out or unknown', () => {
    const lines = [
      line({
        key: 'a',
        variants: [variant('x', 10_000, 0)],
        variantId: 'x',
      }),
      line({ key: 'b', variantId: null }),
      line({
        key: 'c',
        variants: [variant('y', 5_000)],
        variantId: 'gone',
      }),
    ];

    expect(bundleSelection(lines)).toEqual({
      count: 0,
      total: 0,
      variantIds: [],
    });
  });
});
