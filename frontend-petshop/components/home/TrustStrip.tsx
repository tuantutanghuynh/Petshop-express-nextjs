// [Giai đoạn 9 — Frontend: Khung Storefront, Mega Menu & Trang chủ | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Dải cam kết dịch vụ của cửa hàng hiển thị trên trang chủ.

// Danh sách các cam kết thực tế cửa hàng đang áp dụng (không ghi tích điểm hay hỗ trợ 24/7 như mockup).
const ITEMS = [
  { icon: '🩺', title: 'Kiến thức thú y', text: 'Bài viết có nguồn tham khảo' },
  { icon: '✔', title: 'Hàng chính hãng', text: 'Chọn lọc kỹ' },
  { icon: '☺', title: 'Bé cưng là trên hết', text: 'Tư vấn tận tâm' },
  { icon: '🧾', title: 'Theo dõi đơn', text: 'Xem lại trong tài khoản' },
  { icon: '☎', title: 'Hỗ trợ', text: 'Gọi / Zalo giờ hành chính' },
];

// Mobile gộp thành 1 khung 5 dòng có đường kẻ ngăn cách (tránh lẻ 1 thẻ khi chia 2 cột);
// từ breakpoint md trở lên hiển thị thành 5 thẻ nằm ngang trên cùng một hàng.
export function TrustStrip() {
  return (
    <section aria-label="Cam kết của cửa hàng" className="mx-auto max-w-page px-4 py-6 md:px-6">
      <ul className="flex flex-col divide-y divide-line rounded-card bg-surface-alt md:grid md:grid-cols-5 md:gap-3 md:divide-y-0 md:bg-transparent">
        {ITEMS.map((item) => (
          <li
            key={item.title}
            className="flex items-center gap-3 px-4 py-3 text-xs leading-[1.4] md:flex-col md:rounded-card md:bg-surface-alt md:p-3.5 md:text-center"
          >
            <span
              aria-hidden="true"
              className="w-7 shrink-0 text-center text-xl text-pink md:w-auto md:text-2xl"
            >
              {item.icon}
            </span>
            <span className="min-w-0">
              <b className="block text-sm text-ink">{item.title}</b>{item.text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
