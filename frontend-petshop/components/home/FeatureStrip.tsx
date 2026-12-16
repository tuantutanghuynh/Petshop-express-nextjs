// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Dải 3 cam kết dịch vụ ngắn gọn đặt ngay phía dưới khối hero trên trang chủ.

// Ba cam kết đặt dưới hero — chỉ nêu những dịch vụ shop đang thực sự áp dụng
// (theo design/README.md: không ghi ngưỡng miễn phí vận chuyển hay đổi trả 30 ngày khi chưa có chính sách).
const FEATURES = [
  {
    icon: '🚚',
    title: 'Giao toàn quốc',
    text: 'Thanh toán khi nhận hàng',
    bg: 'bg-brand-ink',
  },
  {
    icon: '🛡',
    title: 'Chuyển khoản an toàn',
    text: 'Giữ hàng cho bạn 24 giờ',
    bg: 'bg-orange-ink',
  },
  {
    icon: '💬',
    title: 'Tư vấn miễn phí',
    text: 'Gọi lại trong giờ làm việc',
    bg: 'bg-purple',
  },
];

// Hiển thị dải cam kết: trên điện thoại xếp 1 hàng 3 cột (icon phía trên, chữ căn giữa) cho gọn;
// từ breakpoint md trở lên chuyển icon sang bên cạnh chữ.
export function FeatureStrip() {
  return (
    <ul className="mx-auto grid max-w-page grid-cols-3 gap-2 border-b border-line px-4 py-4 md:gap-3 md:border-b-0 md:px-6">
      {FEATURES.map((f) => (
        <li
          key={f.title}
          className="flex min-w-0 flex-col items-center gap-2 text-center text-xs leading-[1.4] text-muted md:flex-row md:justify-center md:gap-3 md:text-left md:text-sm md:text-ink"
        >
          <span
            aria-hidden="true"
            className={`grid size-9 shrink-0 place-items-center rounded-full text-white md:size-10 ${f.bg}`}
          >
            {f.icon}
          </span>
          <span className="min-w-0">
            <b className="block text-[13px] leading-[1.3] text-ink md:text-sm">{f.title}</b>{f.text}
          </span>
        </li>
      ))}
    </ul>
  );
}
