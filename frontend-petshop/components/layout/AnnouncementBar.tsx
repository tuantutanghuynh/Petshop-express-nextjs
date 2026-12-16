// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 2/4] Xem: docs/REBUILD_INDEX.md
// Thanh thông báo màu xanh ngọc nằm trên cùng của phần đầu trang (header).

// Nội dung mặc định khi admin chưa cấu hình announcement_items trong /admin/cau-hinh.
// Chỉ nêu chính sách thực tế (COD, giữ hàng 24h khi chuyển khoản, tư vấn miễn phí), không ghi freeship hay đổi trả 30 ngày.
const DEFAULTS = [
  '🚚 Giao hàng toàn quốc · Thanh toán khi nhận hàng (COD)',
  '🏦 Chuyển khoản: giữ hàng 24 giờ',
  '💬 Tư vấn miễn phí qua điện thoại / Zalo',
];

// Hiển thị danh sách thông báo ngắn: trên điện thoại chỉ hiện dòng đầu, từ 1024px hiện đầy đủ.
export function AnnouncementBar({ items }: { items: string[] | null }) {
  const lines = items ?? DEFAULTS;

  return (
    <div className="bg-brand-ink text-[0.8rem] font-bold text-white">
      <div className="mx-auto flex min-h-8 max-w-page items-center justify-center gap-6 overflow-hidden px-4 whitespace-nowrap md:px-6 lg:justify-between">
        {lines.map((line, i) => (
          // Trên màn hình nhỏ chỉ hiện dòng đầu tiên; các dòng còn lại hiện từ breakpoint lg.
          <span key={i} className={i === 0 ? 'truncate' : 'hidden truncate lg:inline'}>
            {line}
          </span>
        ))}
      </div>
    </div>
  );
}
