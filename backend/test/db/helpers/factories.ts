// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ hàm factory tạo dữ liệu mẫu cho các bài test cơ sở dữ liệu.
 *
 * Mỗi hàm tạo ra bản ghi hợp lệ tối giản nhất và cho phép bài test chỉ ghi đè đúng
 * những trường cần quan tâm — giúp code test đọc tự nhiên như "một sản phẩm tồn kho 3"
 * thay vì một khối setup dài dòng. Bộ đếm `seq` tự tăng đảm bảo mọi slug, email, SKU
 * luôn duy nhất trong suốt lần chạy test.
 */
import bcrypt from 'bcryptjs';
import prisma from '../../../services/prisma';
import { signAccessToken } from '../../../services/jwt.service';
import { PRODUCT_STATUS } from '../../../constants/product';
import { recordOpening } from '../../../services/inventory.service';
import { refreshMinPrice } from '../../../services/catalog.service';
import { toSearchText } from '../../../utils/searchText';

// Bộ đếm tăng dần dùng để sinh hậu tố duy nhất cho email, slug và SKU
let seq = 0;
const next = () => ++seq;

// Slug gian hàng mặc định mà ứng dụng phục vụ.
// Middleware `resolveBrand` nhận một danh mục GỐC (`parentId = null`) có slug trùng với
// header `X-Brand-Slug`; các sản phẩm sẽ nằm trong các danh mục con của danh mục gốc này.
export const BRAND = 'petshop';

/**
 * Tạo danh mục gốc (thương hiệu) và một danh mục con để chứa sản phẩm.
 * Có tính idempotent (dùng `upsert`): các bài stress test tạo mới sản phẩm ở từng vòng lặp
 * nhưng đều thuộc chung một gian hàng, nên brand chỉ cần tạo một lần rồi tái sử dụng.
 */
export async function createBrand(slug = BRAND) {
  const root = await prisma.category.upsert({
    where: { slug },
    create: { name: `Brand ${slug}`, slug },
    update: {},
  });

  const child = await prisma.category.upsert({
    where: { slug: `${slug}-thuc-an` },
    create: {
      name: `Thức ăn ${slug}`,
      slug: `${slug}-thuc-an`,
      parentId: root.id,
    },
    update: {},
  });

  return { root, child };
}

/**
 * Tạo một tài khoản người dùng mẫu kèm mật khẩu gốc và JWT access token đã ký sẵn.
 * Dùng bcrypt cost = 4 (thấp) để chạy test nhanh: chỉ cần hàm so sánh mật khẩu hoạt động,
 * còn dùng cost 10 sẽ tốn thêm ~70ms cho mỗi user được tạo.
 */
export async function createUser(
  overrides: {
    email?: string;
    password?: string;
    role?: string;
    fullName?: string;
  } = {},
) {
  const n = next();
  const password = overrides.password ?? 'Secret#123';

  const user = await prisma.user.create({
    data: {
      email: overrides.email ?? `user${n}@example.com`,
      passwordHash: await bcrypt.hash(password, 4),
      fullName: overrides.fullName ?? `User ${n}`,
      role: overrides.role ?? 'customer',
    },
  });

  return {
    ...user,
    password,
    token: signAccessToken({ sub: user.id, role: user.role }),
  };
}

// Tiện ích tạo nhanh một tài khoản quản trị viên (role = 'admin')
export const createAdmin = () => createUser({ role: 'admin' });

type VariantInput = {
  price?: number;
  stock?: number;
  reserved?: number;
  sku?: string;
};

/**
 * Tạo một sản phẩm kèm một hoặc nhiều biến thể.
 * Giá tiền là số nguyên theo đơn vị VND đúng như thiết kế schema.
 */
export async function createProduct(
  categoryId: string,
  opts: {
    status?: string;
    name?: string;
    slug?: string;
    brand?: string;
    variants?: VariantInput[];
    createdAt?: Date;
  } = {},
) {
  const n = next();
  const variants = opts.variants ?? [{}];
  const name = opts.name ?? `Pate mèo ${n}`;

  const product = await prisma.product.create({
    data: {
      categoryId,
      name,
      searchName: toSearchText(name),
      slug: opts.slug ?? `pate-meo-${n}`,
      status: opts.status ?? PRODUCT_STATUS.ACTIVE,
      ...(opts.brand && { brand: opts.brand }),
      ...(opts.createdAt && { createdAt: opts.createdAt }),
      variants: {
        create: variants.map((v, i) => ({
          sku: v.sku ?? `SKU-${n}-${i}`,
          variantKey: v.sku ?? `SKU-${n}-${i}`,
          price: v.price ?? 50_000,
          stockQuantity: v.stock ?? 10,
          reservedQuantity: v.reserved ?? 0,
        })),
      },
    },
    include: { variants: { orderBy: { sku: 'asc' } } },
  });

  // Ghi bút toán tồn kho đầu kỳ và tính lại giá thấp nhất giống hệt luồng API tạo sản phẩm
  // (ADR-007, ADR-011), đảm bảo các bất biến về sổ kho (ledger) và `minPrice` luôn đúng.
  await prisma.$transaction(async (tx) => {
    for (const v of product.variants)
      await recordOpening(tx, v.id, null);
    await refreshMinPrice(tx, product.id);
  });

  return product;
}

/**
 * Thêm thẳng các dòng sản phẩm vào giỏ hàng của người dùng ở tầng DB (bỏ qua tầng HTTP).
 * Dùng cho các bài test tập trung kiểm tra luồng đặt hàng/checkout thay vì test API giỏ hàng.
 */
export async function fillCart(
  userId: string,
  lines: { variantId: string; quantity: number }[],
  brandSlug = BRAND,
) {
  const cart = await prisma.cart.upsert({
    where: { userId_brandSlug: { userId, brandSlug } },
    create: { userId, brandSlug },
    update: {},
  });

  for (const line of lines) {
    await prisma.cartItem.upsert({
      where: {
        cartId_variantId: { cartId: cart.id, variantId: line.variantId },
      },
      create: {
        cartId: cart.id,
        variantId: line.variantId,
        quantity: line.quantity,
      },
      update: { quantity: line.quantity },
    });
  }

  return cart;
}

// Thông tin địa chỉ giao hàng mẫu hợp lệ dùng chung cho các bài test tạo đơn hàng
export const validShipping = {
  fullName: 'Nguyễn Thị Ánh',
  phone: '0901234567',
  addressLine: '12 Lê Lợi, Phường Bến Nghé',
  city: 'TP. Hồ Chí Minh',
};

// Tạo body request đặt hàng hợp lệ với phương thức thanh toán mặc định là 'COD'
export function orderBody(paymentMethod: 'COD' | 'BANK_TRANSFER' = 'COD') {
  return { paymentMethod, shippingAddress: validShipping };
}
