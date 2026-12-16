// [Giai đoạn 6D — Backend: Bản tin Email (Double Opt-in & Chiến dịch) | Bước 3/7] Xem: docs/REBUILD_INDEX.md
// Dựng nội dung HTML và plain-text cho một email chiến dịch bản tin (spec 2026-11-10, ADR-025).
// Toàn bộ là hàm thuần túy: dữ liệu do service gửi thu thập sẵn, file này chỉ kết xuất email.
//
// Do ứng dụng email hạn chế hơn trình duyệt (Gmail bỏ thẻ <style>, không tự hiểu URL tương đối và
// không hiển thị SVG), mọi thẻ đều gắn inline style, mọi đường dẫn đều đổi thành tuyệt đối,
// bố cục dùng bảng rộng tối đa 600px và logo dùng ảnh PNG. Nội dung markdown đi qua cùng allow-list
// với storefront (frontend-petshop/lib/sanitize.ts) để loại bỏ HTML/inline style thô do admin nhập tay.

import { marked } from 'marked';
import sanitize from 'sanitize-html';
import { ADVERTISING_PREFIX, TEST_SEND_PREFIX } from '../constants/newsletter';
import { SHOP_NAME, escapeHtml } from './email.service';

export type CampaignCard = {
  kind: 'post' | 'product';
  title: string;
  url: string;
  imageUrl: string | null;
  summary?: string | null;
  price?: number | null;
};

export type ShopContact = {
  address?: string;
  phone?: string;
  email?: string;
};

export type CampaignEmailInput = {
  subject: string;
  preheader?: string | null;
  content: string;
  isAdvertising: boolean;
  cards: CampaignCard[];
  shop: ShopContact;
  siteUrl: string;
  unsubscribeUrl: string;
  isTest?: boolean;
};

const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = '#0B1B2B';
const MUTED = '#4A5563';
const LINK = '#087878'; // màu xanh thương hiệu, độ tương phản 5.29:1 trên nền trắng
const LINE = '#D8EBEB';
const BACKGROUND = '#F6F6F6';

const STYLES: Record<string, string> = {
  p: `margin:0 0 16px;font-size:16px;line-height:1.6;color:${INK}`,
  h2: `margin:24px 0 8px;font-size:22px;line-height:1.3;font-weight:800;color:${INK}`,
  h3: `margin:20px 0 8px;font-size:18px;line-height:1.3;font-weight:700;color:${INK}`,
  h4: `margin:16px 0 8px;font-size:16px;line-height:1.3;font-weight:700;color:${INK}`,
  ul: `margin:0 0 16px;padding-left:24px;font-size:16px;line-height:1.6;color:${INK}`,
  ol: `margin:0 0 16px;padding-left:24px;font-size:16px;line-height:1.6;color:${INK}`,
  li: 'margin:0 0 4px',
  blockquote: `margin:0 0 16px;padding:4px 0 4px 12px;border-left:4px solid ${LINE};color:${MUTED}`,
  a: `color:${LINK};text-decoration:underline`,
  img: 'display:block;max-width:100%;height:auto;border:0;border-radius:12px;margin:0 0 16px',
  hr: `border:0;border-top:1px solid ${LINE};margin:24px 0`,
  table: `border-collapse:collapse;width:100%;margin:0 0 16px;font-size:15px;color:${INK}`,
  th: `border:1px solid ${LINE};padding:6px 8px;text-align:left;background:${BACKGROUND}`,
  td: `border:1px solid ${LINE};padding:6px 8px`,
  code: `font-family:Menlo,Consolas,monospace;font-size:14px;background:${BACKGROUND};padding:1px 4px;border-radius:4px`,
  pre: `font-family:Menlo,Consolas,monospace;font-size:14px;background:${BACKGROUND};padding:12px;border-radius:8px;white-space:pre-wrap;margin:0 0 16px`,
};

// Chuyển đường dẫn nội bộ (bắt đầu bằng '/' nhưng không phải '//') thành URL tuyệt đối
const absolute = (url: string, siteUrl: string) =>
  (url.startsWith('/') && !url.startsWith('//') ? `${siteUrl}${url}` : url);

