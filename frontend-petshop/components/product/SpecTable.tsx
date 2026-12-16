// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Bảng hiển thị thông số kỹ thuật của sản phẩm theo thuộc tính danh mục.

import type { CategoryAttribute } from '../../lib/types';

type Props = {
  attributes: CategoryAttribute[];
  values: Record<string, unknown>;
};

// Các dòng thông số: nhãn lấy từ danh sách thuộc tính danh mục (API sắp xếp A→Z), giá trị lấy từ sản phẩm.
// Các dòng không có giá trị sẽ được ẩn đi thay vì hiện "—".
export function SpecTable({ attributes, values }: Props) {
  const rows = attributes.flatMap((a) => {
    const v = values[a.attributeKey];
    return typeof v === 'string' || typeof v === 'number'
      ? [{ label: a.attributeLabel, value: String(v) }]
      : [];
  });

  if (rows.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="spec-title">
      <h2 id="spec-title" className="mb-3 text-lg font-extrabold">
        Thông số
      </h2>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-line">
              <th
                scope="row"
                className="w-2/5 py-2 pr-4 text-left font-normal text-muted"
              >
                {r.label}
              </th>
              <td className="py-2 text-ink">{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
