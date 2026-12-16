// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 7/18] Xem: docs/REBUILD_INDEX.md
// Cấu hình logger duy nhất của backend bằng Pino (theo CLAUDE.md §6).
// Xuất JSON theo từng dòng ở production, định dạng dễ đọc ở development và tự động che các header nhạy cảm.

import pino, { type DestinationStream, type Logger } from 'pino';
import { isDevelopment, logLevel } from '../config/env';

// Danh sách đường dẫn header nhạy cảm luôn bị che để tránh lộ thông tin xác thực ngay cả khi vô tình log cả request.
const REDACT = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-secret"]',
  'res.headers["set-cookie"]',
];

// Tạo instance logger; truyền `destination` (in-memory stream) khi chạy test, mặc định ghi ra stdout hoặc pretty-print ở dev.
export function createLogger(destination?: DestinationStream): Logger {
  const options = {
    level: logLevel,
    redact: {
      paths: REDACT,
      censor: '[Redacted]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  // Ở môi trường development (khi không truyền stream test), dùng pino-pretty để dễ đọc trên terminal.
  if (!destination && isDevelopment) {
    return pino({
      ...options,
      transport: {
        target: 'pino-pretty',
        options: {
          translateTime: 'SYS:HH:MM:ss',
          ignore: 'pid,hostname',
        },
      },
    });
  }

  // Ghi level dưới dạng tên chuỗi (VD: "warn") thay vì mã số của pino để đọc log JSON trực tiếp không cần bảng tra cứu.
  return pino(
    {
      ...options,
      formatters: {
        level: (label: string) => ({ level: label }),
      },
    },
    destination,
  );
}

// Logger dùng chung cho toàn bộ ứng dụng backend.
export const logger = createLogger();

export default logger;
