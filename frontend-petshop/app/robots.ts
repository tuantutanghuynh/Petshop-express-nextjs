// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 10/11] Xem: docs/REBUILD_INDEX.md
// Endpoint sinh nội dung robots.txt động theo tên miền hiện tại của website.
import type { MetadataRoute } from 'next';
import { buildRobots } from '../lib/seo/robots';
import { siteUrl } from '../lib/site';

// Thay thế file tĩnh public/robots.txt cũ (từng hardcode tên miền cũ trỏ crawler sang sitemap
// của trang khác). Quy tắc chi tiết được định nghĩa và unit test trong lib/seo/robots.ts.
export default function robots(): MetadataRoute.Robots {
  return buildRobots(siteUrl());
}
