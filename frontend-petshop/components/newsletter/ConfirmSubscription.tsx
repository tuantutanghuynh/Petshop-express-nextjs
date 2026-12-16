'use client';

// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Component xác nhận đăng ký nhận bản tin khi người dùng mở liên kết xác thực gửi qua email.
// Gửi token xác nhận ngay khi vào trang và hiển thị kết quả tương ứng (đang xử lý, thành công, hết hạn hoặc lỗi).

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { bffFetch } from '../../lib/bffClient';

type State = 'working' | 'done' | 'invalid' | 'error';

// Kiểm tra mã lỗi trả về có phải do token/liên kết không hợp lệ hay không.
const isBadLink = (code: string) => code === 'INVALID_TOKEN' || code === 'VALIDATION_ERROR';

// Tự động xác nhận đăng ký ngay khi mở trang từ email.
// Biến ref giúp ngăn việc chạy effect 2 lần ở chế độ dev của React làm tiêu thụ token dùng một lần hai lượt.
export function ConfirmSubscription({ token }: { token: string }) {
  const [state, setState] = useState<State>(token ? 'working' : 'invalid');
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) {
      return;
    }
    sent.current = true;
    bffFetch('/api/newsletter/confirm', {
      method: 'POST',
      body: { token },
    }).then((res) => {
      setState(res.ok ? 'done' : isBadLink(res.error.code) ? 'invalid' : 'error');
    });
  }, [token]);

  if (state === 'working') {
    return (
      <p aria-busy="true" className="text-muted">
        Đang xác nhận…
      </p>
    );
  }

  if (state === 'done') {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-panel bg-mint p-5 text-brand-deep">
        <p className="font-bold">
          Đăng ký thành công! Bạn sẽ nhận mẹo chăm sóc và ưu đãi qua email.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center self-start font-bold text-brand-ink underline"
        >
          Về trang chủ
        </Link>
      </div>
    );
  }

  return (
    <div role="alert" className="flex flex-col gap-3 rounded-panel bg-pink-bg p-5 text-pink-ink">
      <p className="font-bold">
        {state === 'invalid'
          ? 'Link không hợp lệ hoặc đã hết hạn (48 giờ).'
          : 'Chưa xác nhận được, vui lòng tải lại trang.'}
      </p>
      {state === 'invalid' && (
        <p className="text-sm">Bạn có thể đăng ký lại bằng ô email ở cuối trang.</p>
      )}
    </div>
  );
}
