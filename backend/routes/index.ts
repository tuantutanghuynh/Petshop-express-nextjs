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

// Nhóm route bán hàng, xác thực và cấu hình cửa hàng.
router.use('/auth', authRoute);
router.use('/categories', categoryRoute);
router.use('/products', productRoute);
router.use('/cart', cartRoute);
router.use('/orders', orderRoute);
router.use('/settings', settingRoute);
router.use('/quote-requests', quoteRequestRoute);

// Nhóm route nội dung, tương tác khách hàng và tải tệp.
router.use('/blog', blogRoute);
router.use('/uploads', uploadRoute);
router.use('/gallery', galleryRoute);
router.use('/contact', contactRoute);
router.use('/newsletter', newsletterRoute);
router.use('/reviews', reviewRoute);

export default router;
