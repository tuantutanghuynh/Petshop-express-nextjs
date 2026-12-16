// [Giai đoạn 12C — Frontend Admin: Quản trị Danh mục, Sản phẩm & Sổ kho | Bước 2/2] Xem: docs/REBUILD_INDEX.md
// Khung mẫu mô tả sản phẩm dạng Markdown cho form quản trị (thức ăn, phụ kiện).
// Dùng các mục H2 hiển thị trực tiếp để tối ưu đọc nhanh và SEO (không ẩn nội dung trong tab theo .claude/rules/seo.md).
// Không dùng bảng vì trình soạn thảo rich text không hỗ trợ.

// Ký tự đánh dấu các dòng gợi ý cần điền; form sẽ chặn lưu nếu vẫn còn sót ký tự này.
export const TEMPLATE_HINT = '✎';

export type DescriptionTemplate = {
  key: string;
  label: string;
  markdown: string;
};

// Danh sách các khung mô tả có sẵn để quản trị viên chèn nhanh vào mô tả sản phẩm.
export const DESCRIPTION_TEMPLATES: DescriptionTemplate[] = [
  {
    key: 'food',
    label: 'Khung: Thức ăn',
    markdown: [
      '## Phù hợp cho',
      '',
      `${TEMPLATE_HINT} Loài, độ tuổi, cân nặng (vd: mèo từ 3 tháng tuổi).`,
      '',
      '## Lợi ích',
      '',
      `- ${TEMPLATE_HINT} Lợi ích chính theo thông tin của nhà sản xuất.`,
      `- ${TEMPLATE_HINT} Lợi ích thứ hai.`,
      '',
      '## Thành phần',
      '',
      `${TEMPLATE_HINT} Chép từ bao bì: thành phần chính và tỉ lệ đạm / béo / xơ / độ ẩm (%).`,
      '',
      '## Hướng dẫn cho ăn',
      '',
      `- ${TEMPLATE_HINT} Lượng mỗi ngày theo cân nặng, theo bảng trên bao bì (vd: 2–4 kg: 40–60 g).`,
      `- ${TEMPLATE_HINT} Chia 2–3 bữa, luôn có nước sạch. Đổi thức ăn từ từ trong 7 ngày.`,
      '',
      '## Bảo quản',
      '',
      `${TEMPLATE_HINT} Nơi khô ráo, thoáng mát; đóng kín miệng túi sau khi mở.`,
      '',
    ].join('\n'),
  },
  {
    key: 'accessory',
    label: 'Khung: Phụ kiện',
    markdown: [
      '## Phù hợp cho',
      '',
      `${TEMPLATE_HINT} Loài, kích cỡ (vd: chó dưới 10 kg).`,
      '',
      '## Đặc điểm',
      '',
      `- ${TEMPLATE_HINT} Điểm nổi bật thứ nhất.`,
      `- ${TEMPLATE_HINT} Điểm nổi bật thứ hai.`,
      '',
      '## Chất liệu & kích thước',
      '',
      `- ${TEMPLATE_HINT} Chất liệu:`,
      `- ${TEMPLATE_HINT} Kích thước / trọng lượng:`,
      '',
      '## Cách dùng & vệ sinh',
      '',
      `${TEMPLATE_HINT} Cách dùng, cách giặt / lau, lưu ý an toàn.`,
      '',
    ].join('\n'),
  },
];

// Áp dụng khung mẫu vào nội dung hiện tại: nếu đang trống thì thay bằng khung,
// nếu đã có chữ thì giữ nguyên nội dung cũ và nối khung mẫu xuống bên dưới.
export function applyTemplate(current: string, template: string): string {
  return current.trim() ? `${current.trimEnd()}\n\n${template}` : template;
}

// Kiểm tra nội dung mô tả có còn sót dòng gợi ý (ký tự ✎) chưa được điền hay không.
export const hasTemplateHints = (text: string): boolean => text.includes(TEMPLATE_HINT);
