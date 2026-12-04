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
  if (slug) return '/konten/?slug=' + encodeURIComponent(slug);
  const id = String(item.id || '').trim();
  return id ? '/konten/?id=' + encodeURIComponent(id) : '/konten/';
};

const imageUrl = value => {
  if (!value) return '';
  try {
    const url = new URL(String(value), BASE);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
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
        '<span class="art-label">' + category + '</span><b>' + title.slice(0, 70) + '</b><span class="art-foot">VANNDIK JOURNAL</span>' +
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
      const cards = items.slice(0, 24).map(articleCard).join('');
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
        (_match, opening, closing) => opening + items.slice(1, 24).map(newsCard).join('') + closing
      );
      updated = updated.replace(
        /(<div id="breakingText">)[\s\S]*?(<\/div>)/,
        (_match, opening, closing) => opening + esc(items.slice(0, 4).map(item => item.title).join(' • ')) + closing
      );
    }

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.set('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    headers.set('x-vanndik-content-render', 'server');
    return new Response(updated, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error('VANNDIK server-rendered listing failed:', error);
    return response;
  }
}

export async function onRequest(context) {
  const response = await context.next();
  const pathname = new URL(context.request.url).pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/artikel') return renderListing(response, context.env, 'article');
  if (pathname === '/berita') return renderListing(response, context.env, 'news');
  return response;
}
