// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 18/18] Xem: docs/REBUILD_INDEX.md
import fs from 'node:fs';
import path from 'node:path';

/**
 * Helper xuất số liệu đo lường hiệu năng (latency percentiles, số lượng truy vấn SQL...)
 * ra các file JSON trong thư mục `test/db/.metrics/`.
 *
 * Lý do ghi ra file thay vì in ra console: Vitest mặc định ẩn console output của
 * các test chạy pass, trong khi các file JSON này được dùng để tổng hợp báo cáo
 * hiệu năng cuối cùng (thư mục `.metrics` đã được đưa vào `.gitignore`).
 */
const DIR = path.resolve(__dirname, '..', '.metrics');

/**
 * Ghi một chỉ số đo lường bất kỳ thành file `<name>.json` trong thư mục `.metrics`.
 * Tự động tạo thư mục cha nếu chưa tồn tại.
 */
export function writeMetric(name: string, value: unknown): void {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DIR, `${name}.json`),
    JSON.stringify(value, null, 2),
  );
}
