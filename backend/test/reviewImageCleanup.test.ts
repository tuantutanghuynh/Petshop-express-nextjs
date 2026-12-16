// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
import { describe, expect, it } from 'vitest';
import {
  publicIdFromUrl,
  selectOrphans,
} from '../services/reviewImageCleanup.service';

/**
 * Kiểm thử logic dọn dẹp ảnh đánh giá mồ côi (orphan review photos — ADR-028):
 * khi khách tải ảnh lên Cloudinary nhưng bỏ dở không gửi đánh giá, ảnh đó bị bỏ lại trên cloud.
 * Bộ test này bảo đảm cơ chế chọn ảnh xóa cực kỳ an toàn:
 * - Trích xuất đúng `public_id` từ URL Cloudinary thuộc đúng cloud của hệ thống.
 * - Chỉ chọn xóa các file nằm trong thư mục `reviews/`, cũ hơn thời gian ân hạn (grace period),
 *   không được bất kỳ đánh giá nào tham chiếu, và không vượt quá giới hạn mỗi lần chạy.
 */

const CLOUD = 'test-cloud';
const PREFIX = 'miniecom-petshop/reviews/';

// Nhóm kịch bản kiểm tra hàm tách `public_id` từ URL phân phối ảnh Cloudinary.
describe('publicIdFromUrl', () => {
  // Bối cảnh: URL ảnh Cloudinary hợp lệ thuộc đúng cloud của shop (có hoặc không có phân đoạn version `v1731`).
  // Hành động: Gọi `publicIdFromUrl(url, CLOUD)`.
  // Kết quả mong đợi: Trả về đúng chuỗi `public_id` không kèm phần mở rộng file (`.jpg`, `.webp`).
  it('takes the public id out of a delivery URL, with or without a version', () => {
    expect(
      publicIdFromUrl(
        `https://res.cloudinary.com/${CLOUD}/image/upload/v1731/miniecom-petshop/reviews/abc123.jpg`,
        CLOUD,
      ),
    ).toBe('miniecom-petshop/reviews/abc123');
    expect(
      publicIdFromUrl(
        `https://res.cloudinary.com/${CLOUD}/image/upload/miniecom-petshop/reviews/x_y.webp`,
        CLOUD,
      ),
    ).toBe('miniecom-petshop/reviews/x_y');
  });

  // Bối cảnh: URL thuộc tài khoản Cloudinary khác, tên miền lạ, hoặc chuỗi không phải URL hợp lệ.
  // Hành động: Gọi `publicIdFromUrl` với từng giá trị không hợp lệ.
  // Kết quả mong đợi: Trả về `null` để tuyệt đối không nhận nhầm tài nguyên ngoài hệ thống.
  it('is null for anything that is not one of our uploads', () => {
    expect(
      publicIdFromUrl(
        'https://res.cloudinary.com/other/image/upload/v1/a.jpg',
        CLOUD,
      ),
    ).toBeNull();
    expect(
      publicIdFromUrl('https://evil.example/image/upload/v1/a.jpg', CLOUD),
    ).toBeNull();
    expect(publicIdFromUrl('not a url', CLOUD)).toBeNull();
  });
});

// Nhóm kịch bản kiểm tra hàm lọc danh sách ảnh mồ côi đủ điều kiện xóa (`selectOrphans`).
describe('selectOrphans', () => {
  // Mốc thời gian cố định giúp test deterministic (ảnh `old` cũ hơn 24h, ảnh `fresh` mới tạo 1h).
  const NOW = new Date('2026-11-12T12:00:00.000Z');
  const old = '2026-11-10T00:00:00Z';
  const fresh = '2026-11-12T11:00:00Z';
  const res = (public_id: string, created_at = old) => ({
    public_id,
    created_at,
  });

  // Bối cảnh: Tập file trên Cloudinary gồm 4 loại: đang dùng trong review (`used`), cũ và không ai dùng (`orphan`),
  // mới tải lên chưa quá 24h (`new`), và ảnh nằm ở thư mục sản phẩm (`products/p1`).
  // Hành động: Gọi `selectOrphans` với `graceHours: 24` và tập đang sử dụng chứa `used`.
  // Kết quả mong đợi: Chỉ chọn duy nhất file `orphan`, giữ nguyên mọi file còn lại.
  it('picks old files in the reviews folder that no review uses', () => {
    const files = [
      res(`${PREFIX}used`),
      res(`${PREFIX}orphan`),
      res(`${PREFIX}new`, fresh),
      res('miniecom-petshop/products/p1'),
    ];

    expect(
      selectOrphans(files, new Set([`${PREFIX}used`]), {
        prefix: PREFIX,
        now: NOW,
        graceHours: 24,
        max: 500,
      }),
    ).toEqual([`${PREFIX}orphan`]);
  });

  // Bối cảnh: Có 10 file mồ côi đủ điều kiện xóa nhưng cấu hình giới hạn mỗi lần chạy `max: 3`.
  // Hành động: Gọi `selectOrphans` với `max: 3`.
  // Kết quả mong đợi: Chỉ trả về tối đa 3 file để tránh xóa hàng loạt đột biến trong một lần chạy job.
  it('never picks more than the per-run cap', () => {
    const files = Array.from({ length: 10 }, (_, i) => res(`${PREFIX}o${i}`));

    expect(
      selectOrphans(files, new Set(), {
        prefix: PREFIX,
        now: NOW,
        graceHours: 24,
        max: 3,
      }),
    ).toHaveLength(3);
  });

  // Bối cảnh: File trả về từ API có trường `created_at` bị hỏng/không thể parse thành ngày hợp lệ.
  // Hành động: Gọi `selectOrphans` trên file đó.
  // Kết quả mong đợi: Trả về mảng rỗng (an toàn giữ lại file khi không xác định được tuổi file).
  it('keeps a file whose date cannot be read', () => {
    expect(
      selectOrphans([res(`${PREFIX}x`, 'garbage')], new Set(), {
        prefix: PREFIX,
        now: NOW,
        graceHours: 24,
        max: 500,
      }),
    ).toEqual([]);
  });
});