// Cấu hình sanitize-html riêng cho email: làm sạch HTML và gắn lại inline style chuẩn cho từng thẻ.
function emailSanitizeOptions(siteUrl: string): sanitize.IOptions {
  // Mỗi transformer ghi đè toàn bộ thuộc tính bằng tập được phép, nên inline style hay event handler
  // nhập tay sẽ không thể lọt qua; sau đó allow-list bên dưới tiếp tục kiểm tra phần còn lại.
  const styled = (tag: string): sanitize.Transformer => (_name, attribs) => {
    const out: sanitize.Attributes = {};

    if (tag === 'a' && attribs.href) {
      out.href = absolute(attribs.href, siteUrl);
    }
    if (tag === 'a' && attribs.title) {
      out.title = attribs.title;
    }
    if (tag === 'ol' && attribs.start) {
      out.start = attribs.start;
    }
    if ((tag === 'th' || tag === 'td') && attribs.align) {
      out.align = attribs.align;
    }

    return { tagName: tag, attribs: { ...out, style: STYLES[tag] } };
  };

  const image: sanitize.Transformer = (_name, attribs) => {
    const src = absolute(attribs.src ?? '', siteUrl);
    // Ảnh không phải https sẽ đổi thành thẻ <span> (không nằm trong allow-list) để bị loại bỏ hoàn toàn
    const none: sanitize.Attributes = {};
    if (!src.startsWith('https://')) {
      return { tagName: 'span', attribs: none };
    }
    return { tagName: 'img', attribs: { src, alt: attribs.alt ?? '', style: STYLES.img } };
  };

  const transformTags: Record<string, sanitize.Transformer> = { img: image, h1: styled('h2') };
  for (const tag of Object.keys(STYLES))
    if (tag !== 'img') {
      transformTags[tag] = styled(tag);
    }

  return {
    allowedTags: [
      'p',
      'br',
      'hr',
      'h2',
      'h3',
      'h4',
      'strong',
      'b',
      'em',
      'i',
      'del',
      's',
      'code',
      'pre',
      'blockquote',
      'ul',
      'ol',
      'li',
      'a',
      'img',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
    ],
    // Chỉ cho phép thuộc tính `style` trên các thẻ có transformer ghi đè ở trên.
    // Nếu mở cho các thẻ khác (strong, em, tr...) thì style nhập tay dạng HTML thô sẽ lọt qua.
    allowedAttributes: {
      ...Object.fromEntries(Object.keys(STYLES).map((tag) => [tag, ['style']])),
      a: ['href', 'title', 'style'],
      img: ['src', 'alt', 'style'],
      ol: ['start', 'style'],
      th: ['align', 'style'],
      td: ['align', 'style'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['https'] },
    allowProtocolRelative: false,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe'],
    transformTags,
  };
}

// Chuyển nội dung Markdown sang HTML an toàn, đã gắn sẵn inline style cho email.
export function markdownToEmailHtml(markdown: string, siteUrl: string): string {
  const html = marked.parse(markdown, { async: false });
  return sanitize(html, emailSanitizeOptions(siteUrl));
}

// Rút gọn Markdown thành văn bản thuần (plain-text): giữ nguyên cấu trúc dễ đọc,
// chỉ đổi cú pháp ảnh/liên kết thành dạng chữ kèm URL tuyệt đối và bỏ ký hiệu định dạng/thẻ HTML.
function markdownToText(markdown: string, siteUrl: string): string {
  return markdown
    .replace(
      /!\[([^\]]*)\]\(\s*([^)\s]+)[^)]*\)/g,
      (_m, alt: string, url: string) => `${alt} (${absolute(url, siteUrl)})`,
    )
    .replace(
      /\[([^\]]+)\]\(\s*([^)\s]+)[^)]*\)/g,
      (_m, label: string, url: string) => `${label} (${absolute(url, siteUrl)})`,
    )
    .replace(/<[^>]+>/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|~~)/g, '')
    .trim();
}

const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

