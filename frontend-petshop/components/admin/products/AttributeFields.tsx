'use client';

// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Nhóm trường nhập thông số kỹ thuật động của sản phẩm theo danh mục đang chọn.

import { TextField } from '../../ui/TextField';

export type AttributeDef = {
  attributeKey: string;
  attributeLabel: string;
  attributeType: string;
};

type Props = {
  defs: AttributeDef[] | null;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
};

// Hiển thị các trường thông số của danh mục đã chọn (được cấu hình tại /admin/danh-muc).
// Giá trị được giữ theo từng key nên đổi sang danh mục khác rồi quay lại vẫn không mất dữ liệu
// đã nhập cho những thông số dùng chung.
export function AttributeFields({ defs, values, onChange }: Props) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <legend className="px-1 text-lg leading-[1.3] font-extrabold text-ink">Thông số</legend>
      {defs === null ? (
        <p className="text-sm text-muted">Chọn danh mục để nhập thông số.</p>
      ) : defs.length === 0 ? (
        <p className="text-sm text-muted">Danh mục này chưa có thông số.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {defs.map((d) => (
            <TextField
              key={d.attributeKey}
              name={`attr-${d.attributeKey}`}
              label={d.attributeLabel}
              inputMode={d.attributeType === 'number' ? 'decimal' : undefined}
              value={values[d.attributeKey] ?? ''}
              onChange={(e) => onChange({ ...values, [d.attributeKey]: e.target.value })}
            />
          ))}
        </div>
      )}
    </fieldset>
  );
}
