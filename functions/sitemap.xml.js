const BASE = 'https://vanndik.pages.dev';
const staticPaths = ['/', '/tentang/', '/berita/', '/artikel/', '/kebijakan-privasi/', '/kebijakan-redaksi/', '/disclaimer/'];
const xml = value => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const safeDate = value => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
};
const safeImage = value => {
  if (!value) return '';
  try {
    const url = new URL(String(value), BASE);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
};
const contentPath = row => {
  const slug = String(row.slug || '').trim();
  if (!slug) return '';
  const encoded = encodeURIComponent(slug);
  if (row.type === 'product') return '/produk/' + encoded + '/';
  // Articles, news, apps, and games use the shared server-rendered content detail route.
  return '/konten/' + encoded + '/';
};
const canonicalFor = (value, fallback, type) => {
  if (['news', 'article', 'app', 'game'].includes(type)) return fallback ? new URL(fallback, BASE).href : '';
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && url.origin === BASE &&
          !(url.pathname === '/konten/' && !url.searchParams.has('slug'))) return url.href;
    } catch {}
  }
  return fallback ? new URL(fallback, BASE).href : '';
};

export async function onRequest({ env }) {
  const entries = new Map(staticPaths.map(path => [BASE + path, { loc: BASE + path }]));
  try {
    if (env.CMS_DB) {
      await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_content_seo (content_id TEXT PRIMARY KEY,seo_title TEXT NOT NULL DEFAULT '',seo_description TEXT NOT NULL DEFAULT '',seo_keywords TEXT NOT NULL DEFAULT '',canonical_url TEXT NOT NULL DEFAULT '',og_image TEXT NOT NULL DEFAULT '',seo_score INTEGER NOT NULL DEFAULT 0,seo_checks TEXT NOT NULL DEFAULT '{}',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
      const result = await env.CMS_DB.prepare(
        "SELECT c.slug,c.type,c.updated_at,c.published_at,c.image_url,s.canonical_url,s.og_image FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.status='published' OR (c.status='scheduled' AND c.published_at IS NOT NULL AND datetime(c.published_at)<=CURRENT_TIMESTAMP) ORDER BY COALESCE(c.updated_at,c.published_at) DESC LIMIT 5000"
      ).all();
      for (const row of result.results || []) {
        const fallback = contentPath(row);
        const loc = canonicalFor(row.canonical_url, fallback, row.type);
        if (!loc) continue;
        entries.set(loc, {
          loc,
          lastmod: safeDate(row.updated_at || row.published_at),
          image: safeImage(row.og_image || row.image_url)
        });
      }
    }
  } catch (error) {
    console.error('VANNDIK sitemap generation failed', error);
  }

  const body = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
    [...entries.values()].map(item =>
      '  <url><loc>' + xml(item.loc) + '</loc>' +
      (item.lastmod ? '<lastmod>' + xml(item.lastmod) + '</lastmod>' : '') +
      (item.image ? '<image:image><image:loc>' + xml(item.image) + '</image:loc></image:image>' : '') +
      '</url>'
    ).join('\n') +
    '\n</urlset>';
  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=300, stale-while-revalidate=600'
    }
  });
}
