// [Giai đoạn 6 — Backend Test: CMS, Leads, Đánh giá & Bản tin Email] Xem: docs/REBUILD_INDEX.md
/**
 * Kiểm thử dịch vụ kết xuất nội dung email chiến dịch bản tin (newsletterEmail.service).
 * Đảm bảo nội dung Markdown được chuyển sang HTML an toàn (chống XSS), gắn inline style tương thích
 * Gmail, chuẩn hóa URL tương đối, gắn nhãn tiêu đề [QC]/[Thử], nhúng preheader, link hủy đăng ký,
 * thông tin cửa hàng, thẻ bài viết/sản phẩm và sinh bản plain text dễ đọc.
 */
import { describe, expect, it } from 'vitest';
import {
  markdownToEmailHtml,
  renderCampaignEmail,
  type CampaignEmailInput,
} from '../services/newsletterEmail.service';

// URL gốc mẫu và dữ liệu chiến dịch cơ sở dùng chung cho các kịch bản test
const SITE = 'https://shop.example';

const base: CampaignEmailInput = {
  subject: 'Mẹo tẩy giun tháng 11',
  preheader: 'Lịch tẩy giun cho chó mèo theo tuổi',
  content: '## Lịch tẩy giun\n\nMèo con **2 tuần** một lần.',
  isAdvertising: true,
  cards: [],
  shop: {
    address: '12 Lê Lợi, Q1',
    phone: '0901 234 567',
    email: 'shop@example.com',
  },
  siteUrl: SITE,
  unsubscribeUrl: `${SITE}/huy-dang-ky?token=abc123`,
};

// Nhóm kiểm thử hàm chuyển đổi Markdown sang HTML dùng trong email
describe('markdownToEmailHtml', () => {
  // Đầu vào: chuỗi Markdown gồm tiêu đề cấp 2, đoạn chữ in đậm và đường dẫn
  // Hành động: gọi markdownToEmailHtml với siteUrl
  // Kỳ vọng: sinh thẻ HTML có thuộc tính style inline (vì Gmail loại bỏ thẻ <style>)
  it('turns Markdown into HTML with inline styles (Gmail drops <style>)', () => {
    const html = markdownToEmailHtml(
      '## Mục\n\nĐoạn **đậm** và [link](https://x.test).',
      SITE,
    );

    expect(html).toMatch(/<h2 style="[^"]+">Mục<\/h2>/);
    expect(html).toMatch(
      /<p style="[^"]+">Đoạn <strong>đậm<\/strong> và <a href="https:\/\/x.test" style="[^"]+">link<\/a>\.<\/p>/,
    );
  });

  // Đầu vào: Markdown pha lẫn thẻ nguy hiểm (<script>, onclick, javascript:, <iframe>, style viết tay)
  // Hành động: gọi markdownToEmailHtml để làm sạch và kết xuất HTML
  // Kỳ vọng: mọi mã độc và style viết tay bị gỡ bỏ, chỉ giữ lại nội dung chữ an toàn ("hi")
  it('removes scripts, event handlers, javascript: links and inline styles written by hand', () => {
    const html = markdownToEmailHtml(
      '<script>alert(1)</script>\n\n<p style="display:none" onclick="x()">hi</p>\n\n[x](javascript:alert(1))\n\n<iframe src="https://evil.test"></iframe>',
      SITE,
    );

    expect(html).not.toMatch(/script|onclick|javascript:|iframe|display:none/i);
    expect(html).toContain('hi');
  });

  // Đầu vào: đường dẫn tương đối (/danh-muc/pate) và ảnh HTTPS đầy đủ
  // Hành động: gọi markdownToEmailHtml với base URL của cửa hàng
  // Kỳ vọng: link tương đối được ghép thành URL tuyệt đối, ảnh giữ nguyên src và có max-width:100%
  it('makes site-relative links and images absolute (mail clients have no base URL)', () => {
    const html = markdownToEmailHtml(
      '[Pate](/danh-muc/pate)\n\n![Mèo](https://img.test/a.jpg)',
      SITE,
    );

    expect(html).toContain(`href="${SITE}/danh-muc/pate"`);
    expect(html).toMatch(
      /<img src="https:\/\/img.test\/a.jpg" alt="Mèo" style="[^"]*max-width:100%/,
    );
  });

  // Đầu vào: ảnh dùng giao thức không an toàn (http://) hoặc protocol-relative (//)
  // Hành động: gọi markdownToEmailHtml
  // Kỳ vọng: không kết xuất thẻ <img> nào để tránh lỗi/rủi ro tải nội dung không HTTPS
  it('refuses protocol-relative and non-https images', () => {
    const html = markdownToEmailHtml(
      '![a](http://img.test/a.jpg) ![b](//img.test/b.jpg)',
      SITE,
    );

    expect(html).not.toContain('<img');
  });
});

