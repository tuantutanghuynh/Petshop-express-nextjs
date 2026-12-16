// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Khối "Tìm theo phân loại" trên trang chủ, hiển thị các danh mục dạng hình tròn có thể cuộn ngang.

import Image from 'next/image';
import Link from 'next/link';
import type { CategoryCircle } from '../../lib/categoryCircles';
import { imageSrc } from '../../lib/storefront';
import { CategoryScroller } from './CategoryScroller';

// Hiển thị dải danh mục hình tròn lấy từ /admin/cau-hinh (lib/categoryCircles.ts; dùng 6 mục mặc định
// theo wireframe khi chưa lưu danh sách). Hỗ trợ vuốt trên điện thoại; mục chưa có ảnh sẽ hiện chữ cái đầu.
export function CategoryRow({ circles }: { circles: CategoryCircle[] }) {
  return (
    <section
      aria-labelledby="cat-title"
      className="mx-auto max-w-page px-4 md:px-6 py-6"
    >
      <h2
        id="cat-title"
        className="mb-5 text-center text-xl font-extrabold sm:text-2xl"
      >🐾 Tìm theo phân loại 🐾</h2>
      <CategoryScroller>
        <ul className="flex w-max min-w-full snap-x snap-mandatory justify-center gap-4 pb-2 lg:gap-8">
          {circles.map((c) => {
            const src = imageSrc(c.image);
            return (
              <li
                key={`${c.href}-${c.label}`}
                className="w-26 shrink-0 snap-start lg:w-35"
              >
                <Link
                  href={c.href}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  <span
                    aria-hidden="true"
                    className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-full border-2 border-line bg-mint text-3xl font-extrabold text-brand-deep transition-colors group-hover:border-pink group-hover:bg-mint-card"
                  >
                    {src ? (
                      <Image
                        src={src}
                        alt=""
                        fill
                        sizes="140px"
                        className="object-cover"
                      />
                    ) : c.label.charAt(0).toUpperCase()}
                  </span>
                  <span className="text-xs leading-[1.4] font-bold tracking-wide text-ink uppercase group-hover:text-pink-ink">
                    {c.label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </CategoryScroller>
    </section>
  );
}
