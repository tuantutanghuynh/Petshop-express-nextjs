'use client';

// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Slider hero tự động chuyển slide trên trang chủ theo chuẩn WAI-ARIA, hỗ trợ bàn phím và vuốt cảm ứng.

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { nextIndex, type HeroContent } from '../../lib/heroSlides';
import {
  useDocumentHidden,
  usePrefersReducedMotion,
} from '../../lib/useMediaState';
import { HeroSlideView } from './Hero';

const AUTOPLAY_MS = 6000;
const SWIPE_PX = 40;
const ctrl =
  'grid size-11 shrink-0 place-items-center rounded-full bg-surface/90 text-ink shadow-card hover:bg-surface';

// Hero tự động chuyển slide đạt chuẩn trợ năng (WAI-ARIA carousel). Toàn bộ slide có sẵn trong HTML từ server
// và xếp chồng vào một ô grid để chiều cao khớp slide cao nhất (chuyển slide không gây giật bố cục);
// slide ẩn được đặt inert. Tự phát tạm dừng khi rê chuột, focus vào trong, ẩn tab, nhấn ⏸,
// hoặc theo mặc định khi người dùng bật chế độ giảm chuyển động.
export function HeroSlider({ slides }: { slides: HeroContent[] }) {
  const n = slides.length;
  const [index, setIndex] = useState(0);
  // null = hành vi mặc định (tự chạy trừ khi người dùng bật prefers-reduced-motion)
  const [choice, setChoice] = useState<boolean | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const reduced = usePrefersReducedMotion();
  const hidden = useDocumentHidden();
  const startX = useRef<number | null>(null);
  const autoplay = choice ?? !reduced;
  const running = autoplay && !hovered && !focused && !hidden;

  // Thiết lập bộ đếm tự động chuyển sang slide kế tiếp khi slider đang ở trạng thái chạy.
  useEffect(() => {
    if (!running) {
      return;
    }
    const timer = setInterval(
      () => setIndex((i) => nextIndex(i, n, 1)),
      AUTOPLAY_MS,
    );
    return () => clearInterval(timer);
  }, [running, n]);

  // Chuyển sang slide trước (-1) hoặc slide sau (1).
  const go = (dir: -1 | 1) => setIndex((i) => nextIndex(i, n, dir));

  // Lưu tọa độ ngang khi bắt đầu kéo/vuốt để nhận diện cử chỉ chuyển slide.
  const onPointerDown = (e: PointerEvent) => {
    startX.current = e.clientX;
  };

  // Kiểm tra khoảng cách vuốt ngang khi thả tay; vượt ngưỡng SWIPE_PX sẽ chuyển slide.
  const onPointerUp = (e: PointerEvent) => {
    if (startX.current === null) {
      return;
    }
    const dx = e.clientX - startX.current;
    startX.current = null;
    if (Math.abs(dx) >= SWIPE_PX) {
      go(dx < 0 ? 1 : -1);
    }
  };

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Nổi bật"
      className="relative overflow-hidden bg-mint touch-pan-y"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        // Chỉ tắt trạng thái focus khi tiêu điểm rời hẳn khỏi toàn bộ section slider.
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setFocused(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          go(-1);
        }
        if (e.key === 'ArrowRight') {
          go(1);
        }
      }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      <div className="grid" aria-live={running ? 'off' : 'polite'}>
        {slides.map((s, i) => {
          const active = i === index;
          return (
            <div
              key={i}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} / ${n}`}
              inert={!active}
              aria-hidden={!active}
              className={`[grid-area:1/1] bg-mint transition-opacity duration-300 motion-reduce:transition-none ${active ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
            >
              <HeroSlideView
                content={s}
                headingId={`hero-title-${i}`}
                level={i === 0 ? 'h1' : 'h2'}
                priority={i === 0}
                textClassName="lg:pb-16"
              />
            </div>
          );
        })}
      </div>

      <div className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-2 px-4">
        <button
          type="button"
          className={ctrl}
          onClick={() => go(-1)}
          aria-label="Slide trước"
        >‹</button>
        <ol className="hidden items-center sm:flex">
          {slides.map((s, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Slide ${i + 1}: ${s.title}`}
                aria-current={i === index ? 'true' : undefined}
                className="grid size-11 place-items-center"
              >
                <span
                  aria-hidden="true"
                  className={`block size-2.5 rounded-full ${i === index ? 'bg-brand-ink' : 'bg-ink/30'}`}
                />
              </button>
            </li>
          ))}
        </ol>
        <span className="min-w-12 rounded-full bg-surface/90 px-2 py-1 text-center text-sm font-bold tabular-nums sm:hidden">{index + 1} / {n}</span>
        <button
          type="button"
          className={ctrl}
          onClick={() => setChoice(!autoplay)}
          aria-pressed={!autoplay}
          aria-label={autoplay ? 'Dừng tự chuyển slide' : 'Tự chuyển slide'}
        >{autoplay ? '⏸' : '▶'}</button>
        <button
          type="button"
          className={ctrl}
          onClick={() => go(1)}
          aria-label="Slide sau"
        >›</button>
      </div>
    </section>
  );
}
