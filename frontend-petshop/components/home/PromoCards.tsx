// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Hiển thị các thẻ ưu đãi và banner bộ sưu tập trên trang chủ do admin cấu hình.

import Image from 'next/image';
import Link from 'next/link';
import { imageSrc, promoLines, type Promo } from '../../lib/storefront';

// Cấu hình bảng màu cố định theo từng vị trí (slot) để đảm bảo đúng nhận diện thương hiệu.
type Style = {
  bg: string;
  big: string;
  sub: string;
  btn: string;
};

// Bảng màu theo wireframe home.html mục 4–5: chữ thường dùng tông đậm để đạt độ tương phản >= 4.5:1,
// còn chữ số/tiêu đề lớn có thể dùng màu xanh ngọc hoặc hồng tươi.
const STYLES: Style[] = [
  {
    bg: 'bg-pink-bg',
    big: 'text-pink',
    sub: 'text-pink-ink',
    btn: 'bg-pink text-white',
  },
  {
    bg: 'bg-yellow-bg',
    big: 'text-orange-ink',
    sub: 'text-yellow-ink',
    btn: 'bg-yellow text-ink',
  },
  {
    bg: 'bg-mint-card',
    big: 'text-brand',
    sub: 'text-brand-deep',
    btn: 'bg-brand-ink text-white',
  },
  {
    bg: 'bg-peach',
    big: 'text-brand-deep',
    sub: 'text-body',
    btn: 'bg-orange-ink text-white',
  },
  {
    bg: 'bg-lavender',
    big: 'text-orange-text',
    sub: 'text-body',
    btn: 'bg-purple text-white',
  },
];

// Cố định cột từ breakpoint md trở lên để slot bị ẩn vẫn giữ nguyên vị trí trống,
// tránh làm các thẻ khác giãn tràn hàng (luôn giữ bố cục 3 cột và 2 cột).
const COL_START = [
  'md:col-start-1',
  'md:col-start-2',
  'md:col-start-3',
  'md:col-start-1',
  'md:col-start-2',
];

type Slot = {
  promo: Promo;
  slot: number;
};

// Dùng whitespace-nowrap để nút "Mua ngay" không bị xuống dòng trên màn hình nhỏ 320px.
const BUTTON =
  'mt-2 inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-5 text-[0.95rem] font-bold';

// Ảnh minh họa bên phải thẻ: tự cắt vừa khung (object-cover) hoặc hiện ô mờ giữ dáng khi chưa có ảnh.
function Art({
  src,
  sizes,
  minHeight,
}: {
  src: string | null;
  sizes: string;
  minHeight: string;
}) {
  return (
    <div className={`relative h-full ${minHeight} overflow-hidden rounded-card bg-white/40`}>
      {src ? (
        <Image src={src} alt="" fill sizes={sizes} className="object-cover" />
      ) : (
        <span
          aria-hidden="true"
          className="grid h-full place-items-center text-4xl opacity-30"
        >🐾</span>
      )}
    </div>
  );
}

// Chữ nổi bật kiểu "MUA 1" / "TẶNG 1": dòng thứ hai nhỏ hơn theo thiết kế wireframe.
function BigText({ text, className }: { text: string; className: string }) {
  const [first, second] = promoLines(text);

  return (
    <span
      className={`block text-[clamp(2rem,1.4rem+2vw,2.6rem)] leading-[1.3] font-extrabold whitespace-nowrap ${className}`}
    >
      <span className="block">{first}</span>
      {second && <span className="block text-[0.55em]">{second}</span>}
    </span>
  );
}

// Thẻ ưu đãi thuộc hàng 3 cột (slot 1–3).
function Card({ promo, slot }: Slot) {
  const s = STYLES[slot];

  return (
    // Ở khoảng 768–1023px mỗi cột khá hẹp nên xếp ảnh xuống dưới chữ, từ lg mới xếp ngang 2 cột.
    <Link
      href={promo.href}
      className={`grid min-h-45 grid-cols-[1.1fr_1fr] items-center gap-2 rounded-panel p-5 md:grid-cols-1 lg:grid-cols-[1.1fr_1fr] ${s.bg} ${COL_START[slot]}`}
    >
      <div className="flex min-w-0 flex-col items-start gap-1">
        {promo.big && <BigText text={promo.big} className={s.big} />}
        <h3 className="text-lg leading-[1.3] font-extrabold text-ink">{promo.title}</h3>
        {promo.subtitle && <p className={`text-sm ${s.sub}`}>{promo.subtitle}</p>}
        <span className={`${BUTTON} ${s.btn}`}>{promo.cta ?? 'Mua ngay'}</span>
      </div>
      <Art
        src={imageSrc(promo.image)}
        sizes="(min-width: 1024px) 220px, (min-width: 768px) 30vw, 40vw"
        minHeight="min-h-35 md:min-h-28 lg:min-h-35"
      />
    </Link>
  );
}

// Banner rộng thuộc hàng 2 cột (slot 4–5): nhãn nhỏ ở trên và tiêu đề lớn có màu ở dưới.
function Banner({ promo, slot }: Slot) {
  const s = STYLES[slot];

  return (
    <Link
      href={promo.href}
      className={`grid min-h-40 grid-cols-[1fr_1fr] items-center gap-3 rounded-panel px-6 py-5 ${s.bg} ${COL_START[slot]}`}
    >
      <div className="flex min-w-0 flex-col items-start gap-1">
        {promo.big && <small className="text-sm font-bold text-ink">{promo.big}</small>}
        {/* Đặt màu chữ trên từng dòng span vì globals.css gán màu ink cho h3 ngoài layer Tailwind. */}
        <h3 className="text-[clamp(1.3rem,1rem+1.2vw,1.8rem)] leading-[1.3] font-extrabold">
          {promoLines(promo.title).map((line, i) => (
            <span key={i} className={`block ${s.big}`}>
              {line}
            </span>
          ))}
        </h3>
        {promo.subtitle && <p className={`text-sm ${s.sub}`}>{promo.subtitle}</p>}
        <span className={`${BUTTON} ${s.btn}`}>{promo.cta ?? 'Khám phá'}</span>
      </div>
      <Art
        src={imageSrc(promo.image)}
        sizes="(min-width: 768px) 340px, 45vw"
        minHeight="min-h-32"
      />
    </Link>
  );
}

// Render các slot ưu đãi (homepage_promo_1..5 từ /admin/cau-hinh); bỏ qua các slot trống hoặc đã tắt.
export function PromoCards({ promos }: { promos: (Promo | null)[] }) {
  const slots: Slot[] = promos.flatMap((promo, slot) => (promo ? [{ promo, slot }] : []));

  if (slots.length === 0) {
    return null;
  }

  // Tách 3 slot đầu thành hàng thẻ nhỏ và 2 slot sau thành hàng banner rộng.
  const cards = slots.filter((s) => s.slot < 3);
  const banners = slots.filter((s) => s.slot >= 3);

  return (
    <section
      aria-label="Ưu đãi và bộ sưu tập"
      className="mx-auto flex max-w-page flex-col gap-4 px-4 py-2 md:px-6"
    >
      {cards.length > 0 && (
        <div className="grid gap-4 md:grid-cols-3">
          {cards.map((s) => (
            <Card key={s.slot} {...s} />
          ))}
        </div>
      )}
      {banners.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {banners.map((s) => (
            <Banner key={s.slot} {...s} />
          ))}
        </div>
      )}
    </section>
  );
}
