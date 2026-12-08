/**
 * Server-render public VANNDIK content pages for crawlers and visitors.
 * The shared Astro shell, CMS API, analytics, ads and client-side interactions remain in place.
 */
const BASE = 'https://vanndik.pages.dev';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));

const decodeEntities = value => String(value ?? '').replace(/&(#x[\\da-f]+|#\\d+|amp|lt|gt|quot|apos|nbsp|copy|reg|trade|mdash|ndash|hellip|bull|rsquo|lsquo|rdquo|ldquo);/gi, (match, entity) => {
  const key = entity.toLowerCase();
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', mdash: '—', ndash: '–', hellip: '…', bull: '•', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
  if (Object.prototype.hasOwnProperty.call(named, key)) return named[key];
  const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
});
const escapeText = value => escapeHtml(decodeEntities(value));

const safeCanonical = (value, fallback) => {
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && url.origin === BASE &&
          !(url.pathname === '/konten/' && !url.searchParams.has('slug'))) {
        return url.href;
      }
    } catch {}
  }
  return fallback;
};

const safeUrl = (value, allowRelative = true) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, BASE);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    if (url.origin !== BASE && url.protocol !== 'https:') return '';
    if (!allowRelative && url.origin === BASE) return '';
    return url.href;
  } catch { return ''; }
};

const inlineMarkdown = value => escapeText(value)
  .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g, (_, label, href) =>
    '<a href="' + escapeHtml(href) + '" rel="noopener noreferrer">' + label + '</a>')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/\*(.+?)\*/g, '<em>$1</em>');

const renderMarkdown = raw => {
  const lines = String(raw || '').replace(/\r/g, '').trim().split('\n');
  const blocks = [];
  let paragraph = [], list = [], listKind = '';
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push('<p>' + paragraph.map(inlineMarkdown).join('<br>') + '</p>');
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length) {
      const tag = listKind === 'ol' ? 'ol' : 'ul';
      blocks.push('<' + tag + '>' + list.map(item => '<li>' + inlineMarkdown(item) + '</li>').join('') + '</' + tag + '>');
      list = [];
      listKind = '';
    }
  };
  for (const line of lines) {
    const value = line.trim();
    if (!value) { flushParagraph(); flushList(); continue; }
    const heading = value.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = Math.min(4, heading[1].length);
      blocks.push('<h' + level + '>' + inlineMarkdown(heading[2]) + '</h' + level + '>');
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(value)) {
      flushParagraph(); flushList(); blocks.push('<hr>'); continue;
    }
    const bullet = value.match(/^[-*+]\s+(.+)$/);
    const numbered = value.match(/^\d+[.)]\s+(.+)$/);
    if (bullet || numbered) {
      flushParagraph();
      const kind = numbered ? 'ol' : 'ul';
      if (listKind && listKind !== kind) flushList();
      listKind = kind;
      list.push((bullet || numbered)[1]);
      continue;
    }
    flushList();
    paragraph.push(value);
  }
  flushParagraph(); flushList();
  return blocks.join('') || '<p>Konten ini belum memiliki isi.</p>';
};

const sanitizeHtml = raw => {
  const allowed = new Set(['P','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','SPAN','STRONG','B','EM','I','U','S','A','HR','BR','IMG','FIGURE','FIGCAPTION','TABLE','THEAD','TBODY','TFOOT','TR','TH','TD','PRE','CODE','SUB','SUP']);
  const voidTags = new Set(['HR','BR','IMG']);
  const tokens = String(raw || '').match(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+|</g) || [];
  const output = [];
  let suppressed = '';
  for (const token of tokens) {
    const tagMatch = token.match(/^<\s*(\/?)\s*([a-zA-Z0-9-]+)([^>]*)>$/);
    if (!tagMatch) {
      if (!suppressed) output.push(escapeText(token));
      continue;
    }
    const closing = !!tagMatch[1], tag = tagMatch[2].toUpperCase(), attrs = tagMatch[3] || '';
    if (suppressed) {
      if (closing && tag === suppressed) suppressed = '';
      continue;
    }
    if (!closing && ['SCRIPT','STYLE','IFRAME','OBJECT','SVG','FORM','INPUT','BUTTON'].includes(tag)) {
      suppressed = tag;
      continue;
    }
    if (!allowed.has(tag)) continue;
    if (closing) {
      if (!voidTags.has(tag)) output.push('</' + tag.toLowerCase() + '>');
      continue;
    }
    const attr = name => {
      const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
      return match ? match[1] : '';
    };
    let rendered = '<' + tag.toLowerCase();
    if (tag === 'A') {
      const href = safeUrl(attr('href'));
      if (href) rendered += ' href="' + escapeHtml(href) + '" rel="noopener noreferrer"';
    }
    if (tag === 'IMG') {
      const src = safeUrl(attr('src'));
      if (!src) continue;
      rendered += ' src="' + escapeHtml(src) + '" alt="' + escapeHtml(attr('alt') || 'Gambar artikel') + '" loading="lazy" decoding="async"';
    }
    if (tag === 'TH' || tag === 'TD') {
      for (const name of ['colspan','rowspan']) {
        const value = attr(name);
        if (/^\d{1,2}$/.test(value)) rendered += ' ' + name + '="' + value + '"';
      }
    }
    output.push(rendered + (voidTags.has(tag) ? '>' : '>'));
  }
  return output.join('') || '<p>Konten ini belum memiliki isi.</p>';
};

