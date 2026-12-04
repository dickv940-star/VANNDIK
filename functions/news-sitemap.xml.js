const BASE='https://vanndik.pages.dev';
const esc=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export async function onRequest({env}) {
  let rows=[];
  try {
    if(env.CMS_DB){
      const result=await env.CMS_DB.prepare("SELECT title,slug,COALESCE(published_at,updated_at) AS published_at FROM cms_content WHERE type='news' AND (status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP)) AND datetime(COALESCE(published_at,updated_at))>=datetime('now','-2 days') ORDER BY published_at DESC LIMIT 1000").all();
      rows=result.results||[];
    }
  } catch(error){console.error('VANNDIK news sitemap',error);}
  const entries=rows.map(row=>'<url><loc>'+esc(BASE+'/konten/?slug='+encodeURIComponent(row.slug))+'</loc><news:news><news:publication><news:name>VANNDIK</news:name><news:language>id</news:language></news:publication><news:publication_date>'+esc(new Date(row.published_at||Date.now()).toISOString())+'</news:publication_date><news:title>'+esc(row.title)+'</news:title></news:news></url>').join('');
  const xml='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">'+entries+'</urlset>';
  return new Response(xml,{headers:{'content-type':'application/xml; charset=utf-8','cache-control':'public, max-age=300, stale-while-revalidate=600'}});
}
