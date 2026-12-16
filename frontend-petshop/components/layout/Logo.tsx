// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Hiển thị logo thương hiệu ở header và footer theo đúng quy chuẩn nhận diện.

import Image from 'next/image';
import Link from 'next/link';
import { BRAND_LOGO, LOGO_HORIZONTAL_SIZE, LOGO_ICON_SIZE } from '../../lib/brand';
import { SITE_NAME, SITE_TAGLINE } from '../../lib/site';

type Props = {
  placement?: 'header' | 'footer';
};

// Dùng nguyên file logo thương hiệu (brand guide v1.0: không đổi màu, không gõ lại chữ).
// Kích thước tối thiểu là 140px cho logo ngang và 32px cho icon: ở header màn hình nhỏ (<400px)
// chỉ hiện icon để nhường chỗ cho menu, tìm kiếm và giỏ hàng; từ 400px hiện logo ngang cao 32px,
// từ 640px cao 40px. Ở footer luôn đủ chỗ cho logo ngang. Ảnh chỉ mang tính trang trí, tên nằm ở aria-label.
export function Logo({ placement = 'header' }: Props) {
  const isHeader = placement === 'header';

  return (
    <Link
      href="/"
      className="flex min-h-11 min-w-11 shrink-0 items-center"
      aria-label={`${SITE_NAME} – ${SITE_TAGLINE} – Trang chủ`}
    >
      {isHeader && (
        <Image
          src={BRAND_LOGO.icon}
          alt=""
          width={LOGO_ICON_SIZE.width}
          height={LOGO_ICON_SIZE.height}
          unoptimized
          className="h-10 w-auto min-[400px]:hidden"
        />
      )}
      <Image
        src={BRAND_LOGO.horizontal}
        alt=""
        width={LOGO_HORIZONTAL_SIZE.width}
        height={LOGO_HORIZONTAL_SIZE.height}
        unoptimized
        className={isHeader ? 'hidden h-8 w-auto min-[400px]:block sm:h-10' : 'h-10 w-auto'}
      />
    </Link>
  );
}
