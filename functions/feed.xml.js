const BASE='https://vanndik.pages.dev';
const esc=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const plain=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
export async function onRequest({env}) {
  let rows=[];
  try {
    if(env.CMS_DB){
      const result=await env.CMS_DB.prepare("SELECT type,title,slug,excerpt,body,image_url,published_at,updated_at FROM cms_content WHERE type IN ('news','article') AND (status='published' OR (status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=CURRENT_TIMESTAMP)) ORDER BY COALESCE(published_at,updated_at) DESC LIMIT 50").all();
      rows=result.results||[];
    }
  } catch(error){console.error('VANNDIK RSS feed',error);}
  const items=rows.map(row=>{
    const url=BASE+'/konten/'+encodeURIComponent(String(row.slug||'').trim())+'/';
    const date=new Date(row.published_at||row.updated_at||Date.now()).toUTCString();
    const description=plain(row.excerpt||row.body).slice(0,500);
    return '<item><title>'+esc(row.title)+'</title><link>'+esc(url)+'</link><guid isPermaLink="true">'+esc(url)+'</guid><pubDate>'+esc(date)+'</pubDate><description>'+esc(description)+'</description><category>'+esc(row.type==='news'?'Berita':'Artikel')+'</category></item>';
  }).join('');
  const xml='<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>VANNDIK — Berita & Artikel</title><link>'+BASE+'</link><description>Berita, artikel, teknologi, bisnis, olahraga, dan wawasan dari VANNDIK.</description><language>id-ID</language><atom:link href="'+BASE+'/feed.xml" rel="self" type="application/rss+xml"/>'+items+'</channel></rss>';
  return new Response(xml,{headers:{'content-type':'application/rss+xml; charset=utf-8','cache-control':'public, max-age=300, stale-while-revalidate=600'}});
}
