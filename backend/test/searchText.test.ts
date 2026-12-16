// [Giai đoạn 4 — Backend Test: Sản phẩm, Tìm kiếm & Sổ kho Ledger] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import {
  PRODUCT_SORTS,
  escapeLike,
  productOrderBy,
  toSearchText,
} from '../utils/searchText';

/**
 * Kiểm thử các hàm tiện ích tìm kiếm và sắp xếp sản phẩm (`utils/searchText`):
 * - `toSearchText`: chuẩn hóa tiếng Việt có dấu thành không dấu, chữ thường để khách gõ "pate meo"
 *   vẫn tìm thấy "Pate mèo" (phải khớp với logic SQL backfill được kiểm tra trong `test/db/catalog.search.test.ts`).
 * - `productOrderBy`: ánh xạ tùy chọn sắp xếp sang điều kiện `orderBy` của Prisma ổn định và xử lý đúng giá `null`.
 * - `escapeLike`: thoát các ký tự đại diện của toán tử SQL `LIKE` (`%`, `_`, `\`) để tránh khớp nhầm toàn bộ bảng.
 */

// Nhóm kịch bản kiểm tra chuẩn hóa chuỗi tìm kiếm tiếng Việt (`toSearchText`).
describe('toSearchText', () => {
  // Bối cảnh: Tên sản phẩm tiếng Việt có dấu, chữ hoa/thường và chữ `Đ`/`đ`.
  // Hành động: Truyền các chuỗi có dấu vào `toSearchText`.
  // Kết quả mong đợi: Loại bỏ sạch dấu tiếng Việt, chuyển `Đ` thành `d` và viết thường toàn bộ.
  it('drops Vietnamese diacritics and case', () => {
    expect(toSearchText('Pate mèo vị cá ngừ')).toBe('pate meo vi ca ngu');
    expect(toSearchText('ĐỆM NGỦ êm cho chó')).toBe('dem ngu em cho cho');
    expect(toSearchText('Sữa tắm Ưu đãi')).toBe('sua tam uu dai');
  });

  // Bối cảnh: Cùng một từ tiếng Việt nhưng được mã hóa ở hai dạng chuẩn Unicode khác nhau (NFC và NFD).
  // Hành động: Chuyển đổi cả bản NFD và NFC qua `toSearchText`.
  // Kết quả mong đợi: Hai đầu ra hoàn toàn giống nhau, tránh lệch kết quả giữa macOS/iOS và Windows.
  it('treats composed and decomposed input the same', () => {
    expect(toSearchText('mèo'.normalize('NFD'))).toBe(
      toSearchText('mèo'.normalize('NFC')),
    );
  });

  // Bối cảnh: Người dùng nhập thừa khoảng trắng ở đầu, cuối hoặc ký tự tab/nhiều dấu cách ở giữa.
  // Hành động: Gọi `toSearchText` với chuỗi có khoảng trắng lộn xộn.
  // Kết quả mong đợi: Cắt khoảng trắng hai đầu và gộp nhiều khoảng trắng liên tiếp thành một dấu cách duy nhất.
  it('trims and collapses whitespace', () => {
    expect(toSearchText('  pate \t  meo  ')).toBe('pate meo');
  });
});

// Nhóm kịch bản kiểm tra ánh xạ tiêu chí sắp xếp danh sách sản phẩm (`productOrderBy`).
describe('productOrderBy', () => {
  // Bối cảnh: Hệ thống hỗ trợ 3 kiểu sắp xếp hợp lệ: mới nhất (`-createdAt`), giá tăng dần (`price`), giá giảm dần (`-price`).
  // Hành động: Gọi `productOrderBy` cho từng kiểu sắp xếp và kiểm tra hằng số `PRODUCT_SORTS`.
  // Kết quả mong đợi: Mỗi kiểu đều kèm `id` làm tiêu chí phụ chống trùng thứ tự khi phân trang;
  // riêng sắp xếp theo giá phải đặt sản phẩm không có biến thể (`minPrice = null`) xuống cuối (`nulls: 'last'`)
  // ở cả hai chiều (vì mặc định PostgreSQL xếp NULL lên đầu khi `DESC`).
  it('maps every allowed sort to a stable order with id as the tie-breaker', () => {
    expect(PRODUCT_SORTS).toEqual(['-createdAt', 'price', '-price']);
    expect(productOrderBy('-createdAt')).toEqual([
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);

    // Sản phẩm chưa có biến thể không có giá: luôn đẩy xuống cuối dù sắp xếp tăng hay giảm
    // (PostgreSQL mặc định đưa NULL lên đầu khi sort giảm dần).
    expect(productOrderBy('price')).toEqual([
      { minPrice: { sort: 'asc', nulls: 'last' } },
      { id: 'asc' },
    ]);
    expect(productOrderBy('-price')).toEqual([
      { minPrice: { sort: 'desc', nulls: 'last' } },
      { id: 'desc' },
    ]);
  });
});

// Nhóm kịch bản kiểm tra thoát ký tự đặc biệt cho truy vấn `LIKE` (`escapeLike`).
// Prisma `contains` sinh ra `LIKE '%value%'` mà KHÔNG tự thoát wildcard, nên nếu không escape
// thì tìm "%" sẽ khớp mọi sản phẩm và tìm "_" sẽ khớp mọi ký tự bất kỳ (đã phát hiện qua `test/db/catalog.search.test.ts`).
describe('escapeLike', () => {
  // Bối cảnh: Từ khóa tìm kiếm chứa ký tự wildcard SQL (`%`, `_`), dấu gạch chéo ngược (`\`), hoặc văn bản thường.
  // Hành động: Truyền từng chuỗi qua `escapeLike`.
  // Kết quả mong đợi: Thêm `\` trước `%`, `_`, `\` và giữ nguyên chuỗi bình thường.
  it('escapes the LIKE wildcards and the escape character itself', () => {
    expect(escapeLike('50%')).toBe('50\\%');
    expect(escapeLike('a_b')).toBe('a\\_b');
    expect(escapeLike('c\\d')).toBe('c\\\\d');
    expect(escapeLike('pate meo')).toBe('pate meo');
  });
});
