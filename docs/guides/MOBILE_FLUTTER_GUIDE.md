# Hướng Dẫn Xây Dựng Mobile App Flutter cho `Woofle & Meowcaron` (Android & iOS)

> **Mục tiêu:** Xây dựng ứng dụng di động Flutter (`mobile-petshop/`) chạy mượt 60/120fps trên cả **Android** và **iOS**, kết nối trực tiếp vào **Express Backend API (`/api/v1/*`)** để **đồng bộ dữ liệu thời gian thực 100%** với Web Next.js (`frontend-petshop/`) qua chung một cơ sở dữ liệu PostgreSQL (Supabase).

---

## Mục Lục
1. [Kiến trúc kết nối & Đồng bộ Web – App](#1-kiến-trúc-kết-nối--đồng-bộ-web--app)
2. [Chuẩn bị môi trường & Khởi tạo Project](#2-chuẩn-bị-môi-trường--khởi-tạo-project)
3. [Cấu trúc thư mục chuẩn Flutter (MVVM + Repository)](#3-cấu-trúc-thư-mục-chuẩn-flutter-mvvm--repository)
4. [Design System & Theme khớp 100% Brand Kit](#4-design-system--theme-khớp-100-brand-kit)
5. [Tầng Mạng (Dio), Auth & Bảo vệ Refresh Token Rotation (RTR)](#5-tầng-mạng-dio-auth--bảo-vệ-refresh-token-rotation-rtr)
6. [Ánh xạ API Contract Backend cho App Khách hàng](#6-ánh-xạ-api-contract-backend-cho-app-khách-hàng)
7. [Điều hướng (GoRouter) & Deep Linking Android / iOS](#7-điều-hướng-go_router--deep-linking-android--ios)
8. [Triển khai các luồng nghiệp vụ quan trọng](#8-triển-khai-các-luồng-nghiệp-vụ-quan-trọng)
9. [Tối ưu hiệu năng & Trải nghiệm mượt trên Android + iOS](#9-tối-ưu-hiệu-năng--trải-nghiệm-mượt-trên-android--ios)
10. [Cấu hình Native Android & iOS, Icon/Splash và Build phát hành](#10-cấu-hình-native-android--ios-iconsplash-và-build-phát-hành)
11. [Kiểm thử (Testing), Checklist QA & Mở rộng Push Notification (FCM)](#11-kiểm-thử-testing-checklist-qa--mở-rộng-push-notification-fcm)

---

## 1. Kiến trúc kết nối & Đồng bộ Web – App

### 1.1. Mô hình kết nối chuẩn

```text
Next.js Web (Cookie httpOnly qua BFF) ──┐
                                        ├──► Express API (/api/v1/*) ──► PostgreSQL (Supabase)
Flutter App (Bearer JWT trực tiếp)    ──┘                                + Cloudinary + SMTP
```

- **Tại sao đồng bộ 100% mà không cần viết tầng Sync DB?**
  Cả Web và App dùng chung **1 REST API + 1 PostgreSQL**. Khi khách thêm sản phẩm vào giỏ trên Web, đăng nhập trên App sẽ thấy ngay giỏ hàng đó. Khi khách đặt đơn trên App, tồn kho (`ProductVariant`) bị trừ/giữ nguyên tử (atomic) kèm `InventoryMovement`, và Web/Admin thấy ngay đơn mới.
- **Tại sao Flutter gọi thẳng Express API, KHÔNG gọi qua Next.js `/api/*`?**
  - Next.js BFF sinh ra cho trình duyệt (dùng cookie `__Host-` và chặn mọi request thiếu header `Origin` bằng `rejectCrossOrigin`).
  - App mobile native không gửi `Origin` (nên bị Next.js trả 403), nhưng lại qua thẳng Express CORS (`!origin` được cho phép tại `backend/app.ts`) và nhận trực tiếp `{ accessToken, refreshToken }` từ `/api/v1/auth/login`.
  - Gọi thẳng Express giúp bỏ qua 1 bước trung gian qua Vercel, giảm độ trễ ~80–200ms cho mỗi API call trên mạng 4G.

### 1.2. Cấu hình Base URL theo môi trường (`--dart-define`)

Không hardcode URL trong code. Dùng `String.fromEnvironment` để tách rõ môi trường Dev và Production:

| Môi trường | `API_BASE_URL` | Ghi chú |
|---|---|---|
| **Android Emulator** | `http://10.0.2.2:4000/api/v1` | `10.0.2.2` trỏ về `localhost` của máy Mac/Windows |
| **iOS Simulator** | `http://127.0.0.1:4000/api/v1` | Simulator dùng chung mạng loopback với máy Mac |
| **Điện thoại thật (cùng Wi-Fi)** | `http://<LAN-IP>:4000/api/v1` | Ví dụ `http://192.168.1.15:4000/api/v1` |
| **Production (Render)** | `https://sieuthichomeo-api.onrender.com/api/v1` | Hoặc custom domain API sau này |

```dart
// lib/config/app_config.dart
abstract final class AppConfig {
  static const apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://127.0.0.1:4000/api/v1',
  );
  static const brandSlug = String.fromEnvironment(
    'BRAND_SLUG',
    defaultValue: 'petshop',
  );
  static const siteUrl = String.fromEnvironment(
    'SITE_URL',
    defaultValue: 'https://petshop-express-nextjs.vercel.app',
  );
}
```

Chạy app theo môi trường:
```bash
# iOS Simulator (dev local)
flutter run --dart-define=API_BASE_URL=http://127.0.0.1:4000/api/v1

# Android Emulator (dev local)
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1

# Build Production
flutter build appbundle --release --dart-define=API_BASE_URL=https://sieuthichomeo-api.onrender.com/api/v1
flutter build ipa --release --dart-define=API_BASE_URL=https://sieuthichomeo-api.onrender.com/api/v1
```

---

## 2. Chuẩn bị môi trường & Khởi tạo Project

### 2.1. Yêu cầu công cụ
- **Flutter SDK** >= 3.27 (Dart >= 3.6) — kiểm tra bằng `flutter doctor -v`
- **Cho iOS (bắt buộc macOS):** Xcode bản mới nhất + Xcode Command Line Tools + CocoaPods (`sudo gem install cocoapods` hoặc `brew install cocoapods`)
- **Cho Android:** Android Studio + Android SDK (API 35) + JDK 17

### 2.2. Tạo project ngay trong monorepo (song song `backend/` và `frontend-petshop/`)

```bash
# Tại thư mục gốc Petshop-express-nextjs/
flutter create \
  --org vn.wooflemeowcaron \
  --project-name mobile_petshop \
  --platforms android,ios \
  mobile-petshop

cd mobile-petshop
```

### 2.3. Bộ thư viện chuẩn (`pubspec.yaml`)

Giữ dependency gọn nhẹ, chỉ cài các gói ổn định, bảo trì tốt, tránh kéo thư viện thừa làm nặng file APK/IPA:

```bash
# Mạng & lưu trữ bảo mật
flutter pub add dio flutter_secure_storage uuid

# State & Routing
flutter pub add flutter_riverpod go_router

# UI, Ảnh & Định dạng tiếng Việt
flutter pub add cached_network_image google_fonts intl flutter_markdown url_launcher

# Chọn & nén ảnh đánh giá (hỗ trợ HEIC trên iPhone)
flutter pub add image_picker flutter_image_compress path_provider

# Dev tools (icon, splash, lint, mock test)
flutter pub add --dev flutter_launcher_icons flutter_native_splash mocktail
```

> **Ghi chú về JSON serialization:** Dự án quy mô vừa (~15 model), bạn có thể viết tay `factory Model.fromJson(Map<String, dynamic> json)` (nhanh, không cần chờ `build_runner`, dễ kiểm soát ép kiểu `num`/`int`) hoặc dùng `freezed` + `json_serializable` nếu muốn sinh code tự động.

---

## 3. Cấu trúc thư mục chuẩn Flutter (MVVM + Repository)

Tách rõ 3 tầng: **Data** (Services + Repositories) → **Domain** (Models bất biến) → **UI** (Views + ViewModels/Notifiers theo từng tính năng). Tuyệt đối không gọi `Dio` trực tiếp trong Widget.

```text
mobile-petshop/
├── assets/
│   ├── brand/                 # Copy từ docs/brand/woofle-meowcaron-brand-kit/logo/png/
│   │   ├── logo-icon-512.png
│   │   └── logo-ngang-1200.png
│   └── images/
├── lib/
│   ├── main.dart              # Khởi tạo ProviderScope + MaterialApp.router
│   ├── config/
│   │   ├── app_config.dart    # API_BASE_URL, BRAND_SLUG từ --dart-define
│   │   └── router.dart        # GoRouter + StatefulShellRoute (4 tab) + Auth redirect
│   ├── data/
│   │   ├── services/
│   │   │   ├── api_client.dart        # Cấu hình Dio + timeout + envelope parser
│   │   │   ├── auth_interceptor.dart  # QueuedInterceptor xử lý RTR an toàn
│   │   │   ├── token_storage.dart     # Bọc flutter_secure_storage
│   │   │   └── image_compressor.dart  # Thu nhỏ ảnh <= 2000px, < 4MB trước khi upload
│   │   └── repositories/
│   │       ├── auth_repository.dart
│   │       ├── catalog_repository.dart   # Categories, Products, Search, Settings
│   │       ├── cart_repository.dart
│   │       ├── order_repository.dart
│   │       ├── review_repository.dart
│   │       └── content_repository.dart   # Blog, Contact, QuoteRequest
│   ├── domain/
│   │   └── models/
│   │       ├── api_envelope.dart      # ApiEnvelope<T>, PageMeta, ApiException
│   │       ├── customer.dart
│   │       ├── category.dart          # Kèm helper dựng cây 3 tầng
│   │       ├── product.dart           # Product, ProductVariant, ProductImage
│   │       ├── cart.dart              # Cart, CartLine, warnings
│   │       ├── order.dart             # Order, OrderItem, ShippingAddress, BankInfo
│   │       ├── review.dart            # PublicReview, OwnReview, ReviewSummary
│   │       └── blog_post.dart
│   └── ui/
│       ├── core/
│       │   ├── theme/
│       │   │   ├── app_colors.dart    # Token màu Woofle & Meowcaron
│       │   │   └── app_theme.dart     # ThemeData Material 3 + Typography
│       │   ├── utils/
│       │   │   ├── formatters.dart    # formatVnd(), formatVnDate(), cloudinaryUrl()
│       │   │   └── validators.dart    # Validate SĐT, email, mật khẩu khớp backend
│       │   └── widgets/
│       │       ├── app_scaffold_shell.dart  # BottomNav 4 tab + badge giỏ hàng
│       │       ├── product_card.dart
│       │       ├── network_image_box.dart   # CachedNetworkImage + Cloudinary resize
│       │       ├── state_views.dart         # LoadingSkeleton, EmptyView, ErrorRetryView
│       │       └── quantity_stepper.dart
│       └── features/
│           ├── home/          # Trang chủ (Hero slider, Danh mục, SP nổi bật, Blog mới)
│           ├── catalog/       # Cây danh mục, Lọc/Sắp xếp, Tìm kiếm không dấu
│           ├── product/       # Chi tiết SP, Chọn biến thể, Thường mua kèm, Đánh giá
│           ├── cart/          # Giỏ hàng + cảnh báo tồn kho
│           ├── checkout/      # Đặt hàng COD / Chuyển khoản + Idempotency-Key
│           ├── orders/        # Danh sách đơn, Chi tiết đơn, VietQR/Chuyển khoản, Viết đánh giá
│           ├── auth/          # Đăng nhập, Đăng ký, Quên mật khẩu
│           └── account/       # Tài khoản, Đánh giá của tôi, Liên hệ / Tư vấn
└── test/
    ├── data/
    │   └── auth_interceptor_test.dart  # Test 5 request 401 đồng thời chỉ refresh 1 lần!
    └── ui/
        └── checkout_flow_test.dart
```

---

## 4. Design System & Theme khớp 100% Brand Kit

Lấy đúng mã màu và font từ [`docs/brand/woofle-meowcaron-brand-kit/code/brand-tokens.json`](../brand/woofle-meowcaron-brand-kit/code/brand-tokens.json) (`muted` và `line` không có trong file token — là màu phụ tự chọn):

```dart
// lib/ui/core/theme/app_colors.dart
import 'package:flutter/material.dart';

abstract final class AppColors {
  static const cyan = Color(0xFF009E91);      // Màu chính: banner, brand
  static const teal = Color(0xFF00796F);      // Nút chính, link, chữ cyan trên nền trắng
  static const dark = Color(0xFF064E4A);      // Chữ tiêu đề đậm
  static const yellow = Color(0xFFFFC727);    // Điểm nhấn phụ, sao đánh giá, nhãn "Mới"
  static const coral = Color(0xFFFF6B5B);     // Khuyến mãi, giảm giá, cảnh báo lỗi
  static const mint = Color(0xFFE3F8F5);      // Nền khối, thẻ nổi bật
  static const paper = Color(0xFFF5FAF8);     // Nền trang
  static const white = Color(0xFFFFFFFF);
  static const muted = Color(0xFF5B6B68);     // Chữ phụ
  static const line = Color(0xFFD5E6E3);      // Viền nhẹ
}
```

```dart
// lib/ui/core/theme/app_theme.dart
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'app_colors.dart';

ThemeData buildAppTheme() {
  final baseText = GoogleFonts.beVietnamProTextTheme().apply(
    bodyColor: AppColors.dark,
    displayColor: AppColors.dark,
  );
  final brandFont = GoogleFonts.fredoka().fontFamily;

  return ThemeData(
    useMaterial3: true,
    colorScheme: ColorScheme.fromSeed(
      seedColor: AppColors.cyan,
      primary: AppColors.teal,
      secondary: AppColors.yellow,
      error: AppColors.coral,
      surface: AppColors.white,
    ),
    scaffoldBackgroundColor: AppColors.paper,
    textTheme: baseText.copyWith(
      headlineSmall: baseText.headlineSmall?.copyWith(fontFamily: brandFont, fontWeight: FontWeight.w600),
      titleLarge: baseText.titleLarge?.copyWith(fontFamily: brandFont, fontWeight: FontWeight.w600),
    ),
    // Tối ưu cảm giác bấm tối thiểu 48dp trên cả iOS & Android
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 48),
        shape: const StadiumBorder(),
        backgroundColor: AppColors.teal,
        foregroundColor: AppColors.white,
        textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: AppColors.white,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: AppColors.line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: AppColors.line),
      ),
    ),
    // Hiệu ứng chuyển trang mượt chuẩn nền tảng (Cupertino swipe-back trên iOS)
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: {
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
        TargetPlatform.android: PredictiveBackPageTransitionsBuilder(),
      },
    ),
  );
}
```

---

## 5. Tầng Mạng (Dio), Auth & Bảo vệ Refresh Token Rotation (RTR)

> **CẢNH BÁO QUAN TRỌNG NHẤT KHI KẾT NỐI BACKEND NÀY:**
> Trong `backend/services/token.service.ts`, Refresh Token là **dùng một lần và KHÔNG có thời gian ân hạn (grace period)**. Nếu 2 màn hình hoặc 2 API cùng bị `401` và cùng gọi `POST /api/v1/auth/refresh` với cùng 1 refresh token, backend sẽ coi đó là hành vi đánh cắp token (Reuse Detection) và **thu hồi toàn bộ phiên đăng nhập của khách hàng trên MỌI thiết bị (cả Web lẫn App)**.

### 5.1. Lưu trữ Token an toàn (`TokenStorage`)

Tuyệt đối **không** dùng `SharedPreferences`. Phải dùng `flutter_secure_storage` (Keychain trên iOS, EncryptedSharedPreferences trên Android):

```dart
// lib/data/services/token_storage.dart
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class TokenStorage {
  static const _accessKey = 'wm_access_token';
  static const _refreshKey = 'wm_refresh_token';

  final FlutterSecureStorage _storage = const FlutterSecureStorage(
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );

  Future<String?> readAccessToken() => _storage.read(key: _accessKey);
  Future<String?> readRefreshToken() => _storage.read(key: _refreshKey);

  Future<void> saveTokens({required String accessToken, required String refreshToken}) async {
    await Future.wait([
      _storage.write(key: _accessKey, value: accessToken),
      _storage.write(key: _refreshKey, value: refreshToken),
    ]);
  }

  Future<void> clear() async {
    await Future.wait([
      _storage.delete(key: _accessKey),
      _storage.delete(key: _refreshKey),
    ]);
  }
}
```

### 5.2. Envelope chuẩn & Lỗi từ Express (`ApiEnvelope`, `ApiException`)

Mọi response từ backend đều có dạng `{ data, meta, error }` (`backend/utils/ApiResponse.ts`):

```dart
// lib/domain/models/api_envelope.dart
class PageMeta {
  const PageMeta({required this.page, required this.pageSize, required this.total});
  final int page;
  final int pageSize;
  final int total;

  bool get hasMore => page * pageSize < total;

  factory PageMeta.fromJson(Map<String, dynamic> json) => PageMeta(
        page: (json['page'] as num).toInt(),
        pageSize: (json['pageSize'] as num).toInt(),
        total: (json['total'] as num).toInt(),
      );
}

class ApiException implements Exception {
  const ApiException({
    required this.code,
    required this.message,
    this.statusCode,
    this.fieldErrors = const {},
  });

  final String code;
  final String message;
  final int? statusCode;
  final Map<String, String> fieldErrors;

  @override
  String toString() => 'ApiException($code, $statusCode): $message';
}
```

### 5.3. `AuthInterceptor` với `QueuedInterceptor` (Chống race condition RTR 100%)

Cơ chế hoạt động:
1. `QueuedInterceptor` của `Dio` đảm bảo mọi lỗi `401` được xử lý **tuần tự từng cái một** (request thứ 2 phải đứng chờ request thứ 1 xử lý xong).
2. Khi request #1 gọi `/auth/refresh` thành công và lưu `accessToken` mới vào `TokenStorage`, request #2 đến lượt chạy sẽ **so sánh `Authorization` cũ của nó với `accessToken` mới trong storage**. Vì khác nhau, request #2 **KHÔNG gọi `/auth/refresh` nữa**, mà dùng luôn `accessToken` mới để retry!
3. Dùng một `Dio` riêng (`_refreshDio`, không gắn `AuthInterceptor`) cho `/auth/refresh` để không bao giờ rơi vào vòng lặp vô hạn.

```dart
// lib/data/services/auth_interceptor.dart
import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';
import '../../config/app_config.dart';
import 'token_storage.dart';

class AuthInterceptor extends QueuedInterceptor {
  AuthInterceptor({
    required this.storage,
    required this.dio,
    required this.onSessionExpired,
  }) : _refreshDio = Dio(BaseOptions(
          baseUrl: AppConfig.apiBaseUrl,
          connectTimeout: const Duration(seconds: 30),
          receiveTimeout: const Duration(seconds: 30),
          headers: {
            'Accept': 'application/json',
            'X-Brand-Slug': AppConfig.brandSlug,
          },
        ));

  final TokenStorage storage;
  final Dio dio;
  final Dio _refreshDio;
  final void Function() onSessionExpired;
  static const _uuid = Uuid();

  @override
  Future<void> onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    options.headers['X-Brand-Slug'] = AppConfig.brandSlug;
    options.headers['X-Request-Id'] = _uuid.v4();

    // Không tự đính kèm Bearer token lên chính các route login/register/refresh
    final skipAuth = options.extra['skipAuth'] == true;
    if (!skipAuth) {
      final token = await storage.readAccessToken();
      if (token != null && token.isNotEmpty) {
        options.headers['Authorization'] = 'Bearer $token';
      }
    }
    handler.next(options);
  }

  @override
  Future<void> onError(DioException err, ErrorInterceptorHandler handler) async {
    final status = err.response?.statusCode;
    final req = err.requestOptions;

    // Chỉ thử refresh khi đúng 401, không phải auth endpoint, và chưa retry lần nào
    if (status != 401 || req.extra['skipAuth'] == true || req.extra['retried'] == true) {
      return handler.next(err);
    }

    final sentAuth = req.headers['Authorization'] as String?;
    final currentAccess = await storage.readAccessToken();

    // Trường hợp request #2 xếp hàng sau request #1 đã refresh thành công:
    if (currentAccess != null && sentAuth != 'Bearer $currentAccess') {
      return _retry(req, currentAccess, handler);
    }

    final refreshToken = await storage.readRefreshToken();
    if (refreshToken == null || refreshToken.isEmpty) {
      await storage.clear();
      onSessionExpired();
      return handler.next(err);
    }

    try {
      final res = await _refreshDio.post<Map<String, dynamic>>(
        '/auth/refresh',
        data: {'refreshToken': refreshToken},
      );
      final data = res.data?['data'] as Map<String, dynamic>?;
      final newAccess = data?['accessToken'] as String?;
      final newRefresh = data?['refreshToken'] as String?;

      if (newAccess == null || newRefresh == null) {
        throw DioException(requestOptions: req);
      }

      await storage.saveTokens(accessToken: newAccess, refreshToken: newRefresh);
      return _retry(req, newAccess, handler);
    } on DioException catch (refreshErr) {
      // Nếu backend trả 4xx (token hết hạn / bị thu hồi): đăng xuất phiên cục bộ.
      // Nếu lỗi mạng / 5xx: giữ nguyên refreshToken để người dùng thử lại sau!
      final code = refreshErr.response?.statusCode;
      if (code != null && code >= 400 && code < 500) {
        await storage.clear();
        onSessionExpired();
      }
      return handler.next(err);
    }
  }

  Future<void> _retry(
    RequestOptions req,
    String newAccessToken,
    ErrorInterceptorHandler handler,
  ) async {
    try {
      final cloned = req.copyWith(
        headers: {...req.headers, 'Authorization': 'Bearer $newAccessToken'},
        extra: {...req.extra, 'retried': true},
      );
      final response = await dio.fetch<dynamic>(cloned);
      handler.resolve(response);
    } on DioException catch (retryErr) {
      handler.next(retryErr);
    }
  }
}
```

### 5.4. Xử lý lỗi & Render Free Cold-Start trong `ApiClient`

- Đặt `connectTimeout: Duration(seconds: 35)` và `receiveTimeout: Duration(seconds: 35)` nếu backend chạy Render Free (ngủ sau 15 phút không có traffic).
- Khi gọi `GET` gặp `503 TRY_AGAIN` (từ `errorHandler.ts` khi DB bận), có thể thử lại 1 lần sau 500ms. Với `POST`/`PATCH`/`DELETE`, **không tự retry mù** trừ khi có `Idempotency-Key`.
- Chuyển đổi lỗi `VALIDATION_ERROR` (mảng `details: [{ path, msg }]`) thành `Map<String, String>` để tô đỏ đúng ô nhập liệu trên form Flutter.

---

## 6. Ánh xạ API Contract Backend cho App Khách hàng

Tất cả các endpoint dưới đây đều đã có sẵn trong `backend/routes/` (Base URL: `${API_BASE_URL}`):

### 6.1. Xác thực & Tài khoản
| Tính năng | Method & Path | Auth | Payload / Ghi chú |
|---|---|---|---|
| Đăng nhập | `POST /auth/login` | Không (`skipAuth: true`) | `{ email, password }` → `{ user, accessToken, refreshToken }` |
| Đăng ký | `POST /auth/register` | Không (`skipAuth: true`) | `{ email, password, confirmPassword, fullName }` (mật khẩu >= 8, hoa, thường, số, ký tự đặc biệt, <= 128) → `201 { user, accessToken, refreshToken }`; email trùng → `409 EMAIL_TAKEN` |
| Làm mới phiên | `POST /auth/refresh` | Không (dùng `_refreshDio`) | `{ refreshToken }` → `{ accessToken, refreshToken }` |
| Thông tin tài khoản | `GET /auth/me` | Bearer | `{ id, email, fullName, role }` |
| Quên mật khẩu | `POST /auth/request-password-reset` | Không | `{ email }` → luôn trả 200 cùng 1 thông báo |
| Đặt lại mật khẩu | `POST /auth/reset-password` | Không | `{ email, token, newPassword }` |
| Đăng xuất | `POST /auth/logout` | Không bắt buộc | `{ refreshToken }` → xóa token local kể cả khi mất mạng |

### 6.2. Trang chủ, Danh mục & Sản phẩm
| Tính năng | Method & Path | Query / Ghi chú |
|---|---|---|
| Cấu hình shop & trang chủ | `GET /settings` | `?keys=homepage_hero_slides,homepage_category_circles,homepage_promo_1,...,bank_name,bank_account,bank_holder,shop_phone` → `data` là object phẳng `{ key: value }` (value luôn là chuỗi, các key homepage dạng JSON string) |
| Cây danh mục | `GET /categories` | Trả danh sách phẳng đã sort theo `sortOrder`, app tự dựng cây 3 tầng từ `parentId` (gốc `slug == 'petshop'`) |
| Danh sách / Tìm kiếm SP | `GET /products` | `?categorySlug=cho&q=pate+meo&brand=Royal+Canin&sort=-createdAt\|price\|-price&page=1&pageSize=12` (`q` 2–100 ký tự sau bỏ dấu; `pageSize` mặc định 12, tối đa 50) → `data` là mảng, `meta = { page, pageSize, total }` |
| Chi tiết sản phẩm | `GET /products/:slug` | Kèm `variants` (đã sort giá tăng dần), `images` (theo `position`), `category.attributes`, `related` ("Thường mua kèm"), `reviewCount`, `ratingSum` |
| Đánh giá công khai của SP | `GET /products/:slug/reviews` | `?rating=5&hasImages=true&sort=newest\|highest\|lowest&page=1&pageSize=10` (tối đa 20) → `data` là mảng đánh giá, `meta = { page, pageSize, total, summary }` |

### 6.3. Giỏ hàng, Đặt hàng & Đơn hàng (Yêu cầu `Bearer` + `X-Brand-Slug: petshop`)
| Tính năng | Method & Path | Payload / Lưu ý quan trọng |
|---|---|---|
| Xem giỏ hàng | `GET /cart` | Trả `{ id, brandSlug, items, subtotal, hasIssues }` (`id: null` khi chưa có giỏ). Mỗi dòng có `available` và `warnings` (`UNAVAILABLE`, `OUT_OF_STOCK`, `INSUFFICIENT_STOCK`) |
| Thêm vào giỏ | `POST /cart/items` | `{ variantId, quantity }` (`1..99`, cộng dồn vào dòng có sẵn, tối đa 50 dòng khác nhau/giỏ → quá thì `409 CART_FULL`). Trả 201 `{ id, quantity, available, warning }` |
| Đổi số lượng | `PATCH /cart/items/:id` | `{ quantity }` (`1..99`, giá trị tuyệt đối — không cộng dồn) |
| Xóa khỏi giỏ | `DELETE /cart/items/:id` | Xóa 1 dòng |
| **Đặt hàng** | `POST /orders` | **App luôn nên gửi header `Idempotency-Key` (UUID v4)** — backend cho phép bỏ trống, nhưng khi có thì phải 8–100 ký tự `[A-Za-z0-9_-]`. Body: `{ paymentMethod: 'COD' \| 'BANK_TRANSFER', shippingAddress: { fullName, phone, addressLine, city }, note }`. Trả `201` (đơn mới) hoặc `200` (gửi lại cùng key). Lỗi: `409 OUT_OF_STOCK`, `409 PRODUCT_UNAVAILABLE`, `422 CART_EMPTY`. Giới hạn 20 đơn/giờ/tài khoản (`429 RATE_LIMITED`) |
| Đơn hàng của tôi | `GET /orders` | `?page=1&pageSize=10` (tối đa 50) → có `meta.total` để phân trang chính xác |
| Chi tiết 1 đơn | `GET /orders/:code` | Kèm `items[].product` (`{ id, slug }`) để mở nút "Viết đánh giá" khi `orderStatus == 'COMPLETED'` |

### 6.4. Đánh giá, Báo giá, Blog & Liên hệ
| Tính năng | Method & Path | Auth | Ghi chú |
|---|---|---|---|
| Kiểm tra quyền đánh giá | `GET /reviews/eligibility?productId=...` | Bearer | `{ canReview, review }` (chỉ `true` khi có đơn `COMPLETED` chứa SP) |
| Upload ảnh đánh giá | `POST /reviews/images` | Bearer | `multipart/form-data`, field tên **`image`**, JPG/PNG/WebP <= 5MB (nên nén <= 4MB trên app), tối đa 10 ảnh/giờ |
| Tạo / Sửa đánh giá | `POST /reviews` / `PATCH /reviews/:id` | Bearer | `{ productId, rating: 1..5, content: 10..2000, images: [...] (<= 3) }`. Sửa xong về `PENDING` chờ duyệt |
| Đánh giá của tôi | `GET /reviews/mine` | Bearer | Danh sách đánh giá đã viết |
| Gửi tư vấn báo giá | `POST /quote-requests` | Optional Bearer + `X-Brand-Slug` | `{ customerName, phone, address, email, note, items: [{ variantId, quantity }] }` (10 lần / 15 phút / IP) |
| Tin tức / Blog | `GET /blog`, `GET /blog/:slug` | Không | `?categorySlug=...&page=1&pageSize=12` (mặc định 10, tối đa 50), render `content` Markdown bằng `flutter_markdown` |
| Liên hệ | `POST /contact` | Không | `{ name, email, phone, subject, message }` (5 lần / 15 phút / IP) |

---

## 7. Điều hướng (`go_router`) & Deep Linking Android / iOS

### 7.1. Bottom Navigation giữ trạng thái bằng `StatefulShellRoute.indexedStack`

Dùng 4 tab chính khớp thói quen mua sắm trên điện thoại, mỗi tab giữ riêng vị trí cuộn:
1. **Trang chủ** (`/home`)
2. **Danh mục** (`/catalog`)
3. **Giỏ hàng** (`/cart` — hiện badge số lượng từ `cartProvider`)
4. **Tài khoản** (`/account`)

Các màn chi tiết (`/product/:slug`, `/checkout`, `/orders/:code`, `/login`, `/register`) mở lên trên shell (ẩn Bottom Bar, hỗ trợ vuốt từ mép trái để quay lại trên iOS):

```dart
// lib/config/router.dart (rút gọn cấu trúc chính)
final routerProvider = Provider<GoRouter>((ref) {
  final rootNavigatorKey = GlobalKey<NavigatorState>();
  final authNotifier = ref.watch(authChangeNotifierProvider);

  return GoRouter(
    navigatorKey: rootNavigatorKey,
    initialLocation: '/home',
    refreshListenable: authNotifier,
    redirect: (context, state) {
      final loggedIn = authNotifier.isLoggedIn;
      final path = state.uri.path;
      final requiresAuth = path.startsWith('/checkout') || path.startsWith('/orders');
      if (!loggedIn && requiresAuth) {
        return '/login?next=${Uri.encodeComponent(state.uri.toString())}';
      }
      return null;
    },
    routes: [
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => AppScaffoldShell(navigationShell: shell),
        branches: [
          StatefulShellBranch(routes: [GoRoute(path: '/home', builder: (_, __) => const HomeScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/catalog', builder: (_, __) => const CatalogScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/cart', builder: (_, __) => const CartScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/account', builder: (_, __) => const AccountScreen())]),
        ],
      ),
      GoRoute(
        parentNavigatorKey: rootNavigatorKey,
        path: '/product/:slug',
        builder: (_, state) => ProductDetailScreen(slug: state.pathParameters['slug']!),
      ),
      GoRoute(
        parentNavigatorKey: rootNavigatorKey,
        path: '/checkout',
        builder: (_, __) => const CheckoutScreen(),
      ),
      GoRoute(
        parentNavigatorKey: rootNavigatorKey,
        path: '/orders/:code',
        builder: (_, state) => OrderDetailScreen(code: state.pathParameters['code']!),
      ),
      GoRoute(
        parentNavigatorKey: rootNavigatorKey,
        path: '/login',
        builder: (_, state) => LoginScreen(next: state.uri.queryParameters['next']),
      ),
      GoRoute(
        parentNavigatorKey: rootNavigatorKey,
        path: '/register',
        builder: (_, state) => RegisterScreen(next: state.uri.queryParameters['next']),
      ),
    ],
  );
});
```

### 7.2. Cấu hình Deep Link (khi đã có domain riêng)

Giúp người dùng bấm link sản phẩm `/san-pham/:slug` hoặc link `/dat-lai-mat-khau?token=...` từ Zalo/Email mở thẳng vào App:
- **Android:** Thêm `<intent-filter android:autoVerify="true">` trong `android/app/src/main/AndroidManifest.xml` và đặt file `https://<domain>/.well-known/assetlinks.json` trên frontend Next.js (`frontend-petshop/public/.well-known/assetlinks.json`).
- **iOS:** Đặt `<key>FlutterDeepLinkingEnabled</key><true/>` trong `ios/Runner/Info.plist`, thêm `applinks:<domain>` vào `ios/Runner/Runner.entitlements`, và phục vụ file `https://<domain>/.well-known/apple-app-site-association` (Content-Type `application/json`).

---

## 8. Triển khai các luồng nghiệp vụ quan trọng

### 8.1. Đồng bộ Auth ↔ Giỏ hàng (Tránh lặp lỗi web F-1)
- Ngay khi `login()` hoặc `register()` thành công → **gọi ngay `cartController.reload()`** trước khi điều hướng về màn đích (`next`).
- Ngay khi `logout()` hoặc `onSessionExpired()` kích hoạt → **xóa state giỏ hàng & địa chỉ nháp** trong Riverpod ngay lập tức.

### 8.2. Đặt hàng chuẩn Idempotency & Chuyển khoản VietQR
1. Khi mở `CheckoutScreen`, sinh **đúng 1** `_idempotencyKey = const Uuid().v4()` trong `initState()` (hoặc `ViewModel`).
2. Nếu mạng chập chờn / người dùng bấm lại "Đặt hàng" do timeout: **dùng lại đúng `_idempotencyKey` đó** → backend trả về đơn đã tạo (`200 OK`) thay vì tạo 2 đơn trùng!
3. Nếu khách quay về `CartScreen` sửa số lượng rồi vào lại `CheckoutScreen`: màn mới tự tạo `_idempotencyKey` mới.
4. Khi gặp mã lỗi `OUT_OF_STOCK` / `PRODUCT_UNAVAILABLE`: **giữ nguyên `TextEditingController` địa chỉ khách đã gõ**, chỉ hiện banner cảnh báo kèm nút quay lại Giỏ hàng và gọi `cartController.reload()`.
5. Sau khi đặt đơn `BANK_TRANSFER` thành công:
   - Hiển thị thông tin ngân hàng từ `GET /settings` (`bank_name`, `bank_account_number`, `bank_account_holder`), số tiền `grandTotal`, nội dung chuyển khoản là `order.code`, nút **Sao chép nhanh** (`Clipboard.setData`) và đồng hồ đếm ngược tới `order.expiresAt` (24 giờ).
   - Có thể hiển thị luôn ảnh QR thanh toán tự động (VietQR) với đúng số tiền & mã đơn để khách quét bằng app ngân hàng ngay trên điện thoại.

### 8.3. Upload ảnh đánh giá (Xử lý HEIC của iPhone + nén mượt)
iPhone chụp mặc định ở định dạng `.HEIC` (backend chỉ nhận JPG/PNG/WebP và giới hạn 5MB). Dùng `flutter_image_compress` để chuyển toàn bộ sang JPEG <= 2000px:

```dart
// lib/data/services/image_compressor.dart
import 'dart:io';
import 'package:flutter_image_compress/flutter_image_compress.dart';
import 'package:path_provider/path_provider.dart';
import 'package:uuid/uuid.dart';

Future<File> prepareReviewPhoto(XFile picked) async {
  final dir = await getTemporaryDirectory();
  final targetPath = '${dir.path}/${const Uuid().v4()}.jpg';

  final compressed = await FlutterImageCompress.compressAndGetFile(
    picked.path,
    targetPath,
    minWidth: 1600,
    minHeight: 1600,
    quality: 85,
    format: CompressFormat.jpeg, // Tự chuyển HEIC của iOS sang JPEG & xoay đúng EXIF
  );

  if (compressed == null) return File(picked.path);
  return File(compressed.path);
}
```

Sau khi nén xong, kiểm tra `await file.length() <= 4 * 1024 * 1024` rồi gửi bằng `Dio`:
```dart
final form = FormData.fromMap({
  'image': await MultipartFile.fromFile(file.path, filename: 'review.jpg', contentType: DioMediaType('image', 'jpeg')),
});
final res = await dio.post('/reviews/images', data: form);
```

---

## 9. Tối ưu hiệu năng & Trải nghiệm mượt trên Android + iOS

Để app chạy mượt **60/120fps**, không giật khung hình (jank) và tiết kiệm pin/RAM trên máy tầm trung:

### 9.1. Tối ưu ảnh Cloudinary (Tác động lớn nhất đến độ mượt & tốc độ 4G)
Ảnh gốc upload lên Cloudinary có thể nặng 1–3MB. Hãy viết 1 helper tự động chèn transformation của Cloudinary để tải đúng kích thước hiển thị (giảm 70–85% dung lượng tải):

```dart
// lib/ui/core/utils/formatters.dart
String cloudinaryUrl(String url, {int width = 600}) {
  const marker = '/image/upload/';
  if (!url.contains('res.cloudinary.com') || !url.contains(marker)) return url;
  // Chỉ chèn khi chưa có transformation
  return url.replaceFirst(marker, '/image/upload/f_auto,q_auto,w_$width,c_limit/');
}
```

Và khi render ảnh trong lưới sản phẩm, **luôn truyền `memCacheWidth`** cho `CachedNetworkImage` để Flutter không giải mã ảnh 4K vào RAM:
```dart
CachedNetworkImage(
  imageUrl: cloudinaryUrl(url, width: 600),
  memCacheWidth: 600,
  fit: BoxFit.cover,
  placeholder: (_, __) => const ColoredBox(color: AppColors.mint),
  errorWidget: (_, __, ___) => const Icon(Icons.pets, color: AppColors.muted),
)
```

### 9.2. Tối ưu dựng khung hình (Rendering & Scrolling)
- **Dùng Impeller:** Bật sẵn trên Flutter 3.27+ (iOS và Android API 29+), loại bỏ hiện tượng khựng shader ở lần cuộn đầu tiên.
- **Dùng `CustomScrollView` + `SliverGrid` / `SliverList`** cho Trang chủ và Danh mục thay vì lồng `ListView` trong `SingleChildScrollView` (`shrinkWrap: true` phá vỡ lazy-loading và gây giật nặng!).
- **Luôn dùng `const`** cho các widget tĩnh và chia nhỏ `Consumer` (Riverpod `ref.watch(provider.select((s) => s.itemCount))`) để khi thay đổi badge giỏ hàng **chỉ rebuild đúng icon badge**, không rebuild cả màn hình.
- Đặt `RepaintBoundary` quanh `HeroSlider` hoặc các animation đếm ngược thời gian chuyển khoản.
- **Debounce tìm kiếm 350ms** trước khi gọi `GET /products?q=...` và truyền `CancelToken` của `Dio` để hủy request cũ khi người dùng gõ tiếp (chống race condition kết quả tìm kiếm!).

### 9.3. Chuẩn cảm giác Native cho cả iOS & Android
- **Bàn phím ảo & Form:** Bọc trang form bằng `GestureDetector(onTap: () => FocusManager.instance.primaryFocus?.unfocus())`, đặt đúng `textInputAction` (`next` / `done`) và `keyboardType` (`emailAddress`, `phone`), `autofillHints` (`AutofillHints.email`, `AutofillHints.password`, `AutofillHints.telephoneNumber`) để iOS Keychain & Android Autofill tự điền cực nhanh.
- **Widget thích ứng nền tảng:** Dùng `RefreshIndicator.adaptive`, `CircularProgressIndicator.adaptive`, `Switch.adaptive`, `SafeArea` (đặc biệt thanh dính đáy "Thêm vào giỏ" / "Đặt hàng" trên iPhone có Home Indicator và Android gesture bar).
- **Chặn tràn chữ khi người dùng bật cỡ chữ lớn (Accessibility):** Không fix cứng `height` của thẻ text; cho phép `maxLines: 2, overflow: TextOverflow.ellipsis` ở tên sản phẩm.

---

## 10. Cấu hình Native Android & iOS, Icon/Splash và Build phát hành

### 10.1. Cấu hình Android (`android/`)
1. **`android/app/build.gradle.kts`:**
   - Đặt `minSdk = 24` (Android 7.0+, hỗ trợ tốt `flutter_secure_storage` & Impeller), `targetSdk = 35`, `compileSdk = 35`.
   - Bật `isMinifyEnabled = true` và `isShrinkResources = true` trong `buildTypes.release` để giảm ~40% kích thước app.
2. **`android/app/src/main/AndroidManifest.xml`:**
   - Thêm `<uses-permission android:name="android.permission.INTERNET"/>`.
   - Không cần xin `READ_EXTERNAL_STORAGE` (Android 13+ dùng hệ thống Photo Picker sẵn của `image_picker`, rất dễ qua duyệt Google Play).
   - **Quan trọng:** Chỉ cho phép HTTP thường (`usesCleartextTraffic="true"`) ở file `android/app/src/debug/AndroidManifest.xml` (để kết nối `10.0.2.2:4000` lúc dev); bản `main`/`release` bắt buộc chỉ dùng HTTPS!
3. **Ký ứng dụng (Release Signing):** Tạo `upload-keystore.jks` bằng `keytool`, cấu hình qua `android/key.properties` (**thêm `key.properties` và `*.jks` vào `.gitignore`!**).

### 10.2. Cấu hình iOS (`ios/`)
1. **`ios/Podfile`:** Đặt `platform :ios, '13.0'` (hoặc `14.0`).
2. **`ios/Runner/Info.plist`:**
   - Bắt buộc khai báo lý do dùng Camera & Thư viện ảnh bằng tiếng Việt rõ ràng (thiếu sẽ bị App Store từ chối ngay):
     ```xml
     <key>NSCameraUsageDescription</key>
     <string>Woofle &amp; Meowcaron cần truy cập camera để bạn chụp ảnh sản phẩm khi viết đánh giá.</string>
     <key>NSPhotoLibraryUsageDescription</key>
     <string>Woofle &amp; Meowcaron cần truy cập thư viện ảnh để bạn chọn ảnh đính kèm vào đánh giá sản phẩm.</string>
     ```
   - Không bật `NSAllowsArbitraryLoads = true` trên bản Release (chỉ bật `NSAllowsLocalNetworking = true` để gọi `127.0.0.1:4000` lúc dev).
3. **Bundle ID & Signing:** Mở `ios/Runner.xcworkspace` bằng Xcode → Signing & Capabilities → chọn Apple Developer Team và Bundle ID (ví dụ `vn.wooflemeowcaron.app`).

### 10.3. Icon & Màn hình chờ (Splash Screen) từ Brand Kit có sẵn

Copy `docs/brand/woofle-meowcaron-brand-kit/logo/png/logo-icon-512.png` vào `mobile-petshop/assets/brand/logo-icon-512.png`, rồi thêm vào `pubspec.yaml`:

```yaml
flutter_launcher_icons:
  android: true
  ios: true
  image_path: "assets/brand/logo-icon-512.png"
  adaptive_icon_background: "#009E91"
  adaptive_icon_foreground: "assets/brand/logo-icon-512.png"
  remove_alpha_ios: true

flutter_native_splash:
  color: "#009E91"
  image: "assets/brand/logo-icon-512.png"
  android_12:
    color: "#009E91"
    image: "assets/brand/logo-icon-512.png"
```

Chạy sinh tự động cho cả Android và iOS:
```bash
dart run flutter_launcher_icons
dart run flutter_native_splash:create
```

---

## 11. Kiểm thử (Testing), Checklist QA & Mở rộng Push Notification (FCM)

### 11.1. Các bài test bắt buộc phải có trước khi phát hành
1. **Unit test `AuthInterceptor` (Quan trọng nhất):** Mock 5 request gọi đồng thời đều nhận `401` → khẳng định `/auth/refresh` chỉ được gọi **đúng 1 lần**, và cả 5 request đều retry thành công với token mới.
2. **Unit test `Cart` & `Checkout`:** Kiểm tra giữ cùng `Idempotency-Key` khi bấm lại sau lỗi mạng, và đổi `Idempotency-Key` khi quay lại sửa giỏ.
3. **Widget test:** Form đăng nhập/đăng ký, chọn biến thể sản phẩm hết hàng (disable nút thêm giỏ), kiểm tra hiển thị giá VND (`125.000 ₫`) và cảnh báo tồn kho.
4. Chạy tự động:
   ```bash
   flutter analyze
   flutter test
   ```

### 11.2. Checklist kiểm tra trên máy thật Android & iOS (trước khi đưa lên Store)
- [ ] **Đồng bộ Web ↔ App:** Thêm 2 món trên Web → mở App đăng nhập cùng tài khoản thấy đủ 2 món → đặt đơn COD trên App → mở Web `/tai-khoan` thấy đơn mới & tồn kho giảm đúng.
- [ ] **Hết hạn Access Token (15 phút):** Mở app, đợi > 15 phút (hoặc đổi JWT TTL dev thành 15 giây để test nhanh), bấm mở đồng thời Giỏ hàng + Đơn hàng → app tự refresh âm thầm, **không bị văng ra đăng nhập trên cả App lẫn Web**.
- [ ] **Đứt mạng giữa chừng:** Bật chế độ máy bay lúc đang mở app / đang đặt đơn → hiện thông báo mất mạng rõ ràng, không crash, không xóa nhầm phiên đăng nhập.
- [ ] **Chụp & tải ảnh đánh giá trên iPhone thật (HEIC):** Chọn ảnh Live Photo / HEIC > 5MB → app tự nén thành JPEG < 4MB, xoay đúng chiều đứng, upload thành công lên Cloudinary.
- [ ] **Độ mượt cuộn (Profile Mode):** Chạy `flutter run --profile` mở Performance Overlay trên cả Android và iOS → thanh UI & Raster đều xanh (< 16ms/frame).
- [ ] **SafeArea & cỡ chữ lớn:** Kiểm tra trên iPhone màn hình tai thỏ/Dynamic Island, iPhone SE màn hình nhỏ (375pt), và Android 360dp với cỡ chữ hệ thống 130%.

### 11.3. Lộ trình xây dựng theo 4 tuần (Gợi ý thực tế)
- **Tuần 1 — Nền tảng:** Khởi tạo `mobile-petshop/`, Theme Brand Kit, `ApiClient` + `AuthInterceptor` (RTR) + unit test 401 đồng thời, Đăng nhập / Đăng ký / Quên mật khẩu, `GoRouter` 4 tab.
- **Tuần 2 — Mua sắm (Catalog):** Trang chủ (Hero slider, vòng danh mục, sản phẩm nổi bật từ `/settings` & `/products`), Cây danh mục 3 tầng, Tìm kiếm không dấu + Lọc/Sắp xếp, Chi tiết sản phẩm + Chọn biến thể + Thường mua kèm.
- **Tuần 3 — Giỏ hàng, Đặt hàng & Đánh giá:** Giỏ hàng đồng bộ DB, Checkout COD & Chuyển khoản + `Idempotency-Key` + VietQR, Lịch sử & Chi tiết đơn hàng, Viết đánh giá + nén/upload ảnh.
- **Tuần 4 — Hoàn thiện & Phát hành:** Blog & Liên hệ/Tư vấn báo giá, Deep link, tối ưu Cloudinary & Profile mode trên máy thật Android/iOS, App Icon/Splash, build TestFlight (iOS) & Internal Testing (Google Play).

### 11.4. Giai đoạn 2 — Thêm Thông báo đẩy (Push Notification với FCM)
Khi app đã chạy ổn định và bạn muốn khách nhận thông báo ngay lúc Admin bấm **"Đã xác nhận thanh toán" / "Đang giao" / "Hoàn tất"** trên Web:
1. **Backend:** Thêm bảng `DeviceToken (id, userId, token, platform, updatedAt)` trong Prisma + 2 API `POST /api/v1/devices` (đăng ký token lúc đăng nhập) và `DELETE /api/v1/devices` (xóa lúc đăng xuất).
2. Cài `firebase-admin` ở backend, gửi push bất đồng bộ (không block transaction!) sau khi `confirmPayment`, `updateFulfilmentStatus`, `cancelOrder` commit thành công.
3. **Flutter:** Cài `firebase_core` + `firebase_messaging` + `flutter_local_notifications`, bấm vào thông báo gọi `router.push('/orders/$code')`.

> **Lưu ý nhỏ ở Backend trước khi mở rộng nhiều user Mobile:**
> - Đợt 3 và Đợt 4 của audit (`resetPassword` gọi `lockUser` trong transaction; `saveProductForm` khoá biến thể theo thứ tự cố định; index đơn hàng + newsletter) đã sửa ngày 2026-12-13 ([plan audit](../superpowers/plans/2026-12-13-audit-fixes.md)).
> - `authLimiter` (`backend/routes/auth.route.ts`) hiện đếm theo IP: 10 lần / 15 phút; ngoài ra đã có limiter riêng theo email (đăng nhập sai: 50 / 15 phút; quên mật khẩu: 5 / giờ). Khi lượng người dùng 4G tăng, cân nhắc nới trần theo IP để tránh nhiều khách 4G dùng chung IPv4 (CGNAT) bị chạm trần 10 lần/15 phút.