// Nhóm kiểm thử hàm dựng hoàn chỉnh email chiến dịch (subject, HTML và plain text)
describe('renderCampaignEmail', () => {
  // Đầu vào: dữ liệu chiến dịch với isAdvertising = true và isAdvertising = false
  // Hành động: gọi renderCampaignEmail cho từng trường hợp
  // Kỳ vọng: tự động thêm tiền tố "[QC] " khi là email quảng cáo và giữ nguyên tiêu đề khi không phải
  it('prefixes "[QC] " when the campaign is advertising, and not otherwise', () => {
    expect(renderCampaignEmail(base).subject).toBe('[QC] Mẹo tẩy giun tháng 11');
    expect(renderCampaignEmail({ ...base, isAdvertising: false }).subject).toBe(
      'Mẹo tẩy giun tháng 11',
    );
  });

  // Đầu vào: chiến dịch quảng cáo kèm cờ gửi thử isTest = true
  // Hành động: gọi renderCampaignEmail
  // Kỳ vọng: tiền tố "[Thử] " được đặt trước tiền tố "[QC] " ở tiêu đề
  it('prefixes a test send with "[Thử] " before the advertising label', () => {
    expect(renderCampaignEmail({ ...base, isTest: true }).subject).toBe(
      '[Thử] [QC] Mẹo tẩy giun tháng 11',
    );
  });

  // Đầu vào: dữ liệu chiến dịch có chuỗi preheader
  // Hành động: gọi renderCampaignEmail và kiểm tra phần HTML
  // Kỳ vọng: preheader nằm trong thẻ div ẩn (display:none) và xuất hiện trước tiêu đề nội dung <h2>
  it('puts the preheader in a hidden block at the top', () => {
    const { html } = renderCampaignEmail(base);

    expect(html).toMatch(
      /<div style="display:none[^"]*">Lịch tẩy giun cho chó mèo theo tuổi/,
    );
    expect(html.indexOf('Lịch tẩy giun cho chó mèo theo tuổi')).toBeLessThan(
      html.indexOf('<h2'),
    );
  });

  // Đầu vào: subject, preheader và địa chỉ shop chứa thẻ HTML / mã script độc hại
  // Hành động: gọi renderCampaignEmail
  // Kỳ vọng: toàn bộ ký tự HTML đặc biệt bị escape an toàn, không còn thẻ thô trong kết quả HTML
  it('escapes the subject, preheader and shop details', () => {
    const { html } = renderCampaignEmail({
      ...base,
      subject: 'Ưu đãi <b>"lớn"</b>',
      preheader: '<img src=x onerror=alert(1)>',
      shop: { address: '<script>x</script>' },
    });

    expect(html).not.toMatch(/<b>"lớn"|<img src=x|<script>x/);
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
  });

  // Đầu vào: chiến dịch cơ sở có đầy đủ link hủy đăng ký và thông tin cửa hàng
  // Hành động: gọi renderCampaignEmail để lấy cả bản HTML và plain text
  // Kỳ vọng: cả hai bản đều chứa link hủy đăng ký, địa chỉ, số điện thoại và tên thương hiệu (escape đúng ở HTML)
  it('has the unsubscribe link in the HTML and the text part, and the shop name and address', () => {
    const { html, text } = renderCampaignEmail(base);

    // Kiểm tra liên kết hủy đăng ký ở cả hai định dạng email
    expect(html).toContain('href="https://shop.example/huy-dang-ky?token=abc123"');
    expect(text).toContain('https://shop.example/huy-dang-ky?token=abc123');

    // Kiểm tra thông tin liên hệ cửa hàng có mặt ở cả bản HTML lẫn bản text
    for (const part of [html, text]) {
      expect(part).toContain('12 Lê Lợi, Q1');
      expect(part).toContain('0901 234 567');
    }

    // Kiểm tra ký tự "&" trong tên thương hiệu được escape ở HTML nhưng giữ nguyên ở plain text
    expect(html).toContain('Woofle &amp; Meowcaron');
    expect(text).toContain('Woofle & Meowcaron');
  });

  // Đầu vào: chiến dịch đính kèm 1 thẻ bài viết nổi bật và 1 thẻ sản phẩm có giá VND
  // Hành động: gọi renderCampaignEmail
  // Kỳ vọng: HTML chứa link, ảnh bài viết và giá định dạng VND (25.000 ₫); bản text vẫn giữ tên và link sản phẩm
  it('renders featured posts and products as linked cards, prices in VND', () => {
    const { html, text } = renderCampaignEmail({
      ...base,
      cards: [
        {
          kind: 'post',
          title: 'Bao lâu tẩy giun cho mèo?',
          url: `${SITE}/blog/tay-giun-meo`,
          imageUrl: 'https://img.test/p.jpg',
          summary: 'Lịch theo tuổi.',
        },
        {
          kind: 'product',
          title: 'Pate mèo 85g',
          url: `${SITE}/san-pham/pate-meo`,
          imageUrl: null,
          price: 25000,
        },
      ],
    });

    expect(html).toContain(`href="${SITE}/blog/tay-giun-meo"`);
    expect(html).toContain('src="https://img.test/p.jpg"');
    expect(html).toMatch(/25\.000\s₫/);
    expect(text).toContain(`Pate mèo 85g`);
    expect(text).toContain(`${SITE}/san-pham/pate-meo`);
  });

  // Đầu vào: nội dung Markdown chứa liên kết [text](url) và ảnh ![alt](url)
  // Hành động: gọi renderCampaignEmail và kiểm tra phần plain text
  // Kỳ vọng: cú pháp Markdown được chuyển sang dạng dễ đọc "text (url)", không còn ký tự "]("
  it('keeps the text part readable: links and images become "text (url)"', () => {
    const { text } = renderCampaignEmail({
      ...base,
      content: 'Xem [bảng giá](https://x.test/gia).\n\n![Mèo con](https://img.test/a.jpg)',
    });

    expect(text).toContain('Xem bảng giá (https://x.test/gia).');
    expect(text).toContain('Mèo con (https://img.test/a.jpg)');
    expect(text).not.toContain('](');
  });

  // Đầu vào: chiến dịch cơ sở
  // Hành động: gọi renderCampaignEmail và kiểm tra ảnh logo trong HTML
  // Kỳ vọng: dùng file logo định dạng PNG thay vì SVG (do Gmail không hiển thị ảnh SVG)
  it('uses the PNG logo (Gmail does not show SVG)', () => {
    expect(renderCampaignEmail(base).html).toContain(
      `src="${SITE}/brand/logo-icon-512.png"`,
    );
  });
});
