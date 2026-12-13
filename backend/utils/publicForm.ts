import { body, type CustomValidator } from 'express-validator';

// Field rules for the two forms a visitor without an account can send (contact, quote request). They
// limit type, length and email format; which fields are required stays in the controllers.
//
// Skipped when the honeypot field is filled: the controller answers such a bot with a fake success,
// and a validation error would teach it which field gave it away.
const isHuman: CustomValidator = (_value, { req }) => !req.body?.website_url;

export const textField = (field: string, max: number, label: string) =>
  body(field)
    .if(isHuman)
    .optional({ values: 'falsy' })
    .isString().withMessage(`${label} không hợp lệ`).bail()
    .trim()
    .isLength({ max }).withMessage(`${label} tối đa ${max.toLocaleString('vi-VN')} ký tự`);

export const emailField = () => textField('email', 254, 'Email').bail().if((v: unknown) => v !== '').isEmail().withMessage('Email không hợp lệ');
