const BASE = 'https://vanndik.pages.dev';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

const plain = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const dateText = value => {
  if (!value) return 'VANNDIK';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'VANNDIK'
    : date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
};

const contentUrl = item => {
  const slug = String(item.slug || '').trim();
  if (slug) return '/konten/' + encodeURIComponent(slug) + '/';
  const id = String(item.id || '').trim();
  return id ? '/konten/?id=' + encodeURIComponent(id) : '/konten/';
};

const imageUrl = value => {
  if (!value) return '';
  const raw = typeof value === 'string'
    ? value.trim()
    : String(value.url || value.src || value.path || value.publicUrl || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, BASE);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    if (/^(?:www\.)?drive\.google\.com$/i.test(url.hostname)) {
      const id = url.searchParams.get('id') || url.pathname.match(/\/file\/d\/([^/]+)/)?.[1];
      if (id) return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w1600';
    }
    if (url.hostname === 'commons.wikimedia.org') {
      const hash = url.hash.match(/\/media\/File:([^?]+)/i);
      const filePath = url.pathname.match(/\/wiki\/File:(.+)$/i);
      const file = hash ? decodeURIComponent(hash[1]) : filePath ? decodeURIComponent(filePath[1]) : '';
      if (file) return 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(file);
    }
    return url.href;
  } catch {
    return '';
  }
};

