// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang hiển thị các bài chính sách cửa hàng (/chinh-sach/[slug]) dựa trên danh sách trang nội dung tĩnh.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ContentPageView } from '../../../components/content/ContentPageView';
import { CONTENT_PAGES } from '../../../lib/settings';

type Props = {
  params: Promise<{ slug: string }>;
};

// Tìm cấu hình trang chính sách tương ứng với slug trên URL.
const policy = (slug: string) =>
  CONTENT_PAGES.find((p) => p.path === `/chinh-sach/${slug}`);

// Tạo metadata SEO cho trang chính sách; trả về noindex nếu không tìm thấy.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = policy((await params).slug);
  if (!page) {
    return { title: 'Không tìm thấy', robots: { index: false } };
  }

  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
  };
}

// Render nội dung trang chính sách hoặc chuyển sang 404 nếu slug không hợp lệ.
export default async function PolicyPage({ params }: Props) {
  const page = policy((await params).slug);
  if (!page) {
    notFound();
  }

  return <ContentPageView path={page.path} />;
}
