// [Giai đoạn 7 — Frontend: Nền móng Next.js, API Client, SEO & UI lõi | Bước 7/11] Xem: docs/REBUILD_INDEX.md
// Component xuất dữ liệu có cấu trúc JSON-LD an toàn cho SEO.
import { serializeJsonLd } from '../../lib/jsonLd';

// Nơi duy nhất các trang nên dùng để nhúng structured data. Dữ liệu luôn đi qua serializeJsonLd
// nên giá trị lấy từ database (tiêu đề, tên sản phẩm, tác giả) không thể đóng thẻ <script>
// để chèn mã độc XSS như khi tự gọi JSON.stringify trong dangerouslySetInnerHTML.
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

export default JsonLd;
