'use client';

// [Giai đoạn 11 — Frontend: Blog, Gallery, Báo giá, Liên hệ, Chính sách & Bản tin | Bước 5/5] Xem: docs/REBUILD_INDEX.md
// Nút xác nhận huỷ đăng ký nhận bản tin qua email dựa trên token trong liên kết.

import { useState } from 'react';
import { bffFetch } from '../../lib/bffClient';

type State = 'idle' | 'working' | 'done' | 'invalid' | 'error';

// Chỉ huỷ đăng ký khi người dùng bấm nút, không huỷ ngay lúc tải trang để tránh
// các trình quét email tự mở liên kết làm huỷ đăng ký ngoài ý muốn.
export function UnsubscribeButton({ token }: { token: string }) {
  const [state, setState] = useState<State>(token ? 'idle' : 'invalid');

  // Gửi yêu cầu huỷ đăng ký lên BFF và ánh xạ mã lỗi sang trạng thái hiển thị phù hợp.
  async function onClick() {
    setState('working');
    const res = await bffFetch('/api/newsletter/unsubscribe', {
      method: 'POST',
      body: { token },
    });
    setState(
      res.ok
        ? 'done'
        : res.error.code === 'INVALID_TOKEN' || res.error.code === 'VALIDATION_ERROR'
          ? 'invalid'
          : 'error',
    );
  }

  if (state === 'done') {
    return (
      <p role="status" className="rounded-panel bg-mint p-5 font-bold text-brand-deep">
        Bạn đã huỷ đăng ký. Chúng tôi sẽ không gửi thêm email nhận tin.
      </p>
    );
  }

  if (state === 'invalid') {
    return (
      <p role="alert" className="rounded-panel bg-pink-bg p-5 font-bold text-pink-ink">
        Link huỷ đăng ký không hợp lệ.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p>Bạn sẽ không nhận email mẹo chăm sóc và ưu đãi nữa.</p>
      {state === 'error' && (
        <p role="alert" className="text-sm font-bold text-pink-ink">
          Chưa huỷ được, vui lòng thử lại.
        </p>
      )}
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={state === 'working'}
        className="min-h-12 w-full rounded-full bg-brand-ink px-6 font-bold text-white hover:bg-brand-deep disabled:opacity-60 md:w-auto md:self-start"
      >
        {state === 'working' ? 'Đang huỷ…' : 'Huỷ đăng ký'}
      </button>
    </div>
  );
}