const renderContent = raw => {
  const source = String(raw || '').trim();
  if (!source) return '<p>Konten ini belum memiliki isi.</p>';
  if (/<\/?(?:p|h[1-6]|ul|ol|li|blockquote|span|strong|em|u|s|a|hr|br|img|figure|figcaption|table|thead|tbody|tfoot|tr|th|td|pre|code|sub|sup)\b/i.test(source)) {
    return sanitizeHtml(source);
  }
  return renderMarkdown(source);
};

const replaceElement = (html, id, tag, content) => {
  const pattern = new RegExp(`(<${tag}\\b(?=[^>]*\\bid=["']${id}["'])[^>]*>)[\\s\\S]*?(<\\/${tag}>)`, 'i');
  return html.replace(pattern, (_, open, close) => open + content + close);
};

const removeMeta = (html, attribute, prefix) => {
  const pattern = new RegExp(`<meta\\b(?=[^>]*\\b${attribute}=["']${prefix}[^"']*["'])[^>]*>\\s*`, 'gi');
  return html.replace(pattern, '');
};

const metaTag = (name, value, property = false) =>
  '<meta ' + (property ? 'property' : 'name') + '="' + name + '" content="' + escapeHtml(value) + '">';

const jsonForHtml = value => JSON.stringify(value).replace(/</g, '\\u003c');

