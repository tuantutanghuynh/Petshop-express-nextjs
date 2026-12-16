// [Giai đoạn 10 — Frontend: Luồng mua sắm Public (Catalog, Giỏ, Checkout, Tài khoản) | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Form tìm kiếm sản phẩm gửi theo phương thức GET, hỗ trợ kèm bộ lọc danh mục.
import type { Category } from '../../lib/types';

type Props = {
  defaultValue?: string;
  compact?: boolean;
  categories?: Category[];
  defaultCategory?: string;
};

// Form GET thuần gửi tới /tim-kiem (hoạt động cả khi chưa tải hoặc tắt JavaScript; kết quả có URL thật).
// Khi có danh mục sẽ hiển thị ô chọn "Tất cả danh mục" (?danh-muc=) — bản gọn trên header chỉ hiện từ
// màn hình lg để ô nhập vẫn đủ rộng. Dùng chữ 16px tránh iOS tự phóng to khi focus; enterKeyHint hiện nút "Search".
export function SearchForm({
  defaultValue = '',
  compact = false,
  categories = [],
  defaultCategory = '',
}: Props) {
  const id = compact ? 'q-header' : 'q-page';

  return (
    <form
      action="/tim-kiem"
      method="get"
      role="search"
      className="flex w-full items-center gap-2"
    >
      <div className="flex min-w-0 flex-1 items-center rounded-full border border-line bg-surface focus-within:outline-3 focus-within:outline-brand-ink">
        <label htmlFor={id} className="sr-only">
          Tìm sản phẩm
        </label>
        <input
          id={id}
          name="q"
          type="search"
          defaultValue={defaultValue}
          placeholder={compact ? 'Tìm sản phẩm…' : 'Tìm sản phẩm, ví dụ: pate mèo'}
          minLength={2}
          maxLength={100}
          required
          enterKeyHint="search"
          autoComplete="off"
          className={`w-full min-w-0 flex-1 rounded-full bg-transparent px-4 text-base text-ink outline-none ${compact ? 'min-h-11' : 'min-h-12'}`}
        />
        {categories.length > 0 && (
          <>
            <label htmlFor={`${id}-cat`} className="sr-only">
              Danh mục
            </label>
            <select
              id={`${id}-cat`}
              name="danh-muc"
              defaultValue={defaultCategory}
              className={`hidden min-h-11 max-w-44 shrink-0 border-l border-line bg-transparent px-3 text-sm text-ink ${compact ? 'lg:block' : 'sm:block'}`}
            >
              <option value="">Tất cả danh mục</option>
              {categories.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      <button
        type="submit"
        aria-label="Tìm"
        className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-ink text-lg text-white hover:bg-brand-deep"
      >
        <span aria-hidden="true">⌕</span>
      </button>
    </form>
  );
}
