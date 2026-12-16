// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 4/4] Xem: docs/REBUILD_INDEX.md
// Trang chủ cửa hàng: tổng hợp banner, danh mục, khuyến mãi, sản phẩm mới, bài viết và dữ liệu SEO.
import type { Metadata } from 'next';
import { CategoryRow } from '../components/home/CategoryRow';
import { FeatureStrip } from '../components/home/FeatureStrip';
import { FeaturedProducts } from '../components/home/FeaturedProducts';
import { Hero } from '../components/home/Hero';
import { HeroSlider } from '../components/home/HeroSlider';
import { LatestPosts } from '../components/home/LatestPosts';
import { PromoCards } from '../components/home/PromoCards';
import { TrustStrip } from '../components/home/TrustStrip';
import { JsonLd } from '../components/seo/JsonLd';
import { organizationJsonLd } from '../lib/seo/structuredData';
import { HOME_TITLE, SITE_DESCRIPTION, SITE_NAME, siteUrl } from '../lib/site';
import { HERO_SLIDES_KEY, LEGACY_HERO_KEYS, parseHeroSlides } from '../lib/heroSlides';
import { CATEGORY_CIRCLES_KEY, parseCategoryCircles } from '../lib/categoryCircles';
import { SETTING_KEYS, parseCategoryImages } from '../lib/settings';
import { parsePromo } from '../lib/storefront';
import { getNewestProducts } from '../services/catalog';
import { getLatestPosts, getSettings, getShopInfo } from '../services/content';

// Metadata cho trang chủ (nhóm tìm kiếm điều hướng); tiêu đề mặc định kế thừa từ root layout.
export const metadata: Metadata = {
  alternates: { canonical: '/' },
  openGraph: {
    url: '/',
    title: HOME_TITLE,
    description: SITE_DESCRIPTION,
  },
};

// Hiển thị đủ 2 hàng trên lưới 6 cột màn hình lớn (cũng chia chẵn cho lưới 2, 3 và 4 cột).
const FEATURED_COUNT = 12;

// Danh sách khoá cấu hình cho 5 thẻ khuyến mãi trên trang chủ.
const PROMO_KEYS = [1, 2, 3, 4, 5].map((n) => `homepage_promo_${n}`);

// Trích xuất kết quả từ Promise.allSettled; nếu một khối bị lỗi thì ghi log và trả null
// để phần còn lại của trang chủ vẫn hiển thị bình thường.
function settled<T>(result: PromiseSettledResult<T>, label: string): T | null {
  if (result.status === 'fulfilled') {
    return result.value;
  }
  console.error(`homepage: could not load ${label}`, result.reason);
  return null;
}

// Trang chủ tải song song cấu hình, sản phẩm nổi bật, bài viết mới và thông tin cửa hàng.
export default async function HomePage() {
  const [[settingsRes, productsRes, postsRes], shop] = await Promise.all([
    Promise.allSettled([
      getSettings([
        ...LEGACY_HERO_KEYS,
        HERO_SLIDES_KEY,
        ...PROMO_KEYS,
        SETTING_KEYS.categoryImages,
        CATEGORY_CIRCLES_KEY,
      ]),
      getNewestProducts(FEATURED_COUNT),
      getLatestPosts(3),
    ]),
    getShopInfo(), // không ném lỗi (trả về đối tượng rỗng khi thất bại)
  ]);

  const settings = settled(settingsRes, 'settings') ?? {};
  const heroSlides = parseHeroSlides(settings);
  const base = siteUrl();

  // Schema chỉ mô tả đúng thông tin hiển thị trên trang: sameAs lấy từ mạng xã hội đã cấu hình,
  // chưa thêm SearchAction vì chưa có trang tìm kiếm công khai.
  const organization = organizationJsonLd(base, shop);
  const website = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${base}/#website`,
    name: SITE_NAME,
    url: base,
    inLanguage: 'vi',
    publisher: { '@id': `${base}/#organization` },
  };

  return (
    <main id="main">
      <JsonLd data={organization} />
      <JsonLd data={website} />
      {heroSlides.length > 1 ? (
        <HeroSlider slides={heroSlides} />
      ) : (
        <Hero content={heroSlides[0]} />
      )}
      <FeatureStrip />
      <CategoryRow
        circles={parseCategoryCircles(
          settings[CATEGORY_CIRCLES_KEY],
          parseCategoryImages(settings[SETTING_KEYS.categoryImages]),
        )}
      />
      <PromoCards promos={PROMO_KEYS.map((k) => parsePromo(settings[k]))} />
      <FeaturedProducts products={settled(productsRes, 'products')} />
      <TrustStrip />
      <LatestPosts posts={settled(postsRes, 'posts')} />
    </main>
  );
}
