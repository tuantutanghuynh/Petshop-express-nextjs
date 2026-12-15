# Tài liệu dự án Woofle & Meowcaron

Mục lục mọi tài liệu trong `docs/`. Cách cài đặt và chạy dự án: [../README.md](../README.md). Quy tắc làm việc: [../CLAUDE.md](../CLAUDE.md).

## Theo dõi dự án

| File | Nội dung |
|---|---|
| [PROGRESS.md](PROGRESS.md) | Nhật ký phát triển, mục mới nhất ở trên |
| [DECISIONS.md](DECISIONS.md) | Các quyết định kiến trúc (ADR-001 trở đi) |

## Kiến trúc — `architecture/`

| File | Nội dung |
|---|---|
| [SYSTEM_ARCHITECTURE.md](architecture/SYSTEM_ARCHITECTURE.md) | Tổng quan hệ thống: frontend, BFF, backend, DB, các điểm mạnh chính |
| [PROJECT_STRUCTURE.md](architecture/PROJECT_STRUCTURE.md) | Cấu trúc thư mục backend và frontend, vai trò từng phần |
| [PROJECT_FLOWS_CATALOG.md](architecture/PROJECT_FLOWS_CATALOG.md) | Danh sách các luồng nghiệp vụ (trừ đăng nhập) |
| [MULTI_TENANT_BRAND_ISOLATION.md](architecture/MULTI_TENANT_BRAND_ISOLATION.md) | Header `X-Brand-Slug` và cách cách ly dữ liệu theo thương hiệu |
| `Petshop-Project-Overview.pdf` | Bản tổng quan dạng PDF (cũ) |

## Bảo mật — `security/`

| File | Nội dung |
|---|---|
| [AUTHENTICATION.md](security/AUTHENTICATION.md) | Access / refresh token, rotation, phát hiện dùng lại token, cookie httpOnly |
| [AUTH_FLOW_PSEUDOCODE.md](security/AUTH_FLOW_PSEUDOCODE.md) | Các luồng đăng ký, đăng nhập, làm mới token, đặt lại mật khẩu viết bằng pseudo-code |

## Đơn hàng và tồn kho — `orders-inventory/`

| File | Nội dung |
|---|---|
| [CONCURRENCY_AND_STOCK_CONTROL.md](orders-inventory/CONCURRENCY_AND_STOCK_CONTROL.md) | Chống bán quá số lượng khi nhiều người đặt cùng lúc |
| [INVENTORY_LEDGER.md](orders-inventory/INVENTORY_LEDGER.md) | Sổ ghi biến động tồn kho (ADR-007) |
| [ORDER_IDEMPOTENCY.md](orders-inventory/ORDER_IDEMPOTENCY.md) | Chống tạo đơn trùng khi bấm nhiều lần |
| [TRANSACTION_ANALYSIS.md](orders-inventory/TRANSACTION_ANALYSIS.md) | Phân tích mọi transaction trong dự án |

## Luồng hệ thống — `system-flows/`

Bộ 11 bài đi từ kiến thức nền đến từng luồng của khách và admin. Bắt đầu ở [system-flows/README.md](system-flows/README.md).

## Tính năng — `features/`

| File | Nội dung |
|---|---|
| [FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md](features/FLOW_01_SEARCH_AND_FILTER_PSEUDOCODE.md) | Tìm kiếm và lọc sản phẩm |
| [HERO_BANNER.md](features/HERO_BANNER.md) | Banner trang chủ |

## Hướng dẫn mở rộng — `guides/`

| File | Nội dung |
|---|---|
| [BACKEND_ASPNET_GUIDE.md](guides/BACKEND_ASPNET_GUIDE.md) | Viết lại backend bằng ASP.NET Core |
| [BACKEND_DJANGO_GUIDE.md](guides/BACKEND_DJANGO_GUIDE.md) | Viết lại backend bằng Django |
| [MOBILE_FLUTTER_GUIDE.md](guides/MOBILE_FLUTTER_GUIDE.md) | Làm app Flutter (Android, iOS) dùng API hiện có |

## SEO — `seo/`

| File | Nội dung |
|---|---|
| [seo_geo_checklist.md](seo/seo_geo_checklist.md) | Checklist SEO và GEO cho Next.js + Express |
| [seo-mobile-checklist.md](seo/seo-mobile-checklist.md) | Checklist SEO và mobile khi kiểm thử |

Tiêu chí bắt buộc khi sửa trang public nằm ở [../.claude/rules/seo.md](../.claude/rules/seo.md) và [../.claude/rules/mobile-ui.md](../.claude/rules/mobile-ui.md).

## Thương hiệu — `brand/`

Brand guide (PDF), bộ logo, favicon và màu (`brand-tokens.css`, `tailwind.colors.js`). Logo dùng trên web nằm ở `frontend-petshop/public/brand/`.

## Lịch sử — giữ nguyên nội dung lúc viết

| Thư mục | Nội dung |
|---|---|
| [superpowers/specs/](superpowers/specs/) | Thiết kế từng tính năng trước khi làm |
| [superpowers/plans/](superpowers/plans/) | Kế hoạch triển khai từng tính năng |
| [learning/](learning/) | Nhật ký học các buổi đầu dự án |
| [archive/](archive/) | Tài liệu cũ không còn đúng với code (xem [archive/README.md](archive/README.md)) |

Các tài liệu này phản ánh dự án ở thời điểm viết. Khi khác với code, code và [DECISIONS.md](DECISIONS.md) là đúng.