// Dựng HTML cho một thẻ bài viết hoặc sản phẩm nổi bật bên trong email.
function cardHtml(card: CampaignCard): string {
  const href = escapeHtml(card.url);
  const image = card.imageUrl?.startsWith('https://')
    ? `<a href="${href}"><img src="${escapeHtml(card.imageUrl)}" alt="${escapeHtml(card.title)}" width="552" style="display:block;width:100%;max-width:552px;height:auto;border:0;border-radius:12px 12px 0 0"></a>`
    : '';
  const summary = card.summary
    ? `<p style="margin:4px 0 0;font-size:15px;line-height:1.5;color:${MUTED}">${escapeHtml(card.summary)}</p>`
    : '';
  const price =
    typeof card.price === 'number'
      ? `<p style="margin:6px 0 0;font-size:16px;font-weight:700;color:${INK}">${escapeHtml(vnd.format(card.price))}</p>`
      : '';
  const cta = card.kind === 'post' ? 'Đọc bài' : 'Xem sản phẩm';

  return `<tr><td style="padding:0 24px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:12px">
<tr><td>${image}</td></tr>
<tr><td style="padding:12px 16px 16px;${FONT}"><a href="${href}" style="font-size:17px;line-height:1.35;font-weight:700;color:${INK};text-decoration:none">${escapeHtml(card.title)}</a>${summary}${price}
<p style="margin:10px 0 0"><a href="${href}" style="display:inline-block;padding:10px 18px;border-radius:999px;background:${LINK};color:#ffffff;font-size:15px;font-weight:700;text-decoration:none">${cta}</a></p></td></tr>
</table></td></tr>`;
}

const contactLines = (shop: ShopContact) =>
  [shop.address, shop.phone, shop.email].filter((v): v is string => Boolean(v?.trim()));

// Kết xuất trọn bộ tiêu đề, HTML và plain-text cho một email chiến dịch bản tin.
export function renderCampaignEmail(
  input: CampaignEmailInput,
): { subject: string; html: string; text: string } {
  const subject = `${input.isTest ? TEST_SEND_PREFIX : ''}${input.isAdvertising ? ADVERTISING_PREFIX : ''}${input.subject}`;
  const site = escapeHtml(input.siteUrl);
  const unsubscribe = escapeHtml(input.unsubscribeUrl);
  const contacts = contactLines(input.shop);
  const shopName = escapeHtml(SHOP_NAME);
  const preheader = input.preheader?.trim()
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(input.preheader.trim())}</div>`
    : '';

  const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${BACKGROUND}">
${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BACKGROUND}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px">
<tr><td style="padding:24px 24px 8px;${FONT}"><a href="${site}" style="text-decoration:none;color:${INK}"><img src="${site}/brand/logo-icon-512.png" width="48" height="48" alt="${shopName}" style="display:inline-block;vertical-align:middle;border:0;border-radius:12px"> <span style="vertical-align:middle;font-size:18px;font-weight:800;color:${INK}">${shopName}</span></a></td></tr>
<tr><td style="padding:8px 24px 8px;${FONT}">${markdownToEmailHtml(input.content, input.siteUrl)}</td></tr>
${input.cards.map(cardHtml).join('\n')}
<tr><td style="padding:16px 24px 24px;border-top:1px solid ${LINE};${FONT};font-size:13px;line-height:1.6;color:${MUTED}">
<p style="margin:0 0 8px">Bạn nhận email này vì đã đăng ký nhận tin tại ${shopName}.</p>
${contacts.length ? `<p style="margin:0 0 8px">${contacts.map(escapeHtml).join(' · ')}</p>` : ''}
<p style="margin:0"><a href="${unsubscribe}" style="color:${LINK};text-decoration:underline">Huỷ nhận tin</a></p>
</td></tr>
</table></td></tr></table>
</body></html>`;

  const text = [
    input.preheader?.trim(),
    markdownToText(input.content, input.siteUrl),
    ...input.cards.map(
      (c) =>
        `- ${c.title}${typeof c.price === 'number' ? ` — ${vnd.format(c.price)}` : ''}: ${c.url}`,
    ),
    '',
    '—',
    `Bạn nhận email này vì đã đăng ký nhận tin tại ${SHOP_NAME}.`,
    ...contacts,
    `Huỷ nhận tin: ${input.unsubscribeUrl}`,
  ]
    .filter((line) => line !== undefined)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n');

  return { subject, html, text };
}
