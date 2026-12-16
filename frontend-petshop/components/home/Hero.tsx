// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Khối hero đầu trang chủ và bố cục slide dùng chung giữa hero tĩnh với HeroSlider.

import Image from 'next/image';
import Link from 'next/link';
import type { HeroContent } from '../../lib/heroSlides';

export type { HeroContent };

type ViewProps = {
  content: HeroContent;
  headingId: string;
  level: 'h1' | 'h2';
  priority: boolean;
  textClassName?: string;
};

// Bố cục hero dùng chung — nội dung bên trái, ảnh đặt trên nền hai mảng vàng + san hô bên phải —
// cho cả hero tĩnh lẫn từng slide trong slider. Chỉ slide đầu dùng <h1> và ưu tiên tải ảnh cao (LCP),
// các slide sau dùng <h2> cùng cỡ chữ và tải ảnh lười (lazy).
export function HeroSlideView({
  content,
  headingId,
  level: Heading,
  priority,
  textClassName = '',
}: ViewProps) {
  return (
    <div className="grid lg:min-h-[420px] lg:grid-cols-2">
      {/* Cột chữ căn theo khung trang (--container-page), còn cột ảnh tràn sát mép màn hình như wireframe.
          Padding tính theo % của cột này (bằng nửa trang) nên lề bên là 100% - nửa khung (tránh dùng 100vw vì tính cả thanh cuộn). */}
      <div
        className={`flex flex-col justify-center gap-4 px-4 py-6 md:px-6 lg:py-10 lg:pr-10 lg:pl-[max(1.5rem,calc(100%-var(--container-page)/2+1.5rem))] ${textClassName}`}
      >
        {content.badge && (
          <span className="w-fit rounded-full bg-pink-bg px-3 py-1 text-xs font-bold text-pink-ink">
            {content.badge}
          </span>
        )}
        <Heading
          id={headingId}
          className="text-[clamp(1.75rem,1.2rem+2.6vw,3rem)] leading-[1.3] font-extrabold"
        >
          {content.title}
          {content.accent && (
            <span className="block text-brand-deep">{content.accent}</span>
          )}
        </Heading>
        {content.subtitle && <p className="max-w-prose">{content.subtitle}</p>}
        <div className="flex flex-wrap gap-3">
          <Link
            href={content.ctaHref}
            className="inline-flex min-h-12 items-center rounded-full bg-brand-ink px-6 font-bold text-white hover:bg-brand-deep"
          >
            {content.ctaLabel}
          </Link>
          {content.cta2 && (
            <Link
              href={content.cta2.href}
              className="inline-flex min-h-12 items-center rounded-full border-2 border-brand-ink bg-surface px-6 font-bold text-brand-ink hover:bg-mint"
            >
              {content.cta2.label}
            </Link>
          )}
        </div>
      </div>

      {/* Hai mảng nền vàng + san hô với ảnh phủ phía trên (là phần tử LCP khi có ảnh).
          Khi không có ảnh chỉ mang tính trang trí nhưng vẫn giữ trên điện thoại theo đúng wireframe. */}
      <div
        aria-hidden={content.image ? undefined : true}
        className="relative grid min-h-60 grid-cols-2 sm:min-h-80 lg:min-h-[420px]"
      >
        <div className="bg-yellow-hero" />
        <div className="bg-coral" />
        {content.image && (
          <Image
            src={content.image}
            alt=""
            fill
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="object-contain p-4"
            {...(priority
              ? { fetchPriority: 'high' as const }
              : { loading: 'lazy' as const })}
          />
        )}
      </div>
    </div>
  );
}

// Hero tĩnh (một slide duy nhất): dùng chung HeroSlideView trong section có tiêu đề hero-title.
export function Hero({ content }: { content: HeroContent }) {
  return (
    <section aria-labelledby="hero-title" className="overflow-hidden bg-mint">
      <HeroSlideView
        content={content}
        headingId="hero-title"
        level="h1"
        priority
      />
    </section>
  );
}
