// Khai báo kiểu TypeScript cho gói `streamifier` (thư viện chưa kèm type định nghĩa sẵn).
// Dùng để chuyển đổi Buffer/Uint8Array thành Readable stream khi upload ảnh lên Cloudinary.

declare module 'streamifier' {
  import { Readable } from 'stream';

  interface Streamifier {
    createReadStream(buffer: Buffer | Uint8Array, options?: unknown): Readable;
  }

  const streamifier: Streamifier;
  export default streamifier;
}
