// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Khối cam kết mua hàng hiển thị dưới nút mua để giải đáp nhanh về thanh toán, đổi trả và tư vấn.

import Link from 'next/link';
import { zaloHref } from '../../lib/settings';

type Props = {
  shippingPolicyPath: string | null;
  zalo?: string;
};

// Đặt dưới nút mua để trả lời các câu hỏi thường gặp (thanh toán, đổi trả, liên hệ tư vấn)
// khi khách đang cân nhắc. Chỉ hiển thị cam kết thực tế cửa hàng đang có: COD/chuyển khoản,
// theo dõi đơn trong tài khoản, hàng chính hãng; chỉ hiện link chính sách khi chủ shop đã tạo trang
// (tránh 404) và Zalo khi có số, không ghi cam kết cửa hàng không cung cấp như "giao 2 giờ" hay "freeship".
export function BuyingPromises({ shippingPolicyPath, zalo }: Props) {
  const zaloLink = zaloHref(zalo);
  const link = 'font-bold text-brand-ink underline';

  const items = [
    { icon: '💵', text: <>Thanh toán khi nhận hàng (COD) hoặc chuyển khoản</> },
    { icon: '✔', text: <>Hàng chính hãng, chọn lọc kỹ</> },
    ...(shippingPolicyPath
      ? [
          {
            icon: '🚚',
            text: (
              <>
                <Link href={shippingPolicyPath} className={link}>
                  Chính sách giao hàng &amp; đổi trả
                </Link>
              </>
            ),
          },
        ]
      : []),
    {
      icon: '🧾',
      text: (
        <>
          Theo dõi đơn trong <Link href="/tai-khoan/don-hang" className={link}>tài khoản</Link>
        </>
      ),
    },
    ...(zaloLink
      ? [
          {
            icon: '💬',
            text: (
              <>
                Cần tư vấn chọn loại? <a
                  href={zaloLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={link}
                >
                  Nhắn Zalo
                </a>
              </>
            ),
          },
        ]
      : []),
  ];

  return (
    <section aria-label="Mua hàng tại cửa hàng" className="rounded-card bg-surface-alt">
      <ul className="flex flex-col divide-y divide-line">
        {items.map((item) => (
          <li
            key={item.icon}
            className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-sm leading-[1.4] text-ink"
          >
            <span aria-hidden="true" className="w-6 shrink-0 text-center text-lg">
              {item.icon}
            </span>
            <span className="min-w-0">{item.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