const markNoindex = async response => {
  const html = await response.text();
  const output = html.includes('</head>')
    ? html.replace('</head>', '<meta name="robots" content="noindex,follow"></head>')
    : html;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('etag');
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(output, { status: response.status, headers });
};

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  let slug = (url.searchParams.get('slug') || '').trim();
  const requestedId = (url.searchParams.get('id') || url.searchParams.get('content_id') || '').trim();

  // Keep direct legacy /konten/:slug requests compatible without changing existing links.
  if (pathname.startsWith('/konten/')) {
    const pathSlug = pathname.slice('/konten/'.length).split('/').filter(Boolean).pop();
    if (!slug && pathSlug) slug = decodeURIComponent(pathSlug);
  }

  if (pathname !== '/konten' && !pathname.startsWith('/konten/')) return next();
  if (!slug && !requestedId) return markNoindex(await next());
  if (!env.CMS_DB) return markNoindex(await next());

  let fallbackShell;
  try {
    await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_content_seo (content_id TEXT PRIMARY KEY,seo_title TEXT NOT NULL DEFAULT '',seo_description TEXT NOT NULL DEFAULT '',seo_keywords TEXT NOT NULL DEFAULT '',canonical_url TEXT NOT NULL DEFAULT '',og_image TEXT NOT NULL DEFAULT '',seo_score INTEGER NOT NULL DEFAULT 0,seo_checks TEXT NOT NULL DEFAULT '{}',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    const item = await env.CMS_DB.prepare(
      "SELECT c.id,c.type,c.title,c.slug,c.excerpt,c.body,c.image_url,c.category,c.tags,c.status,c.affiliate_url,c.target_url,c.price,c.published_at,c.created_at,c.updated_at,c.image_credit,c.image_license_url,s.seo_title,s.seo_description,s.seo_keywords,s.canonical_url,s.og_image FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE ((?<>'' AND LOWER(c.id)=LOWER(?)) OR (?<>'' AND LOWER(c.slug)=LOWER(?))) AND (c.status='published' OR (c.status='scheduled' AND c.published_at IS NOT NULL AND datetime(c.published_at)<=CURRENT_TIMESTAMP)) ORDER BY CASE WHEN c.id=? THEN 0 ELSE 1 END LIMIT 1"
    ).bind(requestedId, requestedId, slug, slug, requestedId).first();

    if (!item) {
      const fallback = await next();
      const html = await fallback.text();
      const notFound = html.replace(/<title>[\s\S]*?<\/title>/i, '<title>Konten tidak ditemukan — VANNDIK</title>')
        .replace('</head>', '<meta name="robots" content="noindex,follow"></head>');
      return new Response(notFound, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }

    if (pathname === '/konten' && ['news','article'].includes(item.type) && item.slug) {
      return new Response(null, { status: 301, headers: { location: BASE + '/konten/' + encodeURIComponent(item.slug) + '/', 'cache-control': 'public, max-age=3600' } });
    }
    const canonicalFallback = BASE + '/konten/' + encodeURIComponent(item.slug || slug) + '/';
    const canonical = ['news','article'].includes(item.type) ? canonicalFallback : safeCanonical(['app','game'].includes(item.type) ? '' : item.canonical_url, canonicalFallback);
    const title = String(item.seo_title || (item.title + ' — VANNDIK'));
    const description = String(item.seo_description || item.excerpt || 'Konten terbaru dari VANNDIK.').replace(/\s+/g, ' ').trim().slice(0, 300);
    const bodyHtml = renderContent(item.body || item.excerpt);
    const image = safeUrl(item.og_image || item.image_url);
    const published = item.published_at || item.created_at || '';
    const articleType = item.type === 'news' ? 'NewsArticle' : item.type === 'article' ? 'Article' : 'WebPage';
    const schema = {
      '@context': 'https://schema.org',
      '@type': articleType,
      headline: item.title,
      name: item.title,
      description,
      url: canonical,
      mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
      image: image || undefined,
      datePublished: published || undefined,
      dateModified: item.updated_at || published || undefined,
      author: { '@type': 'Organization', name: item.author_name || item.author || 'Redaksi VANNDIK' },
      publisher: {
        '@type': 'Organization',
        name: 'VANNDIK',
        url: BASE + '/',
        logo: { '@type': 'ImageObject', url: BASE + '/favicon.svg' }
      }
    };
    const preloaded = { ...item, canonical_url: canonical };

    // A deep /konten/:slug URL has no matching static file. Load the real detail-page shell explicitly,
    // instead of letting Pages' not-found fallback return the homepage HTML.
    const shell = await env.ASSETS.fetch(new URL('/konten/', request.url));
    fallbackShell = shell;
    let html = await shell.text();
    html = html.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + escapeHtml(title) + '</title>');
    html = removeMeta(html, 'name', 'description');
    html = removeMeta(html, 'property', 'og:');
    html = removeMeta(html, 'name', 'twitter:');
    html = html.replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>\s*/i, '');
    const headTags = [
      '<link rel="canonical" href="' + escapeHtml(canonical) + '">',
      metaTag('description', description),
      metaTag('robots', 'index,follow,max-image-preview:large'),
      metaTag('og:type', 'article', true),
      metaTag('og:site_name', 'VANNDIK', true),
      metaTag('og:title', title, true),
      metaTag('og:description', description, true),
      metaTag('og:url', canonical, true),
      image ? metaTag('og:image', image, true) : '',
      metaTag('twitter:card', image ? 'summary_large_image' : 'summary'),
      metaTag('twitter:title', title),
      metaTag('twitter:description', description),
      '<script id="vanndik-content-schema" type="application/ld+json">' + jsonForHtml(schema) + '</script>',
      '<script>window.__VANNDIK_CONTENT__=' + jsonForHtml(preloaded) + ';</script>'
    ].filter(Boolean).join('');
    html = html.replace('</head>', headTags + '</head>');
    html = replaceElement(html, 'detailTitle', 'h1', escapeHtml(item.title));
    html = replaceElement(html, 'detailExcerpt', 'p', escapeHtml(item.excerpt || description));
    html = replaceElement(html, 'detailCategory', 'div', escapeHtml(String(item.category || item.type || 'VANNDIK').toUpperCase()));
    html = replaceElement(html, 'detailMeta', 'div', escapeHtml(published ? new Date(published).toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'VANNDIK · EDITORIAL'));
    html = replaceElement(html, 'detailAuthor', 'b', escapeHtml(item.author_name || item.author || 'Redaksi VANNDIK'));
    const words = String(item.body || item.excerpt || '').split(/\s+/).filter(Boolean).length;
    html = replaceElement(html, 'detailReadingTime', 'span', 'Waktu baca ' + Math.max(1, Math.ceil(words / 200)) + ' menit');
    html = replaceElement(html, 'detailBody', 'div', bodyHtml);
    if (image) {
      const existingCaption = String(item.image_caption || item.caption || '').trim();
      const imageCredit = String(item.image_credit || item.photo_credit || '').trim();
      const imageLicense = safeUrl(item.image_license_url, false);
      const captionParts = [existingCaption, imageCredit ? 'Kredit gambar: ' + imageCredit : ''];
      const creditHtml = captionParts.filter(Boolean).map(value => escapeHtml(value)).join(' · ');
      const licenseHtml = imageLicense ? (creditHtml ? ' · ' : '') + '<a href="' + escapeHtml(imageLicense) + '" target="_blank" rel="noopener noreferrer">Lisensi / sumber</a>' : '';
      const captionHtml = creditHtml || licenseHtml ? '<figcaption id="detailCaption">' + creditHtml + licenseHtml + '</figcaption>' : '';
      const figure = '<figure class="detail-figure" id="detailFigure"><img id="detailImage" src="' + escapeHtml(image) + '" alt="' + escapeHtml(item.title || 'Gambar konten VANNDIK') + '" loading="eager" decoding="async">' + captionHtml + '</figure>';
      html = html.replace(/<figure\b(?=[^>]*\bid=["']detailFigure["'])[^>]*>[\s\S]*?<\/figure>/i, figure);
    }
    const headers = new Headers(shell.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.delete('etag');
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return new Response(html, { status: shell.status, headers });
  } catch (error) {
    console.error('VANNDIK server-rendered content page failed', error);
    return markNoindex(fallbackShell || await next());
  }
}
