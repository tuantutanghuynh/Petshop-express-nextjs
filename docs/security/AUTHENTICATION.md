# Bảo Mật Phiên Với Refresh Token Rotation & Reuse Detection (Trụ Cột 4)

> **Dự án:** Petshop E-Commerce (Express 5 + PostgreSQL 15+ / Prisma 7.9 + Next.js 16 App Router)  
> **Cập nhật:** 2026-12-15 — đối chiếu với code hiện tại (ADR-010, ADR-020, ADR-029, ADR-031, ADR-033, ADR-034). Tài liệu này thay thế `SESSION_SECURITY_AND_RTR.md` (đã xoá vì trùng nội dung).  
> **Trụ Cột 4:** Bảo mật phiên làm việc với mô hình Hybrid Tokens (Stateless JWT + Stateful Opaque Refresh Token), Xoay vòng token (RTR), Tự động phát hiện tái sử dụng (Reuse Detection) và Lưu trữ Cookie chuẩn Doanh nghiệp.

---

## Mục Lục
1. [Bản Chất Vấn Đề: Lỗ Hổng Của Stateless JWT & Phiên Dài Hạn](#1-bản-chất-vấn-đề-lỗ-hổng-của-stateless-jwt--phiên-dài-hạn)
   - [3 Lỗ hổng chí mạng của kiến trúc JWT truyền thống](#3-lỗ-hổng-chí-mạng-của-kiến-trúc-jwt-truyền-thống)
2. [Chiến Lược Token Lai (Hybrid Token Lifecycle)](#2-chiến-lược-token-lai-hybrid-token-lifecycle)
   - [So sánh Access Token vs Refresh Token](#so-sánh-access-token-vs-refresh-token-trong-dự-án)
3. [Kiến Trúc Refresh Token Rotation (RTR) & Bảo Mật Hash](#3-kiến-trúc-refresh-token-rotation-rtr--bảo-mật-hash)
   - [Lưu trữ băm SHA-256 trước khi chạm CSDL](#lưu-trữ-băm-sha-256-trước-khi-chạm-csdl)
   - [Nguyên tắc sử dụng 1 lần duy nhất (Single-Use Token)](#nguyên-tắc-sử-dụng-1-lần-duy-nhất-single-use-token)
4. [Cơ Chế Phát Hiện Tái Sử Dụng Trái Phép (Automatic Reuse Detection)](#4-cơ-chế-phát-hiện-tái-sử-dụng-trái-phép-automatic-reuse-detection)
   - [Kịch bản 1: Kẻ gian dùng token sau khi nạn nhân đã refresh](#kịch-bản-1-kẻ-gian-dùng-token-sau-khi-nạn-nhân-đã-refresh)
   - [Kịch bản 2: Kẻ gian dùng token trước khi nạn nhân kịp refresh](#kịch-bản-2-kẻ-gian-dùng-token-trước-khi-nạn-nhân-kịp-refresh)
5. [Phòng Ngừa Race Condition Bằng Conditional Atomic Update](#5-phòng-ngừa-race-condition-bằng-conditional-atomic-update)
   - [Hiểm họa nhân bản phiên khi refresh đồng thời](#hiểm-họa-nhân-bản-phiên-khi-refresh-đồng-thời)
   - [Giải pháp `updateMany` có điều kiện trong transaction có khoá `User`](#giải-pháp-updatemany-có-điều-kiện-trong-transaction-có-khoá-user)
6. [Lớp Phòng Thủ Frontend & Next.js BFF (Session Cookie An Toàn)](#6-lớp-phòng-thủ-frontend--nextjs-bff-session-cookie-an-toàn)
7. [Minh Chứng Thực Nghiệm Từ Bộ Kiểm Thử Vitest (`auth.test.ts`)](#7-minh-chứng-thực-nghiệm-từ-bộ-kiểm-thử-vitest-authtestts)
8. [Bảng Tra Cứu Mã Nguồn Thành Phần Xác Thực](#8-bảng-tra-cứu-mã-nguồn-thành-phần-xác-thực)
9. [Các Lớp Bảo Vệ Bổ Sung (Mật khẩu, Đặt lại mật khẩu, Rate Limit, Dọn token)](#9-các-lớp-bảo-vệ-bổ-sung-mật-khẩu-đặt-lại-mật-khẩu-rate-limit-dọn-token)

---

## 1. Bản Chất Vấn Đề: Lỗ Hổng Của Stateless JWT & Phiên Dài Hạn

Một trong những sai lầm phổ biến nhất trong các ứng dụng Web/Mobile hiện đại là **phát hành JSON Web Token (JWT) có thời hạn dài (ví dụ: 7 ngày hoặc 30 ngày)** và để phía client lưu trực tiếp vào `localStorage`.

### 3 Lỗ hổng chí mạng của kiến trúc JWT truyền thống:
1. **Stateless nên không thể thu hồi (No Immediate Revocation):**  
   Một khi Access Token JWT đã được ký (sign), nó hoàn toàn hợp lệ cho đến giây cuối cùng của hạn sử dụng (`exp`). Nếu token bị lộ (qua lỗ hổng XSS, rò rỉ log, bắt gói tin qua mạng công cộng hoặc người dùng bị mất thiết bị), **backend hoàn toàn bất lực**. Không có cách nào ngắt phiên làm việc đó nếu không đổi secret key của toàn bộ hệ thống (làm tất cả người dùng bị văng ra).
2. **Nguy cơ XSS đánh cắp phiên vĩnh viễn:**  
   Lưu token trong `localStorage` hay `sessionStorage` khiến bất kỳ đoạn mã JavaScript độc hại nào (từ thư viện npm bên thứ ba hoặc tấn công XSS) cũng có thể đọc trộm và gửi về máy chủ của kẻ tấn công.
3. **Nghịch lý giữa Trải Nghiệm (UX) và Bảo Mật (Security):**  
   - Nếu đặt thời hạn token ngắn (15 phút): Người dùng liên tục bị văng ra bắt đăng nhập lại, trải nghiệm rất tệ.
   - Nếu đặt thời hạn token dài (30 ngày): Lỗ hổng bảo mật bị kéo dài tới 1 tháng.

---

## 2. Chiến Lược Token Lai (Hybrid Token Lifecycle)

Hệ thống Petshop giải quyết triệt để bài toán này bằng mô hình **Xác thực lai (Hybrid Authentication)**:

```mermaid
graph LR
    subgraph AccessToken ["1. Access Token (Stateless)"]
        AT_Life["Thời hạn: 15 Phút\n(Ngắn hạn)"]
        AT_Payload["Chứa: { sub: userId, role }\nKý bằng HMAC-SHA256 (HS256 cố định)"]
        AT_Verify["Kiểm tra chữ ký trong RAM\nKhông tốn I/O Database"]
    end

    subgraph RefreshToken ["2. Refresh Token (Stateful & Opaque)"]
        RT_Life["Thời hạn: 7 Ngày\n(Dài hạn)"]
        RT_Storage["Opaque: 40 bytes ngẫu nhiên\nLưu Hash SHA-256 trong Database"]
        RT_Revoke["Có thể thu hồi tức thì (Revocation)\nÁp dụng Rotation (RTR)"]
    end
```

### So sánh Access Token vs Refresh Token trong dự án:

| Tiêu chí | Access Token ([`jwt.service.ts`](../../backend/services/jwt.service.ts)) | Refresh Token ([`token.service.ts`](../../backend/services/token.service.ts)) |
| :--- | :--- | :--- |
| **Bản chất** | JWT (JSON Web Token), mang chữ ký điện tử | Opaque Token (Chuỗi 40 bytes ngẫu nhiên hex) |
| **Thời gian sống (TTL)**| **15 phút** (Rất ngắn, thu hẹp cửa sổ rủi ro) | **7 ngày** (Đủ dài cho trải nghiệm mượt mà) |
| **Trạng thái lưu trữ** | **Stateless:** Không lưu trong database | **Stateful:** Lưu bản băm SHA-256 trong PostgreSQL |
| **Chi phí xác thực** | Siêu nhanh: Verify chữ ký bằng CPU, 0 I/O DB | Cần đọc DB khi xoay vòng token |
| **Payload dữ liệu** | Mang `{ sub, role }` phục vụ phân quyền RBAC tức thì | Không mang dữ liệu, chỉ là khóa định danh phiên |
| **Khả năng thu hồi** | Hết hạn tự nhiên sau 15 phút | Có thể thu hồi ngay lập tức (`revokedAt`) |
| **Nơi lưu phía trình duyệt** | Cookie `httpOnly` do Next.js BFF đặt (14 phút) | Cookie `httpOnly` do Next.js BFF đặt (7 ngày) |

`signAccessToken` / `verifyAccessToken` cố định thuật toán `HS256` ở cả hai chiều (token không tự chọn được cách kiểm tra). Production từ chối khởi động nếu `JWT_ACCESS_SECRET` ngắn hơn 32 ký tự (ADR-030). Middleware [`backend/middlewares/authenticate.ts`](../../backend/middlewares/authenticate.ts) đọc `Authorization: Bearer <token>`, gán `req.user = { id, role }`; mọi lỗi (thiếu header, sai chữ ký, hết hạn) đều trả cùng `401 UNAUTHENTICATED`.

---

## 3. Kiến Trúc Refresh Token Rotation (RTR) & Bảo Mật Hash

### Lưu trữ băm SHA-256 trước khi chạm CSDL
Mã nguồn tại [`backend/services/token.service.ts`](../../backend/services/token.service.ts):

```typescript
function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

// db: client Prisma hoặc transaction đang chạy (register, rotateRefreshToken truyền tx vào)
export async function issueRefreshToken(userId: string, db: Prisma.TransactionClient = prisma): Promise<string> {
  // Sinh 40 bytes ngẫu nhiên cryptographically secure = 80 ký tự hex
  const rawToken = crypto.randomBytes(40).toString('hex');

  await db.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS) // 7 ngày
    }
  });

  return rawToken;
}
```

- **Nguyên tắc cốt lõi:** Chuỗi token gốc (`rawToken`) **chỉ tồn tại dưới dạng cleartext đúng 1 lần duy nhất** khi gửi về cho client.
- Cơ sở dữ liệu **chỉ lưu trữ giá trị băm `tokenHash`**.
- *Ý nghĩa an ninh:* Nếu database của Petshop bị lộ (Data Dump Leak), kẻ tấn công **hoàn toàn không thể dùng dữ liệu hash để giả lập phiên đăng nhập** (tương tự như nguyên tắc băm mật khẩu).

---

### Nguyên tắc sử dụng 1 lần duy nhất (Single-Use Token)
- Mỗi Refresh Token được cấp phát là **độc nhất và chỉ sử dụng đúng 1 lần**.
- Khi client gửi yêu cầu cấp mới Access Token tại endpoint `POST /api/v1/auth/refresh`:
  1. Refresh Token hiện tại lập tức bị đánh dấu là **đã thu hồi** (`revokedAt = new Date()`).
  2. Hệ thống phát hành **một cặp token hoàn toàn mới** (Access Token mới + Refresh Token mới).
  3. Chuỗi xích token (Token Chain) liên tục tiến về phía trước. Một token cũ không bao giờ được phép sử dụng lại lần thứ hai.

---

## 4. Cơ Chế Phát Hiện Tái Sử Dụng Trái Phép (Automatic Reuse Detection)

Khi một Refresh Token đã bị thu hồi (`revokedAt !== null`) mà vẫn được ai đó gửi lên server, hệ thống nhận diện đây là **Tín hiệu Bị Tấn Công / Đánh Cắp Token (Theft Signal)**.

```mermaid
sequenceDiagram
    autonumber
    actor Victim as Nạn Nhân (Hợp lệ)
    actor Hacker as Kẻ Tấn Công
    participant API as Express API (/auth/refresh)
    participant DB as PostgreSQL (RefreshToken Table)

    Note over Victim, DB: Nạn nhân đang giữ RT-1 hợp lệ
    Hacker->>Victim: Đánh cắp thành công bản sao RT-1

    rect rgb(235, 248, 255)
    Note over Victim, API: Bước 1: Nạn nhân dùng RT-1 để refresh phiên
    Victim->>API: POST /auth/refresh { refreshToken: RT-1 }
    API->>DB: UPDATE RefreshToken SET revokedAt = now() WHERE token = RT-1
    API->>DB: INSERT RefreshToken (RT-2, userId, ...)
    API-->>Victim: Trả về { accessToken: AT-2, refreshToken: RT-2 }
    Note over Victim: Nạn nhân tiếp tục lướt app với RT-2
    end

    rect rgb(255, 235, 235)
    Note over Hacker, API: Bước 2: Kẻ gian cố gắng dùng RT-1 bị đánh cắp
    Hacker->>API: POST /auth/refresh { refreshToken: RT-1 }
    API->>DB: SELECT * FROM RefreshToken WHERE tokenHash = hash(RT-1)
    DB-->>API: Tìm thấy RT-1, NHƯNG revokedAt != NULL!
    Note over API: PHÁT HIỆN TÁI SỬ DỤNG (REUSE DETECTED)!<br/>Cảnh báo: Token đã bị đánh cắp!
    API->>DB: UPDATE RefreshToken SET revokedAt = now()<br/>WHERE userId = victimId AND revokedAt IS NULL
    Note over DB: Toàn bộ phiên của user (bao gồm RT-2) BỊ HỦY NGAY LẬP TỨC!
    API-->>Hacker: HTTP 401 INVALID_REFRESH_TOKEN
    end

    rect rgb(255, 245, 235)
    Note over Victim, API: Bước 3: Nạn nhân gọi API kế tiếp
    Victim->>API: POST /auth/refresh { refreshToken: RT-2 }
    API->>DB: SELECT * FROM RefreshToken WHERE tokenHash = hash(RT-2)
    DB-->>API: RT-2 ĐÃ BỊ THU HỒI bởi Kill-switch!
    API-->>Victim: HTTP 401 INVALID_REFRESH_TOKEN (BFF xoá cookie, trả trình duyệt 401 UNAUTHENTICATED)
    Note over Victim: Nạn nhân bị đăng xuất an toàn -> Đổi mật khẩu
    end
```

---

### Kịch bản 1: Kẻ gian dùng token sau khi nạn nhân đã refresh
1. Nạn nhân đăng nhập, nhận $RT_1$.
2. Kẻ gian đánh cắp được bản sao $RT_1$.
3. Nạn nhân tiếp tục dùng app, gọi `/auth/refresh` với $RT_1$. Hệ thống thu hồi $RT_1$ và cấp cho nạn nhân $RT_2$.
4. Một lúc sau, kẻ gian mang $RT_1$ gửi lên server:
   - Server tra cứu thấy $RT_1$ đã có `revokedAt !== null`.
   - **Reuse Detection lập tức kích hoạt!**
   - **Kill-Switch:** Lập tức thu hồi TOÀN BỘ các refresh token đang hoạt động của User:
     ```typescript
     await tx.refreshToken.updateMany({
       where: { userId, revokedAt: null },
       data: { revokedAt: new Date() }
     });
     ```
   - **Kết quả:** Phiên của nạn nhân ($RT_2$) và mọi thiết bị khác đều bị ngắt ngay lập tức, vô hiệu hóa hoàn toàn cơ hội đột nhập của hacker. Nạn nhân được yêu cầu đăng nhập lại.

---

### Kịch bản 2: Kẻ gian dùng token trước khi nạn nhân kịp refresh
1. Kẻ gian đánh cắp được $RT_1$ và lập tức gọi `/auth/refresh` trước nạn nhân.
2. Server chưa thấy $RT_1$ bị thu hồi nên cấp cho kẻ gian $RT_{\text{hacker}}$ và đánh dấu $RT_1$ là `revoked`.
3. Vài phút sau, nạn nhân mở app, gửi $RT_1$ lên để refresh:
   - Server nhận $RT_1$, thấy `revokedAt !== null`.
   - **Reuse Detection kích hoạt!**
   - Server phát lệnh thu hồi **toàn bộ token của User**, trong đó bao gồm chính $RT_{\text{hacker}}$ mà kẻ gian vừa nhận!
   - **Kết quả:** Kẻ gian lập tức bị đá văng khỏi hệ thống ở lần gọi API tiếp theo. Cửa xâm nhập bị đóng chặt hoàn toàn.

---

## 5. Phòng Ngừa Race Condition Bằng Conditional Atomic Update

### Hiểm họa nhân bản phiên khi refresh đồng thời
Nếu logic kiểm tra và cập nhật token được viết theo kiểu đọc-rồi-ghi thông thường:
```typescript
// ❌ SAI: Dễ bị race condition nhân bản phiên
const record = await prisma.refreshToken.findFirst({ where: { tokenHash } });
if (record.revokedAt !== null) return triggerReuseDetection();

// KHOẢNG TRỐNG VI GIÂY NẰM Ở ĐÂY!
await prisma.refreshToken.update({ where: { id: record.id }, data: { revokedAt: new Date() } });
await issueRefreshToken(record.userId);
```
Nếu có 10 request refresh gửi tới cùng một mili-giây:
- Cả 10 request đều chạy `findFirst` và thấy `revokedAt === null`.
- Cả 10 request đều tưởng mình là người đầu tiên, cùng update và cùng sinh ra 10 Refresh Token mới!
- **Hậu quả:** 1 token bị lộ lập tức biến thành 10 phiên độc lập sống song song và cơ chế Reuse Detection không bao giờ được kích hoạt!

### Giải pháp `updateMany` có điều kiện trong transaction có khoá `User`
Tại [`backend/services/token.service.ts`](../../backend/services/token.service.ts) (`rotateRefreshToken`, comment tiếng Việt thêm cho tài liệu):

```typescript
const record = await prisma.refreshToken.findFirst({ where: { tokenHash } });
if (!record) return null;

const { id, userId } = record;
return prisma.$transaction(async (tx) => {
  // Khoá dòng User (FOR NO KEY UPDATE): mọi thao tác đổi token của MỘT tài khoản chạy lần lượt (ADR-031)
  await lockUser(tx, userId);

  // Thu hồi bằng câu lệnh UPDATE có điều kiện (chưa thu hồi, chưa hết hạn) và kiểm tra số dòng
  const { count } = await tx.refreshToken.updateMany({
    where: { id, revokedAt: null, expiresAt: { gt: new Date() } },
    data: { revokedAt: new Date() },
  });

  if (count !== 1) {
    // 0 dòng: token đã bị tiêu (thua cuộc đua / replay) hoặc đã hết hạn
    const spent = await tx.refreshToken.count({ where: { id, revokedAt: { not: null } } });
    if (spent > 0) {
      // Token đã dùng xuất hiện lại -> Replay Attack -> Hủy toàn bộ phiên của user
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }
    return null; // controller trả 401 INVALID_REFRESH_TOKEN
  }

  // Cấp token mới TRONG CÙNG transaction
  return { userId, rawToken: await issueRefreshToken(userId, tx) };
});
```

Nhờ khoá `User` + câu lệnh `updateMany` có điều kiện `revokedAt: null`:
- Chỉ có duy nhất **1 request** nhận được `count === 1` và token mới.
- 9 request còn lại nhận `count === 0`, thấy token đã bị tiêu $\rightarrow$ kích hoạt thu hồi toàn bộ phiên (kể cả token vừa cấp cho request thắng). Kết quả: không bao giờ có hơn 1 phiên sống từ một token bị lộ.
- Thu hồi và cấp mới nằm trong một transaction: không còn khoảng hở mà một replay rơi vào giữa hai bước để lại token mới vẫn sống (kiểm chứng trong `backend/test/db/session.race.test.ts`).
- Vì vậy **phía client bắt buộc không được refresh song song** — xem mục 6.

---

## 6. Lớp Phòng Thủ Frontend & Next.js BFF (Session Cookie An Toàn)

Tokens hoàn toàn không được tiếp xúc với JavaScript của trình duyệt (XSS không đọc được token). Thay vào đó, tầng Next.js BFF (`frontend-petshop/app/api/**`) quản lý session thông qua HTTP Cookies `httpOnly` (ADR-010). Từ ADR-029, **admin cũng dùng chung phiên cookie này** (đăng nhập qua `/api/auth/login`, gọi backend qua relay `app/api/admin/[...path]/route.ts`); không còn token trong `localStorage` — `lib/adminAuth.ts` chỉ còn xoá các key cũ (`clearLegacyTokens`). Backend vẫn trả token trong body của `/auth/login`, `/auth/register`, `/auth/refresh` vì BFF cần đọc để đặt cookie.

Mã nguồn tại [`frontend-petshop/lib/bff/cookies.ts`](../../frontend-petshop/lib/bff/cookies.ts) (rút gọn):

```typescript
export const ACCESS_MAX_AGE = 14 * 60;              // 14 phút (ngắn hơn 15m của JWT)
export const REFRESH_MAX_AGE = 7 * 24 * 60 * 60;     // 7 ngày

export function cookieNames(production = isProduction()): { access: string; refresh: string } {
  // Tiền tố __Host- bảo vệ tuyệt đối ở môi trường Production
  const prefix = production ? '__Host-' : '';
  return { access: `${prefix}sc_at`, refresh: `${prefix}sc_rt` };
}

export function cookieOptions(production: boolean, maxAge: number): CookieOptions {
  return { 
    httpOnly: true,        // Chặn hoàn toàn document.cookie (chống XSS)
    secure: production,    // Chỉ truyền qua HTTPS
    sameSite: 'lax',       // Chống tấn công giả mạo yêu cầu (chống CSRF)
    path: '/',             // Giới hạn phạm vi
    maxAge 
  };
}

// Bật Secure trên mọi địa chỉ HTTPS (kể cả Vercel preview dùng tên không tiền tố), dựa vào X-Forwarded-Proto
export function securedCookieOptions(options: CookieOptions, proto: string | null): CookieOptions { ... }
```

`isProduction()` đọc `process.env.APP_ENV === 'production'`. Cookie được xoá bằng cách ghi đè `maxAge: 0` với cùng thuộc tính (`expire()` trong `session.ts`), vì `cookies().delete()` của Next bỏ `Secure` và trình duyệt từ chối với cookie `__Host-`.

### Các ưu điểm vượt trội:
1. **Tiền tố `__Host-` Cookie:**  
   Ở chế độ Production, cookie được đặt tên là `__Host-sc_at` và `__Host-sc_rt`. Theo tiêu chuẩn RFC 6265bis, trình duyệt sẽ từ chối nếu cookie này bị set từ subdomain (ngăn chặn tấn công Subdomain Cookie Tossing / Poisoning).
2. **Khử trùng lặp đa tab (Multi-Tab Deduplication):**  
   Tại [`frontend-petshop/lib/bff/session.ts`](../../frontend-petshop/lib/bff/session.ts) (hàm `refresh`, nơi **duy nhất** xoay refresh token, chỉ gọi qua `POST /api/auth/refresh`):
   ```typescript
   export async function refresh(jar: CookieJar, ctx: RequestContext): Promise<BffResult> {
     const names = cookieNames();
     // Nếu cookie access vẫn còn hạn (do tab bên cạnh vừa refresh xong), không refresh lại!
     if (jar.get(names.access)) return ok({ refreshed: false });
     ...
   ```
   Nếu người dùng mở cùng lúc 5 tab, tab đầu tiên gọi refresh sẽ nhận cặp token mới và lưu vào cookie chung. 4 tab còn lại khi chạy tới hàm này thấy cookie access đã có sẵn thì **lập tức dừng lại**, không gọi backend nữa. Điều này ngăn chặn việc các tab tự "giẫm chân lên nhau" vô tình kích hoạt Reuse Detection.

   Phía trình duyệt, [`frontend-petshop/lib/bffClient.ts`](../../frontend-petshop/lib/bffClient.ts) còn gom các lần refresh: trong một tab bằng một promise dùng chung (`sharedRefresh()`), giữa các tab bằng `navigator.locks.request('bff-refresh', ...)`. `bffFetch` gặp `401 ACCESS_EXPIRED` thì refresh rồi thử lại đúng một lần. Admin (`authFetch` trong `lib/adminAuth.ts`) dùng chung hàng đợi `sharedRefresh()` này.
3. **Các route khác không bao giờ tự refresh:**  
   `proxy()` trong `session.ts` chỉ gắn access token từ cookie; nếu chỉ còn refresh cookie thì trả `401 ACCESS_EXPIRED` để client tự gọi `/api/auth/refresh`. Server Component cũng không refresh (không ghi được cookie).
4. **Chống CSRF lớp thứ hai:**  
   Mọi route ghi (POST/PATCH/PUT/DELETE) gọi `rejectCrossOrigin()` ([`frontend-petshop/lib/server/bff.ts`](../../frontend-petshop/lib/server/bff.ts)): header `Origin` phải trùng `NEXT_PUBLIC_SITE_URL`, sai thì `403 CROSS_ORIGIN`.
5. **Chặn trang riêng tư trước khi render:**  
   [`frontend-petshop/proxy.ts`](../../frontend-petshop/proxy.ts) (Next 16 dùng `proxy.ts` thay `middleware.ts`) chuyển khách chưa có cookie phiên từ `/tai-khoan/*`, `/dat-hang` về `/dang-nhap`, và `/admin/*` (trừ `/admin/login`) về `/admin/login`. Chỉ kiểm tra có cookie hay không; quyền thật vẫn do backend quyết định (`AdminShell` hỏi `/auth/me` và chỉ render khi `role === 'admin'`).
6. **BFF gửi kèm `X-Internal-Secret` + `X-Client-IP`:**  
   Backend chỉ tin `X-Client-IP` khi secret đúng, nên rate limit đăng nhập tính theo IP thật của khách (ADR-006, ADR-010).

---

## 7. Minh Chứng Thực Nghiệm Từ Bộ Kiểm Thử Vitest (`auth.test.ts`)

Mọi cơ chế trên được chứng minh thông qua bộ kiểm thử tự động tại [`backend/test/db/auth.test.ts`](../../backend/test/db/auth.test.ts) (khối `refresh token rotation`), cùng [`backend/test/db/session.race.test.ts`](../../backend/test/db/session.race.test.ts) (replay rơi đúng lúc token mới đang được ghi) và [`frontend-petshop/test/bff.test.ts`](../../frontend-petshop/test/bff.test.ts) (BFF):

### 1. Test Xoay vòng & Phát hiện Tái sử dụng (Dòng 124 - 136):
```typescript
it('L0 exchanges a refresh token for a new pair and the old one stops working', async () => {
  const { refreshToken } = await session();
  const first = await refresh(refreshToken);
  expect(first.status).toBe(200);
  expect(first.body.data.refreshToken).not.toBe(refreshToken);

  // Gửi lại token CŨ (giả lập kẻ trộm gửi token đã dùng)
  const replay = await refresh(refreshToken);
  expect(replay.status).toBe(401);

  // Kiểm tra Kill-switch: Toàn bộ họ token bị khai tử, token mới cấp cũng bị hủy!
  const afterTheft = await refresh(first.body.data.refreshToken);
  expect(afterTheft.status).toBe(401);
});
```

### 2. Test Đua xe 10 request refresh đồng thời (Dòng 152 - 168):
```typescript
it(`L6 the same refresh token used 10 times at once yields exactly ONE new session — ${ITER}x`, async () => {
  const failures: unknown[] = [];
  for (let i = 0; i < ITER; i += 1) {
    const { user, refreshToken } = await session();
    
    // Bắn 10 request refresh cùng một microsecond
    const responses = await Promise.all(Array.from({ length: 10 }, () => refresh(refreshToken)));
    
    const hist = statusHistogram(responses);
    const live = await countRows('RefreshToken', `"userId" = $1 AND "revokedAt" IS NULL`, [user.id]);
    
    // Bất biến: đúng 1 request được 200, và không bao giờ có hơn 1 token live trong DB
    // (thực tế là 0: 9 request thua cuộc bị coi là replay nên thu hồi luôn token vừa cấp)
    if (hist[200] !== 1 || live > 1) failures.push({ iteration: i, hist, liveTokens: live });
  }
  expect(failures, 'one refresh token was turned into several live sessions').toEqual([]);
});
```

---

## 8. Bảng Tra Cứu Mã Nguồn Thành Phần Xác Thực

| Thành phần | Đường dẫn file | Nhiệm vụ kỹ thuật chính |
|:---|:---|:---|
| **JWT Service** | [`backend/services/jwt.service.ts`](../../backend/services/jwt.service.ts) | Ký và xác thực Access Token 15 phút mang `{ sub, role }`. |
| **Token Service** | [`backend/services/token.service.ts`](../../backend/services/token.service.ts) | Sinh Opaque Token 40 bytes, băm SHA-256, Rotation và Reuse Detection, `lockUser`. |
| **Auth Middleware** | [`backend/middlewares/authenticate.ts`](../../backend/middlewares/authenticate.ts) | Xác thực Bearer access token, gán `req.user = { id, role }`. |
| **Auth Routes** | [`backend/routes/auth.route.ts`](../../backend/routes/auth.route.ts) | Validate input, rate limit theo IP (`authLimiter`) và theo email (ADR-034). |
| **Dọn Refresh Token** | [`backend/workers/pruneRefreshTokens.ts`](../../backend/workers/pruneRefreshTokens.ts) | Mỗi 24 giờ xoá token đã hết hạn quá 30 ngày. |
| **Auth Controller** | [`backend/controllers/auth.controller.ts`](../../backend/controllers/auth.controller.ts) | Xử lý logic đăng ký, đăng nhập, refresh, me, reset mật khẩu, logout. |
| **BFF Session Client** | [`frontend-petshop/lib/bff/session.ts`](../../frontend-petshop/lib/bff/session.ts) | Quản lý Cookie jar, khử trùng lặp refresh đa tab, gọi proxy backend. |
| **BFF Cookie Config** | [`frontend-petshop/lib/bff/cookies.ts`](../../frontend-petshop/lib/bff/cookies.ts) | Cấu hình cờ `httpOnly`, `SameSite=Lax`, `secure`, tiền tố `__Host-`. |
| **BFF Glue (server)** | [`frontend-petshop/lib/server/bff.ts`](../../frontend-petshop/lib/server/bff.ts) | `sessionJar()` (cookie của Next), `rejectCrossOrigin()` (CSRF), `toResponse()` (`Cache-Control: no-store`). |
| **BFF Client (trình duyệt)** | [`frontend-petshop/lib/bffClient.ts`](../../frontend-petshop/lib/bffClient.ts) | `bffFetch`, `sharedRefresh()` gom refresh trong tab và giữa các tab (`navigator.locks`). |
| **Admin Auth (trình duyệt)** | [`frontend-petshop/lib/adminAuth.ts`](../../frontend-petshop/lib/adminAuth.ts) | `authFetch` qua relay `/api/admin/*`, dùng chung phiên BFF (ADR-029). |
| **Route Guard** | [`frontend-petshop/proxy.ts`](../../frontend-petshop/proxy.ts) | Chuyển khách chưa đăng nhập khỏi trang riêng tư / admin. |
| **Database Schema** | [`backend/prisma/schema.prisma`](../../backend/prisma/schema.prisma) | Định nghĩa bảng `RefreshToken` (`tokenHash`, `revokedAt`, `expiresAt`). |
| **Test Suite Tự Động** | [`backend/test/db/auth.test.ts`](../../backend/test/db/auth.test.ts) | Kiểm thử toàn diện rotation, reuse detection, race condition. |

---

## 9. Các Lớp Bảo Vệ Bổ Sung (Mật khẩu, Đặt lại mật khẩu, Rate Limit, Dọn token)

### Mật khẩu (`bcryptjs`)
- Băm bằng thư viện **`bcryptjs`** (bản JavaScript thuần, không phải `bcrypt` native), cost `BCRYPT_COST = 10` trong [`auth.controller.ts`](../../backend/controllers/auth.controller.ts).
- Đăng nhập với email không tồn tại vẫn so sánh với một hash giả (`NO_USER_HASH`) cùng cost, nên thời gian trả lời không lộ email nào có tài khoản; sai email hay sai mật khẩu đều trả `401 INVALID_CREDENTIALS`.
- Validator mật khẩu mới: 8–128 ký tự, có chữ hoa, chữ thường, chữ số, ký tự đặc biệt (`newPasswordRule` trong [`auth.route.ts`](../../backend/routes/auth.route.ts)).

### Đặt lại mật khẩu qua email (ADR-020, ADR-030)
1. `POST /api/v1/auth/request-password-reset`: luôn trả cùng một câu trả lời cho email có hay không có tài khoản. Nếu có: trong transaction có `lockUser`, xoá token reset cũ, tạo token mới (32 bytes ngẫu nhiên, lưu **SHA-256** trong `PasswordResetToken`, hạn 1 giờ). Link `${siteUrl}/dat-lai-mat-khau?token=...&email=...` gửi qua SMTP (`sendPasswordReset` trong [`backend/services/email.service.ts`](../../backend/services/email.service.ts)) **không chờ**, lỗi gửi chỉ ghi tên lỗi (link không bao giờ vào log).
2. `POST /api/v1/auth/reset-password`: email lạ hoặc token sai đều trả `400 INVALID_TOKEN`; token hết hạn trả `400 EXPIRED_TOKEN`. Trong một transaction có `lockUser`: xoá token có điều kiện (`count === 1`, dùng đúng một lần), đổi `passwordHash`, **thu hồi mọi refresh token** của tài khoản.
3. Frontend: trang `/quen-mat-khau`, `/dat-lai-mat-khau` gọi qua BFF `app/api/auth/forgot-password` và `app/api/auth/reset-password`.

### Rate limit cho auth (ADR-006, ADR-010, ADR-019, ADR-034)
| Giới hạn | Áp dụng cho | Khoá đếm |
|:---|:---|:---|
| 10 lần / 15 phút (`authLimiter`) | `/auth/register`, `/auth/login`, `/auth/request-password-reset`, `/auth/reset-password` | IP thật của khách (`ipBucket`, kể cả khi qua BFF) |
| 50 lần đăng nhập **sai** / 15 phút (`loginEmailLimiter`) | `/auth/login` | email đã chuẩn hoá |
| 5 lần / 1 giờ (`resetEmailLimiter`) | `/auth/request-password-reset` | email đã chuẩn hoá |
| 100 / 15 phút (admin hợp lệ: 1 000) — limiter chung | mọi `/api/`, gồm `/auth/refresh` | `user:<sub>` khi token hợp lệ, ngược lại IP (hằng số trong [`backend/constants/rateLimit.ts`](../../backend/constants/rateLimit.ts)) |

Vượt giới hạn trả `429` theo envelope chung: mã `RATE_LIMITED` cho các limiter của auth, `RATE_LIMIT_EXCEEDED` cho limiter chung. Request render trang của Next (có `X-Internal-Secret`, không kèm `X-Client-IP`) được bỏ qua limiter chung. Bộ đếm nằm trong RAM của từng instance (mất khi khởi động lại).

### Dọn refresh token cũ (ADR-033)
Worker [`backend/workers/pruneRefreshTokens.ts`](../../backend/workers/pruneRefreshTokens.ts) (khởi động trong `bin/www.ts` bằng `startRefreshTokenPruning()`) chạy mỗi 24 giờ, xoá các dòng `RefreshToken` đã hết hạn **quá 30 ngày**. Giữ thêm 30 ngày vì một token đã tiêu mà xuất hiện lại vẫn là dấu hiệu bị đánh cắp cần kích hoạt Reuse Detection. `RefreshToken.userId` có khoá ngoại `onDelete: Cascade`, `tokenHash` là `@unique`.
