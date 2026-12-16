// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Trang giới thiệu (/gioi-thieu): hiển thị nội dung giới thiệu cửa hàng từ hệ thống trang nội dung.
import type { Metadata } from 'next';
import { ContentPageView } from '../../components/content/ContentPageView';
import { ABOUT_PAGE } from '../../lib/settings';

// Cấu hình metadata SEO lấy từ hằng số ABOUT_PAGE.
export const metadata: Metadata = {
  title: ABOUT_PAGE.title,
  description: ABOUT_PAGE.description,
  alternates: { canonical: ABOUT_PAGE.path },
};

// Component trang giới thiệu, ủy quyền render nội dung cho ContentPageView.
export default function AboutPage() {
  return <ContentPageView path={ABOUT_PAGE.path} />;
}
