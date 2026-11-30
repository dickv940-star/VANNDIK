const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const host=value=>{try{return new URL(value).hostname.toLowerCase().slice(0,180)}catch{return ''}};
const safeDestination=value=>{let u;try{u=new URL(String(value||''))}catch{return null}if(u.protocol!=='https:'||u.username||u.password)return null;return u};
export async function onRequest({request,env,params}){
  if(request.method!=='GET'&&request.method!=='HEAD')return json({error:'Method tidak diizinkan.'},405);
  if(!env.CMS_DB)return json({error:'Database katalog belum terhubung.'},503);
  try{
    const slug=String(params?.slug||'').trim().slice(0,100);
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))return json({error:'Link katalog tidak valid.'},400);
    await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_digital_catalog_meta (content_id TEXT PRIMARY KEY, source_mode TEXT NOT NULL DEFAULT 'external', repository_url TEXT NOT NULL DEFAULT '', deployment_url TEXT NOT NULL DEFAULT '', developer_name TEXT NOT NULL DEFAULT '', permission_status TEXT NOT NULL DEFAULT 'not_required', permission_url TEXT NOT NULL DEFAULT '', commission_model TEXT NOT NULL DEFAULT 'none', display_mode TEXT NOT NULL DEFAULT 'external', cta_label TEXT NOT NULL DEFAULT 'Mainkan', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS affiliate_click_events (id TEXT PRIMARY KEY,event_type TEXT NOT NULL DEFAULT 'affiliate_click',product_name TEXT NOT NULL DEFAULT '',product_id TEXT NOT NULL DEFAULT '',page_path TEXT NOT NULL DEFAULT '',destination_host TEXT NOT NULL DEFAULT '',marketplace TEXT NOT NULL DEFAULT '',country TEXT NOT NULL DEFAULT '',referrer_host TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    const item=await env.CMS_DB.prepare("SELECT c.id,c.type,c.title,c.slug,c.status,c.target_url,c.affiliate_url,dm.source_mode,dm.deployment_url,dm.permission_status FROM cms_content c LEFT JOIN cms_digital_catalog_meta dm ON dm.content_id=c.id WHERE c.slug=? AND c.type IN ('game','app') AND (c.status='published' OR (c.status='scheduled' AND c.published_at IS NOT NULL AND datetime(c.published_at)<=CURRENT_TIMESTAMP)) LIMIT 1").bind(slug).first();
    if(!item)return json({error:'Game atau aplikasi tidak ditemukan atau belum dipublikasikan.'},404);
    const mode=item.source_mode||(item.affiliate_url?'affiliate':'external');
    if(item.permission_status==='pending')return json({error:'Izin penayangan masih menunggu persetujuan.'},403);
    const destination=safeDestination(mode==='affiliate'?item.affiliate_url:(mode==='own'?(item.deployment_url||item.target_url):item.target_url));
    if(!destination)return json({error:'Link tujuan belum tersedia atau bukan HTTPS yang aman.'},409);
    const eventType=mode==='affiliate'?'affiliate_click':(item.type==='game'?'game_open':'app_open');
    const marketplace=mode==='affiliate'?(destination.hostname.replace(/^www\./,'').split('.').slice(-2).join('.')||'affiliate'):(item.type==='game'?'own-game':'own-app');
    await env.CMS_DB.prepare("INSERT INTO affiliate_click_events(id,event_type,product_name,product_id,page_path,destination_host,marketplace,country,referrer_host,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(),eventType,String(item.title||'').slice(0,180),item.id,'/'+(item.type==='game'?'game':'aplikasi')+'/',destination.hostname,marketplace,String(request.headers.get('cf-ipcountry')||'').slice(0,8),host(request.headers.get('referer')||''),new Date().toISOString()).run();
    return Response.redirect(destination.href,302);
  }catch(error){console.error('VANNDIK digital redirect',error);return json({error:'Tautan belum dapat diproses.'},500);}
}
