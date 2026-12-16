// [Giai đoạn 6C — Backend: Đánh giá Người mua thật & Dọn ảnh mồ côi | Bước 4/5] Xem: docs/REBUILD_INDEX.md
// Dọn dẹp ảnh đánh giá sản phẩm bị bỏ rơi (orphan) trên Cloudinary theo ADR-028.
// Ảnh có thể thừa khi khách upload rồi không gửi đánh giá, xoá ảnh lúc sửa, hoặc khi sản phẩm/tài khoản bị xoá.
// Tác vụ chạy định kỳ mỗi ngày: quét thư mục reviews/, đối chiếu với toàn bộ ảnh còn được tham chiếu (bất kể
// trạng thái) và chỉ xoá các file cũ hơn thời gian ân hạn để không xoá nhầm ảnh của đánh giá đang được viết.
//
// Lưu ý an toàn: việc xoá không thể hoàn tác nên phạm vi bị giới hạn chặt — chỉ quét prefix reviews/ (không
// đụng ảnh cửa hàng), phải đọc đủ toàn bộ danh sách Cloudinary và DB thành công trước khi xoá, và mỗi lần
// chạy chỉ xoá tối đa MAX_DELETE file.

import { v2 as cloudinary } from 'cloudinary';
import config from '../config/env';
import prisma from './prisma';

export const GRACE_HOURS = 24;
export const MAX_DELETE = 500;
const MAX_PAGES = 10; // Tối đa 500 file mỗi trang
const DELETE_BATCH = 100; // Giới hạn của Cloudinary cho mỗi lần gọi delete_resources

export type CloudResource = {
  public_id: string;
  created_at: string;
};

export type CleanupDeps = {
  list: (cursor?: string) => Promise<{
    resources: CloudResource[];
    next_cursor?: string;
  }>;
  destroy: (publicIds: string[]) => Promise<void>;
};

// Trích xuất public_id ("<folder>/<id>") từ URL Cloudinary của hệ thống.
// Trả về null nếu URL không thuộc cloud đang cấu hình.
export function publicIdFromUrl(url: string, cloudName: string): string | null {
  const m = new RegExp(
    `^https://res\\.cloudinary\\.com/${cloudName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/image/upload/(?:v\\d+/)?(.+)\\.[a-z0-9]+$`,
    'i',
  ).exec(url);
  return m ? m[1] : null;
}

// Lọc ra danh sách public_id mồ côi đủ điều kiện xoá: nằm đúng prefix, không còn được DB
// tham chiếu và đã cũ hơn mốc ân hạn (ảnh không đọc được ngày tạo sẽ được giữ lại cho an toàn).
export function selectOrphans(
  resources: CloudResource[],
  referenced: Set<string>,
  opts: {
    prefix: string;
    now: Date;
    graceHours: number;
    max: number;
  },
): string[] {
  const cutoff = opts.now.getTime() - opts.graceHours * 60 * 60 * 1000;

  return resources
    .filter((r) => r.public_id.startsWith(opts.prefix) && !referenced.has(r.public_id))
    .filter((r) => {
      const created = Date.parse(r.created_at);
      return Number.isFinite(created) && created < cutoff; // Giữ lại file nếu ngày tạo không hợp lệ
    })
    .map((r) => r.public_id)
    .slice(0, opts.max);
}

// Prefix thư mục ảnh đánh giá — khớp với thư mục upload ở controllers/upload.controller.ts (subfolder "reviews").
export const reviewImagePrefix = () =>
  `${process.env.CLOUDINARY_FOLDER || 'miniecom-petshop'}/reviews/`;

// Gom toàn bộ public_id đang được các bản ghi đánh giá trong DB sử dụng.
async function referencedPublicIds(cloudName: string): Promise<Set<string>> {
  const rows = await prisma.productReview.findMany({
    select: { images: true },
  });
  const ids = new Set<string>();

  for (const r of rows) {
    if (!Array.isArray(r.images)) {
      continue;
    }

    for (const url of r.images)
      if (typeof url === 'string') {
        const id = publicIdFromUrl(url, cloudName);
        if (id) {
          ids.add(id);
        }
      }
  }

  return ids;
}

// Thực thi quy trình quét và xoá ảnh đánh giá mồ côi trên Cloudinary.
export async function cleanupReviewImages(
  now = new Date(),
  deps: CleanupDeps = cloudinaryDeps(),
  prefix = reviewImagePrefix(),
  cloudName: string | null = config.cloudinary.cloudName ?? null,
): Promise<{ scanned: number; deleted: number }> {
  // Nếu thiếu cloudName thì không thể đối chiếu bất kỳ URL nào, dẫn đến nguy cơ coi mọi file là thừa — dừng sớm.
  if (!cloudName) {
    throw new Error('CLOUDINARY_CLOUD_NAME is not set; review image cleanup skipped');
  }

  // Đọc hết toàn bộ các trang trước: nếu lỗi ở bất kỳ trang nào sẽ ném lỗi ngay trước khi xoá.
  const resources: CloudResource[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await deps.list(cursor);
    resources.push(...res.resources);
    cursor = res.next_cursor;
    if (!cursor) {
      break;
    }
  }

  // Đối chiếu với DB để tìm ảnh thừa rồi xoá theo từng lô để tuân thủ giới hạn API Cloudinary.
  const referenced = await referencedPublicIds(cloudName);
  const orphans = selectOrphans(resources, referenced, {
    prefix,
    now,
    graceHours: GRACE_HOURS,
    max: MAX_DELETE,
  });

  for (let i = 0; i < orphans.length; i += DELETE_BATCH)
    await deps.destroy(orphans.slice(i, i + DELETE_BATCH));

  return { scanned: resources.length, deleted: orphans.length };
}

// Kiểm tra xem cấu hình Cloudinary đã được khai báo đầy đủ hay chưa.
export const isCloudinaryConfigured = () =>
  Boolean(
    config.cloudinary.cloudName &&
      config.cloudinary.apiKey &&
      config.cloudinary.apiSecret,
  );

// Tạo tập phụ thuộc mặc định kết nối trực tiếp tới Cloudinary Admin API.
function cloudinaryDeps(): CleanupDeps {
  cloudinary.config({
    cloud_name: config.cloudinary.cloudName,
    api_key: config.cloudinary.apiKey,
    api_secret: config.cloudinary.apiSecret,
  });

  return {
    list: async (cursor) => {
      const res = (await cloudinary.api.resources({
        type: 'upload',
        resource_type: 'image',
        prefix: reviewImagePrefix(),
        max_results: 500,
        ...(cursor && { next_cursor: cursor }),
      })) as {
        resources: CloudResource[];
        next_cursor?: string;
      };

      return {
        resources: res.resources.map((r) => ({
          public_id: r.public_id,
          created_at: r.created_at,
        })),
        next_cursor: res.next_cursor,
      };
    },
    destroy: async (ids) => {
      await cloudinary.api.delete_resources(ids, {
        type: 'upload',
        resource_type: 'image',
      });
    },
  };
}
