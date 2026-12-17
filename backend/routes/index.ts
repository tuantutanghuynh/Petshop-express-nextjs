// [Giai đoạn 1 — Backend: Khung Express, Config, Logging & Hạ tầng Test | Bước 15/18] Xem: docs/REBUILD_INDEX.md
// Bộ định tuyến gốc gom toàn bộ các nhóm route API của backend.
import { Router } from 'express';
import authRoute from './auth.route';
import categoryRoute from './category.route';
import productRoute from './product.route';
import cartRoute from './cart.route';
import orderRoute from './order.route';
import settingRoute from './setting.route';
import quoteRequestRoute from './quoteRequest.route';
import blogRoute from './blog.route';
import uploadRoute from './upload.route';
import galleryRoute from './gallery.route';
import contactRoute from './contact.route';
import newsletterRoute from './newsletter.route';
import reviewRoute from './review.route';

const router = Router();

// Khởi tạo khung router ở Giai đoạn 1, sau đó gắn thêm từng route theo đúng thứ tự các giai đoạn:
router.use('/auth', authRoute); // Giai đoạn 2: Xác thực & phân quyền
router.use('/categories', categoryRoute); // Giai đoạn 3: Cây danh mục 3 tầng
router.use('/products', productRoute); // Giai đoạn 4: Catalog sản phẩm, biến thể & sổ kho
router.use('/cart', cartRoute); // Giai đoạn 5: Giỏ hàng
router.use('/orders', orderRoute); // Giai đoạn 5: Đặt hàng & xử lý đơn
router.use('/settings', settingRoute); // Giai đoạn 6A: Cấu hình CMS động
router.use('/quote-requests', quoteRequestRoute); // Giai đoạn 6B: Yêu cầu tư vấn báo giá

// Nhóm route nội dung, tương tác khách hàng và tải tệp:
router.use('/blog', blogRoute); // Giai đoạn 6A: Bài viết blog
router.use('/uploads', uploadRoute); // Giai đoạn 3: Upload ảnh lên Cloudinary
router.use('/gallery', galleryRoute); // Giai đoạn 6A: Thư viện ảnh
router.use('/contact', contactRoute); // Giai đoạn 6B: Tin nhắn liên hệ
router.use('/newsletter', newsletterRoute); // Giai đoạn 6D: Bản tin & chiến dịch email
router.use('/reviews', reviewRoute); // Giai đoạn 6C: Đánh giá sản phẩm từ người đã mua

export default router;
