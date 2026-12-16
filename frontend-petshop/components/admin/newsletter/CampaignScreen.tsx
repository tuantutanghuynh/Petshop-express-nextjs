'use client';

// [Giai đoạn 12D — Frontend Admin: Bài viết, Gallery, Bản tin & Cấu hình Shop | Bước 3/4] Xem: docs/REBUILD_INDEX.md
// Màn hình điều phối trang tạo mới (/admin/ban-tin/moi) và chi tiết chiến dịch (/admin/ban-tin/[id]).

import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../../lib/adminAuth';
import { isEditable } from '../../../lib/adminNewsletter';
import type { Campaign, NewsletterSubscriber, PageMeta } from '../../../lib/types';
import { FormAlert } from '../../ui/FormAlert';
import { CampaignForm } from './CampaignForm';
import { CampaignReport } from './CampaignReport';

type Load =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; campaign: Campaign | null; recipients: number | null };

// Lấy số người đã xác nhận đăng ký hiện tại; trả về null nếu không đọc được
// (biểu mẫu vẫn hoạt động bình thường, chỉ hiển thị chữ "tất cả").
async function confirmedCount(): Promise<number | null> {
  try {
    const res = await authFetch<NewsletterSubscriber[]>(
      '/newsletter/subscribers?status=CONFIRMED&pageSize=1',
    );
    return res.error ? null : ((res.meta as PageMeta | null)?.total ?? null);
  } catch {
    return null;
  }
}

// Tải song song thông tin chiến dịch (nếu có id) và tổng số người nhận đã xác nhận
async function load(id?: string): Promise<Load> {
  try {
    const [res, recipients] = await Promise.all([
      id ? authFetch<Campaign>(`/newsletter/campaigns/${id}`) : Promise.resolve(null),
      confirmedCount(),
    ]);
    if (res && (res.error || !res.data)) {
      return { state: 'error' };
    }
    return { state: 'ready', campaign: res?.data ?? null, recipients };
  } catch {
    return { state: 'error' };
  }
}

// Trang /admin/ban-tin/moi và /admin/ban-tin/[id]: hiển thị trình soạn thảo khi chiến dịch là nháp
// hoặc đã hẹn giờ, và chuyển sang màn hình báo cáo khi chiến dịch đã bắt đầu gửi.
export function CampaignScreen({ id }: { id?: string }) {
  const [state, setState] = useState<Load>({ state: 'loading' });

  const refresh = useCallback(() => {
    load(id).then(setState);
  }, [id]);

  // Tải dữ liệu khi vào trang hoặc đổi id; cờ active tránh cập nhật state sau khi unmount
  useEffect(() => {
    let active = true;
    load(id).then((next) => active && setState(next));
    return () => {
      active = false;
    };
  }, [id]);

  if (state.state === 'loading') {
    return (
      <div
        aria-busy="true"
        aria-label="Đang tải bản tin"
        className="h-96 max-w-3xl animate-pulse rounded-card bg-line"
      />
    );
  }
  if (state.state === 'error') {
    return (
      <FormAlert message="Không tìm thấy bản tin này, hoặc chưa tải được. Tải lại trang để thử lại." />
    );
  }

  const { campaign, recipients } = state;
  const changed = (c: Campaign) => setState({ state: 'ready', campaign: c, recipients });

  if (campaign && !isEditable(campaign.status)) {
    return (
      <CampaignReport campaign={campaign} onChanged={changed} onRefresh={refresh} />
    );
  }

  // Không truyền `key`: form tự giữ bản sao state nên lần lưu đầu tiên (khi chiến dịch mới có id)
  // sẽ không remount form và không làm mất thông báo vừa hiển thị.
  return <CampaignForm initial={campaign} recipients={recipients} onChanged={changed} />;
}
