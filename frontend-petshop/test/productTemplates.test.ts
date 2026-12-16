// [Giai đoạn 12 — Frontend Test: Cổng quản trị Admin Portal] Xem: docs/REBUILD_INDEX.md
/**
 * Bộ test cho hệ thống mẫu mô tả sản phẩm (`lib/productTemplates.ts`) trong trang quản trị.
 *
 * Mục đích:
 * - Đảm bảo các mẫu khung mô tả có sẵn (Thức ăn, Phụ kiện) tuân thủ cấu trúc chuẩn:
 *   chỉ dùng tiêu đề H2 (`##`), không dùng H1/H3/bảng để tương thích hoàn toàn với trình soạn thảo rich text.
 * - Đảm bảo việc chèn mẫu không bao giờ ghi đè nội dung quản trị viên đã viết sẵn.
 * - Đảm bảo các dòng gợi ý đánh dấu bằng ký hiệu `✎` (`TEMPLATE_HINT`) được phát hiện chính xác
 *   và chặn lưu sản phẩm cho đến khi quản trị viên thay bằng nội dung thật.
 */

import { describe, expect, it } from 'vitest';
import {
  validateProductForm,
  type ProductFormValues,
} from '../lib/adminProducts';
import {
  DESCRIPTION_TEMPLATES,
  TEMPLATE_HINT,
  applyTemplate,
  hasTemplateHints,
} from '../lib/productTemplates';
import { keepsMarkdown } from '../lib/richText';

// Nhóm kiểm thử danh sách và cấu trúc chuẩn của các mẫu mô tả sản phẩm dựng sẵn
describe('description templates', () => {
  // Đầu vào: mảng hằng số `DESCRIPTION_TEMPLATES`
  // Hành động: lấy danh sách nhãn (`label`) của các mẫu
  // Kết quả mong đợi: có đủ 2 khung mẫu cho nhóm Thức ăn và nhóm Phụ kiện
  it('offers a food and an accessory outline', () => {
    expect(DESCRIPTION_TEMPLATES.map((t) => t.label)).toEqual([
      'Khung: Thức ăn',
      'Khung: Phụ kiện',
    ]);
  });

  // Đầu vào: từng mẫu mô tả trong `DESCRIPTION_TEMPLATES`
  // Hành động: kiểm tra định dạng Markdown, sự có mặt của dòng gợi ý và khả năng mở lại trong rich editor
  // Kết quả mong đợi: bắt đầu bằng `## `, không chứa H1/H3/bảng (trình soạn thảo không hỗ trợ bảng),
  // có chứa gợi ý `TEMPLATE_HINT` và vượt qua kiểm tra `keepsMarkdown`
  it.each(DESCRIPTION_TEMPLATES.map((t) => [t.label, t.markdown]))(
    '%s uses H2 sections only, with hints, and opens in the rich editor',
    (_label, md) => {
      expect(md).toMatch(/^## /);
      // Không dùng H1, H3 hoặc bảng Markdown vì trình soạn thảo rich text không lưu giữ được bảng
      expect(md).not.toMatch(/^# |^### |^\|/m);
      expect(hasTemplateHints(md)).toBe(true);
      expect(keepsMarkdown(md)).toBe(true);
    },
  );

  // Đầu vào: nội dung Markdown của khung mẫu Thức ăn (`DESCRIPTION_TEMPLATES[0]`)
  // Hành động: kiểm tra sự tồn tại của từng tiêu đề mục H2 bắt buộc
  // Kết quả mong đợi: chứa đầy đủ 5 mục cốt lõi (đối tượng phù hợp, lợi ích, thành phần, hướng dẫn cho ăn, bảo quản)
  it('the food outline asks for feeding guidance and ingredients', () => {
    const food = DESCRIPTION_TEMPLATES[0].markdown;
    for (const h of [
      '## Phù hợp cho',
      '## Lợi ích',
      '## Thành phần',
      '## Hướng dẫn cho ăn',
      '## Bảo quản',
    ])
      expect(food).toContain(h);
  });
});

// Nhóm kiểm thử hàm áp dụng mẫu mô tả vào ô nhập hiện tại (`applyTemplate`)
describe('applyTemplate', () => {
  // Đầu vào: mô tả hiện tại rỗng hoặc chỉ chứa khoảng trắng/xuống dòng
  // Hành động: gọi `applyTemplate` với nội dung mẫu
  // Kết quả mong đợi: điền trực tiếp nội dung mẫu vào ô mô tả
  it('fills an empty description', () => {
    expect(applyTemplate('', '## A\n')).toBe('## A\n');
    expect(applyTemplate('  \n ', '## A\n')).toBe('## A\n');
  });

  // Đầu vào: ô mô tả đã có sẵn văn bản quản trị viên gõ trước đó
  // Hành động: gọi `applyTemplate`
  // Kết quả mong đợi: nối nội dung mẫu xuống phía dưới, tuyệt đối không ghi đè văn bản cũ
  it('adds below existing text, never replacing it', () => {
    expect(applyTemplate('Hạt cho mèo.\n\n', '## A\n')).toBe(
      'Hạt cho mèo.\n\n## A\n',
    );
  });
});

// Nhóm kiểm thử cơ chế phát hiện và chặn lưu khi còn sót dòng gợi ý (`TEMPLATE_HINT`)
describe('hint lines', () => {
  // Đầu vào: đoạn văn có chứa ký hiệu `TEMPLATE_HINT` ở giữa văn bản và đoạn văn đã hoàn thiện
  // Hành động: gọi `hasTemplateHints`
  // Kết quả mong đợi: nhận diện đúng `true` khi còn gợi ý ở bất kỳ vị trí nào và `false` khi đã xóa hết
  it('are found anywhere in the text', () => {
    expect(hasTemplateHints(`Đoạn\n\n- ${TEMPLATE_HINT} Lợi ích`)).toBe(true);
    expect(hasTemplateHints('Đoạn đã viết xong')).toBe(false);
  });

  // Đầu vào: dữ liệu form tạo sản phẩm hợp lệ nhưng phần mô tả vẫn giữ nguyên khung mẫu chứa dòng gợi ý
  // Hành động: gọi `validateProductForm` với mô tả còn gợi ý và sau khi thay bằng nội dung thật
  // Kết quả mong đợi: báo lỗi ở trường `description` khi còn `TEMPLATE_HINT`, hết lỗi (`undefined`) sau khi thay xong
  it('block saving the product until replaced', () => {
    // Chuẩn bị dữ liệu form sản phẩm mẫu với đầy đủ trường hợp lệ, trừ phần mô tả vẫn còn dòng gợi ý
    const base: ProductFormValues = {
      name: 'Hạt cho mèo',
      slug: 'hat-cho-meo',
      brand: '',
      description: DESCRIPTION_TEMPLATES[0].markdown,
      status: 'draft',
      categoryId: 'c1',
      attributes: {},
      variants: [
        {
          id: null,
          label: '1kg',
          sku: 'H-1',
          price: '120000',
          compareAtPrice: '',
          stock: '5',
          reserved: 0,
        },
      ],
    };

    // Trường hợp còn dòng gợi ý: validate phải chặn lưu và trả thông báo nhắc thay nội dung thật
    expect(validateProductForm(base, 'create').description).toBe(
      `Còn dòng gợi ý (${TEMPLATE_HINT}) chưa thay bằng nội dung thật`,
    );
    // Trường hợp đã thay bằng nội dung thật: không còn lỗi ở trường `description`
    expect(
      validateProductForm(
        { ...base, description: '## Lợi ích\n\n- Giàu đạm' },
        'create',
      ).description,
    ).toBeUndefined();
  });
});