const articleCard = item => {
  const href = contentUrl(item);
  const image = imageUrl(item.image_url || item.featured_image || item.cover_image || item.thumbnail_url);
  const title = esc(item.title);
  const excerpt = esc(plain(item.excerpt || item.body).slice(0, 150));
  const date = esc(dateText(item.published_at || item.updated_at));
  const category = esc(item.category || 'ARTIKEL').toUpperCase();
  return '<article class="journal-card" data-vanndik-ssr="article">' +
    '<a href="' + esc(href) + '" style="display:block;color:inherit;text-decoration:none">' +
      '<div class="card-art"' + (image ? ' style="position:relative"' : '') + '>' +
        (image ? '<img class="card-cover" src="' + esc(image) + '" alt="' + title + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" />' : '') +
        '<span class="art-label">' + category + '</span><b style="font-size:clamp(18px,2vw,27px);line-height:1.1;max-width:90%;overflow-wrap:anywhere">' + title.slice(0, 70) + '</b><span class="art-foot">VANNDIK JOURNAL</span>' +
      '</div>' +
      '<div class="card-copy"><div class="card-meta"><span>' + category + '</span><span>' + date + '</span></div>' +
        '<h3>' + title + '</h3><p>' + excerpt + '</p>' +
        '<div class="card-bottom"><span>VANNDIK EDITORIAL</span><span>↗</span></div>' +
      '</div>' +
    '</a></article>';
};

const newsHero = item => {
  const href = contentUrl(item);
  const image = imageUrl(item.image_url || item.featured_image || item.cover_image || item.thumbnail_url || item.image);
  const title = esc(item.title);
  const category = esc(item.category || 'BERITA').toUpperCase();
  const date = esc(dateText(item.published_at || item.updated_at));
  const excerpt = esc(plain(item.excerpt || item.body).slice(0, 230));
  return '<article class="hero-card" data-vanndik-ssr="news">' +
    '<a class="hero-photo' + (image ? '' : ' no-photo') + '" href="' + esc(href) + '">' +
      (image ? '<img src="' + esc(image) + '" alt="' + title + '" loading="eager" decoding="async" referrerpolicy="no-referrer" />' : '') +
      '<span class="photo-label">' + category + '</span></a>' +
    '<div class="hero-copy"><span class="article-meta">' + category + ' • ' + date + '</span>' +
      '<h1><a href="' + esc(href) + '">' + title + '</a></h1><p class="hero-excerpt">' + excerpt + '</p>' +
      '<a class="read-more" href="' + esc(href) + '">Baca selengkapnya →</a></div></article>';
};

const newsLatest = item => {
  const href = contentUrl(item);
  const image = imageUrl(item.image_url || item.featured_image || item.cover_image || item.thumbnail_url || item.image);
  const title = esc(item.title);
  const category = esc(item.category || 'BERITA').toUpperCase();
  return '<a class="latest-item" href="' + esc(href) + '">' +
    '<span class="latest-thumb' + (image ? '' : ' no-photo') + '">' +
      (image ? '<img src="' + esc(image) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />' : '') +
    '</span><span class="latest-copy"><small class="article-meta">' + category + '</small>' +
      '<b>' + title + '</b><time>' + esc(dateText(item.published_at || item.updated_at)) + '</time></span></a>';
};

const newsCard = item => {
  const href = contentUrl(item);
  const image = imageUrl(item.image_url || item.featured_image || item.cover_image || item.thumbnail_url || item.image);
  const title = esc(item.title);
  const category = esc(item.category || 'BERITA').toUpperCase();
  const date = esc(dateText(item.published_at || item.updated_at));
  const excerpt = esc(plain(item.excerpt || item.body).slice(0, 145));
  return '<article class="news-card" data-vanndik-ssr="news"><a class="card-photo' + (image ? '' : ' no-photo') + '" href="' + esc(href) + '">' +
      (image ? '<img src="' + esc(image) + '" alt="' + title + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" />' : '') +
      '<span class="photo-label">' + category + '</span></a>' +
    '<div class="card-copy"><small class="article-meta">' + category + ' • ' + date + '</small>' +
      '<h3><a href="' + esc(href) + '">' + title + '</a></h3><p>' + excerpt + '</p></div></article>';
};


const homeLead = item => {
  const href = contentUrl(item);
  const image = imageUrl(item.image_url || item.featured_image || item.cover_image || item.thumbnail_url);
  const title = esc(item.title);
  const category = esc(item.category || (item.type === 'news' ? 'BERITA' : 'ARTIKEL')).toUpperCase();
  const typeLabel = item.type === 'news' ? 'VANNDIK NEWS' : 'VANNDIK JOURNAL';
  const excerpt = esc(plain(item.excerpt || item.body).slice(0, 190));
  const imageMarkup = image
    ? '<img src="' + esc(image) + '" alt="' + title + '" loading="eager" decoding="async" style="position:absolute;z-index:1;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;opacity:1;filter:none" referrerpolicy="no-referrer" />'
    : '';
  return '<a class="lead-story" id="homeLeadStory" href="' + esc(href) + '">' +
    '<div class="story-art lead-art' + (image ? ' has-cover' : '') + '">' + imageMarkup +
      '<span class="story-tag">' + category + ' / UTAMA</span><div class="lead-art-orbit"></div>' +
      '<b>THINK<br />BEYOND.</b><small>IDEAS START HERE</small></div>' +
    '<div class="story-info"><div class="story-meta"><span>' + typeLabel + '</span><span>•</span><span>' +
      esc(dateText(item.published_at || item.created_at || item.updated_at)) + '</span></div>' +
      '<h3>' + title + '</h3><p>' + excerpt + '</p>' +
      '<span class="continue-link">Baca selengkapnya <b>↗</b></span></div></a>';
};

const homeSide = (item, index) => {
  const href = contentUrl(item);
  const image = imageUrl(item.image_url || item.featured_image || item.cover_image || item.thumbnail_url);
  const title = esc(item.title);
  const category = esc(item.category || (item.type === 'news' ? 'BERITA' : 'ARTIKEL')).toUpperCase();
  const typeLabel = item.type === 'news' ? 'VANNDIK NEWS' : 'VANNDIK JOURNAL';
  const classes = ['side-tech', 'side-create', 'side-growth'];
  const labels = ['AI<br />& TECH', 'MAKE<br />IDEAS.', 'GROW<br />SMART.'];
  const imageMarkup = image
    ? '<img src="' + esc(image) + '" alt="' + title + '" loading="lazy" decoding="async" style="position:absolute;z-index:1;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;opacity:1;filter:none" referrerpolicy="no-referrer" />'
    : '';
  return '<a class="side-story" href="' + esc(href) + '">' +
    '<div class="side-art ' + classes[index] + (image ? ' has-cover' : '') + '">' + imageMarkup +
      '<span>0' + (index + 1) + '</span><b>' + labels[index] + '</b></div>' +
    '<div><span class="story-meta">' + category + ' · ' + typeLabel + ' · ' +
      esc(dateText(item.published_at || item.created_at || item.updated_at)) + '</span>' +
      '<h3>' + title + '</h3><span class="continue-link">Baca selengkapnya <b>↗</b></span></div></a>';
};

async function renderHomepage(response, env) {
  if (!response.ok || !env.CMS_DB) return response;
  try {
    const result = await env.CMS_DB.prepare(
      "SELECT id,type,title,slug,excerpt,body,image_url,category,published_at,created_at,updated_at FROM cms_content WHERE type IN ('article','news') AND (status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP)) ORDER BY COALESCE(published_at,created_at,updated_at) DESC LIMIT 4"
    ).all();
    const items = result.results || [];
    if (!items.length) return response;

    let updated = await response.text();
    updated = updated.replace(
      /(<a class="lead-story" id="homeLeadStory"[^>]*>)[\s\S]*?(<\/a>)/,
      () => homeLead(items[0])
    );
    updated = updated.replace(
      /(<div class="side-stories" id="homeSideStories">)[\s\S]*?(<\/div>)\s*<\/div>\s*<div class="editorial-note">/,
      (_match, opening, closing) => opening + items.slice(1, 4).map(homeSide).join('') + closing + '</div><div class="editorial-note" hidden>'
    );

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.delete('etag');
    headers.set('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    headers.set('x-vanndik-content-render', 'server');
    return new Response(updated, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error('VANNDIK server-rendered homepage failed:', error);
    return response;
  }
}

async function renderListing(response, env, type) {
  if (!response.ok || !env.CMS_DB) return response;
  try {
    const result = await env.CMS_DB.prepare(
      "SELECT id,type,title,slug,excerpt,body,image_url,category,tags,status,featured,sort_order,published_at,updated_at FROM cms_content WHERE type=? AND (status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP)) ORDER BY featured DESC,sort_order ASC,COALESCE(published_at,updated_at,created_at) DESC LIMIT 60"
    ).bind(type).all();
    const items = result.results || [];
    if (!items.length) return response;

    const html = await response.text();
    let updated = html;
    if (type === 'article') {
      const cards = items.map(articleCard).join('');
      updated = updated.replace(
        /(<div class="article-grid" id="articleGrid"[^>]*>)[\s\S]*?(<\/div>)/,
        (_match, opening, closing) => opening + cards + closing
      );
      const first = items[0];
      const title = esc(first.title);
      const excerpt = esc(plain(first.excerpt || first.body).slice(0, 220));
      updated = updated.replace(
        /<h3>Temukan wawasan dan inspirasi digital pilihan<\/h3>/,
        () => '<h3>' + title + '</h3>'
      );
      updated = updated.replace(
        /<p>Halaman artikel VANNDIK dirancang sebagai ruang editorial untuk berbagi pengetahuan, ide, dan panduan yang relevan\.<\/p>/,
        () => '<p>' + excerpt + '</p>'
      );
      updated = updated.replace(
        /<a href="#daftar-artikel" class="read-link">Jelajahi koleksi <span>↗<\/span><\/a>/,
        () => '<a href="' + esc(contentUrl(first)) + '" class="read-link">Baca artikel <span>↗</span></a>'
      );
      const image = imageUrl(first.image_url || first.featured_image || first.cover_image || first.thumbnail_url);
      if (image) {
        updated = updated.replace(
          /(<div class="feature-visual" aria-hidden="true">)/,
          (_match, opening) => opening + '<img class="feature-cover" src="' + esc(image) + '" alt="' + title + '" loading="eager" decoding="async" referrerpolicy="no-referrer" />'
        );
      }
    } else {
      const first = items[0];
      updated = updated.replace(
        /(<div class="main-feature" id="newsLead">)[\s\S]*?(<\/div>)<\/div>/,
        (_match, opening, closing) => opening + newsHero(first) + closing
      );
      updated = updated.replace(
        /(<div id="latestList" class="latest-list"[^>]*>)[\s\S]*?(<\/div>)/,
        (_match, opening, closing) => opening + items.slice(1, 7).map(newsLatest).join('') + closing
      );
      updated = updated.replace(
        /(<div id="newsGrid" class="news-grid"[^>]*>)[\s\S]*?(<\/div>)/,
        (_match, opening, closing) => opening + items.slice(1).map(newsCard).join('') + closing
      );
      updated = updated.replace(
        /(<div id="breakingText">)[\s\S]*?(<\/div>)/,
        (_match, opening, closing) => opening + esc(items.slice(0, 4).map(item => item.title).join(' • ')) + closing
      );
    }

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.delete('etag');
    headers.set('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    headers.set('x-vanndik-content-render', 'server');
    return new Response(updated, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error('VANNDIK server-rendered listing failed:', error);
    return response;
  }
}

const ADSENSE_CMP_REQUIRED_COUNTRIES = new Set([
  'AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT',
  'LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','GB','CH'
]);

const ADSENSE_CMP_REQUIRED_COUNTRIES = new Set([
  'AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT',
  'LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','GB','CH'
]);

const AD_SAFE_CONTENT = `(
  COALESCE(image_rights_confirmed, 0) = 1
  AND COALESCE(policy_review_confirmed, 0) = 1
  AND (
    COALESCE(trim(image_url), '') = ''
    OR COALESCE(trim(image_credit), '') <> ''
  )
)`;

async function applyAdEligibilityGate(response, env, requestUrl, country) {
  const pathname = requestUrl.pathname.replace(/\\/+$/, '') || '/';
  const adEligiblePath =
    pathname === '/' || pathname === '/artikel' || pathname === '/berita' ||
    pathname === '/konten' || pathname.startsWith('/konten/');
  if (!adEligiblePath) return response;
  if (!(response.headers.get('content-type') || '').toLowerCase().includes('text/html')) return response;

  let reason = '';
  if (!country) {
    reason = 'geo-unavailable';
  } else if (ADSENSE_CMP_REQUIRED_COUNTRIES.has(country)) {
    reason = 'google-certified-cmp-required';
  } else if (!env.CMS_DB) {
    reason = 'content-review-unavailable';
  } else {
    try {
      let result;
      if (pathname === '/konten') {
        const pathSlug = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '');
        const slug = requestUrl.searchParams.get('slug') || pathSlug;
        const id = requestUrl.searchParams.get('id') || '';
        if (!slug && !id) {
          reason = 'content-not-selected';
        } else {
          result = await env.CMS_DB.prepare(
            `SELECT COUNT(*) AS total, SUM(CASE WHEN ${AD_SAFE_CONTENT} THEN 1 ELSE 0 END) AS safe
             FROM cms_content
             WHERE (slug = ? OR CAST(id AS TEXT) = ?)
               AND type IN ('article','news')
               AND (status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP))`
          ).bind(slug, id || slug).first();
          if (!Number(result?.total || 0)) reason = 'content-not-published';
          else if (Number(result.safe || 0) !== Number(result.total || 0)) reason = 'content-review-pending';
        }
      } else {
        const typeFilter = pathname === '/artikel' ? "type='article'" :
          pathname === '/berita' ? "type='news'" : "type IN ('article','news')";
        result = await env.CMS_DB.prepare(
          `SELECT COUNT(*) AS total, SUM(CASE WHEN ${AD_SAFE_CONTENT} THEN 1 ELSE 0 END) AS safe
           FROM cms_content
           WHERE ${typeFilter}
             AND (status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP))`
        ).first();
        if (!Number(result?.total || 0)) reason = 'no-published-content';
        else if (Number(result.safe || 0) !== Number(result.total || 0)) reason = 'content-review-pending';
      }
    } catch (error) {
      console.error('VANNDIK AdSense eligibility check failed:', String(error?.message || error).slice(0, 180));
      reason = 'policy-check-unavailable';
    }
  }

  const html = await response.text();
  const state = reason ? 'blocked' : 'eligible';
  const marker = '<meta name="vanndik-ads-eligibility" content="' + state + '" data-reason="' + reason + '">';
  const output = /<\\/head>/i.test(html)
    ? html.replace(/<\\/head>/i, marker + '</head>')
    : html;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('etag');
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'private, no-store, max-age=0');
  headers.set('x-vanndik-ads-eligibility', state);
  headers.set('x-vanndik-ads-reason', reason || 'content-reviewed');
  return new Response(output, { status: response.status, statusText: response.statusText, headers });
}

function applySecurityHeaders(response, pathname, hostname) {
  const headers = new Headers(response.headers);
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('x-permitted-cross-domain-policies', 'none');
  if (hostname && hostname !== 'vanndik.pages.dev') {
    headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
    headers.set('cache-control', 'no-store, max-age=0');
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    headers.set('cache-control', 'no-store, max-age=0');
    headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
    headers.set('x-frame-options', 'DENY');
    headers.set('content-security-policy', "frame-ancestors 'none'");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function onRequest(context) {
  const requestUrl = new URL(context.request.url);
  const pathname = requestUrl.pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/kalkulator-anggaran') {
    return Response.redirect('https://vanndik.pages.dev/artikel/', 301);
  }
  let response = await context.next();
  if (pathname === '/') response = await renderHomepage(response, context.env);
  else if (pathname === '/artikel') response = await renderListing(response, context.env, 'article');
  else if (pathname === '/berita') response = await renderListing(response, context.env, 'news');
  const country = String(context.request.cf?.country || context.request.headers.get('cf-ipcountry') || '').toUpperCase();
  response = await applyAdEligibilityGate(response, context.env, requestUrl, country);
  return applySecurityHeaders(response, pathname, requestUrl.hostname);
}
