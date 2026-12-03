const { marked } = require('marked');
const { sanitizeArticleHtml } = require('../middleware/security');
const { extractDriveInfo } = require('./googleDrive');

/**
 * Replace [gdrive:ID] shortcodes and <a href="...drive...">gdrive</a> links
 * with responsive Google Drive preview iframes.
 */
function injectDriveEmbeds(html) {
  let out = html.replace(/<p>\s*\[gdrive:([a-zA-Z0-9_-]{10,80})\]\s*<\/p>|\[gdrive:([a-zA-Z0-9_-]{10,80})\]/gi, (m, id1, id2) => {
    const id = id1 || id2;
    return `<div class="gdrive-embed"><iframe src="https://drive.google.com/file/d/${id}/preview" loading="lazy" allow="autoplay" allowfullscreen title="Tài liệu Google Drive"></iframe></div>`;
  });

  out = out.replace(/<p>\s*<a[^>]*href="([^"]+)"[^>]*>\s*gdrive\s*<\/a>\s*<\/p>/gi, (m, href) => {
    const info = extractDriveInfo(href);
    if (!info.isDrive) return m;
    return `<div class="gdrive-embed"><iframe src="${info.previewUrl}" loading="lazy" allow="autoplay" allowfullscreen title="Tài liệu Google Drive"></iframe></div>`;
  });

  return out;
}

/**
 * Replace [app:id] shortcodes with responsive same-origin interactive app iframes.
 */
function injectAppEmbeds(html) {
  return html.replace(/<p>\s*\[app:([a-z0-9-]{2,60})\]\s*<\/p>|\[app:([a-z0-9-]{2,60})\]/gi, (m, id1, id2) => {
    const id = (id1 || id2).toLowerCase();
    return `<div class="app-embed-wrapper"><div class="app-embed-bar"><span>Ứng dụng học tập tương tác</span><a href="/apps/${id}.html" target="_blank" rel="noopener">Mở toàn màn hình ↗</a></div><div class="app-embed"><iframe src="/apps/${id}.html" loading="lazy" allowfullscreen title="Ứng dụng học tập tương tác"></iframe></div></div>`;
  });
}

/**
 * Shared article Markdown renderer used by both public post pages and admin live preview.
 * Applies XSS sanitization, optional TOC extraction, clinical care-card styling, and Google Drive embeds.
 */
function renderArticleMarkdown(markdownText, { withToc = false } = {}) {
  let rawHtml = sanitizeArticleHtml(marked(String(markdownText || ''), { breaks: true }));
  const toc = [];

  if (withToc) {
    let headingIdx = 0;
    rawHtml = rawHtml.replace(/<(h[23])>([\s\S]*?)<\/\1>/gi, (match, tag, inner) => {
      headingIdx += 1;
      const id = `sec-${headingIdx}`;
      const cleanText = inner.replace(/<[^>]+>/g, '').trim();
      if (cleanText) {
        toc.push({ id, text: cleanText, level: tag.toLowerCase() === 'h3' ? 3 : 2 });
      }
      return `<${tag} id="${id}">${inner}</${tag}>`;
    });
  }

  rawHtml = rawHtml.replace(/<blockquote>([\s\S]*?)<\/blockquote>/gi, (match, inner) => {
    if (/cảnh báo|cấp cứu|đi khám ngay|nguy hiểm|red flag/i.test(inner)) {
      return `<div class="care-card care-card-urgent">${inner}</div>`;
    }
    if (/lưu ý|khuyến cáo|lời khuyên|ghi nhớ/i.test(inner)) {
      return `<div class="care-card care-card-advice">${inner}</div>`;
    }
    return match;
  });

  rawHtml = injectDriveEmbeds(rawHtml);
  rawHtml = injectAppEmbeds(rawHtml);

  return { html: rawHtml, toc };
}

module.exports = { renderArticleMarkdown, injectDriveEmbeds, injectAppEmbeds };
