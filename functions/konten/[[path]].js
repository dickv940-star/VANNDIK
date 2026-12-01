/**
 * Public VANNDIK content route.
 *
 * /konten/ is the static Astro detail shell (src/pages/konten/index.astro).
 * Let Cloudflare Pages continue to that asset instead of treating "konten"
 * as an article slug. Legacy /konten/:slug URLs are normalized to the same
 * detail shell so every content type uses one consistent editorial layout.
 */
export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  const pathname = url.pathname.endsWith('/')
    ? url.pathname.slice(0, -1)
    : url.pathname;

  // The query-based detail URL must be served by Astro's /konten/index.html.
  if (pathname === '/konten') {
    return next();
  }

  // Keep legacy slug URLs working, but render them through the shared detail page.
  const slug = pathname.startsWith('/konten/')
    ? pathname.slice('/konten/'.length).split('/').filter(Boolean).pop()
    : '';

  if (!slug) {
    return next();
  }

  const target = new URL('/konten/', url.origin);
  target.searchParams.set('slug', decodeURIComponent(slug));

  // Preserve query values such as campaign parameters.
  for (const [key, value] of url.searchParams) {
    if (key !== 'slug') target.searchParams.append(key, value);
  }

  return Response.redirect(target.toString(), 302);
}
