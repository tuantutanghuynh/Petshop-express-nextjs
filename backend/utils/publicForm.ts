// [Giai đoạn 6B — Backend: Liên hệ & Tư vấn Báo giá (Leads) | Bước 1/3] Xem: docs/REBUILD_INDEX.md
// Quy tắc kiểm tra dữ liệu (express-validator) cho các form công khai không cần đăng nhập
// như form liên hệ và yêu cầu báo giá. Chỉ kiểm tra kiểu, độ dài và định dạng email;
// trường nào bắt buộc vẫn do từng controller quyết định.

import { body, type CustomValidator } from 'express-validator';

// Bỏ qua bước kiểm tra nếu trường honeypot `website_url` bị điền: controller sẽ trả về
// thành công giả cho bot để không làm lộ trường nào đã phát hiện bot.
const isHuman: CustomValidator = (_value, { req }) => !req.body?.website_url;

// Kiểm tra trường chuỗi văn bản: cắt khoảng trắng hai đầu và giới hạn độ dài tối đa.
export const textField = (field: string, max: number, label: string) =>
  body(field)
    .if(isHuman)
    .optional({ values: 'null' })
    .isString()
    .withMessage(`${label} không hợp lệ`)
    .bail()
    .trim()
    .isLength({ max })
    .withMessage(`${label} tối đa ${max.toLocaleString('vi-VN')} ký tự`);

// Kiểm tra trường email: tối đa 254 ký tự và đúng định dạng email nếu không bỏ trống.
export const emailField = () =>
  textField('email', 254, 'Email')
    .bail()
    .if((v: unknown) => v !== '')
    .isEmail()
    .withMessage('Email không hợp lệ');
