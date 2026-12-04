import { buildPushPayload } from '@block65/webcrypto-web-push';

const json = (value, status=200) => new Response(JSON.stringify(value), { status, headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'} });
const uid = () => crypto.randomUUID();
const validPushEndpoint = value => {
  try {
    const u=new URL(String(value||''));
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>2048) return false;
    const h=u.hostname.toLowerCase();
    return h==='fcm.googleapis.com' || h==='fcmregistrations.googleapis.com' || h==='updates.push.services.mozilla.com' || h.endsWith('.push.services.mozilla.com') || h==='web.push.apple.com' || h.endsWith('.push.apple.com') || h.endsWith('.notify.windows.com');
  } catch { return false; }
};

export async function ensureDistributionTables(env) {
  await env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_push_subscriptions (
    id TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, subscription_json TEXT NOT NULL,
    categories TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_push_deliveries (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, subscription_id TEXT NOT NULL,
    status TEXT NOT NULL, response_code INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(content_id,subscription_id)
  )`).run();
}

export async function dispatchContentPush(env, item) {
  await ensureDistributionTables(env);
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
    return { sent:0, failed:0, skipped:true, reason:'VAPID_NOT_CONFIGURED' };
  }
  const rows = await env.CMS_DB.prepare('SELECT id,subscription_json FROM cms_push_subscriptions').all();
  const payloadData = {
    title: String(item.title || 'Berita terbaru VANNDIK').slice(0,120),
    body: String(item.excerpt || item.title || 'Baca informasi terbaru dari VANNDIK.').replace(/<[^>]*>/g,' ').slice(0,180),
    url: 'https://vanndik.pages.dev/konten/?slug='+encodeURIComponent(item.slug),
    tag: 'vanndik-'+String(item.id).slice(0,48),
    icon: 'https://vanndik.pages.dev/logo-192.png',
    badge: 'https://vanndik.pages.dev/favicon.svg'
  };
  const vapid = { subject:env.VAPID_SUBJECT, publicKey:env.VAPID_PUBLIC_KEY, privateKey:env.VAPID_PRIVATE_KEY };
  let sent=0, failed=0;
  for (const row of rows.results || []) {
    const prior = await env.CMS_DB.prepare('SELECT id,status FROM cms_push_deliveries WHERE content_id=? AND subscription_id=?').bind(item.id,row.id).first();
    if (prior?.status==='sent') continue;
    let status='failed', responseCode=0;
    try {
      const subscription=JSON.parse(row.subscription_json);
      const request=await buildPushPayload({data:JSON.stringify(payloadData),options:{ttl:3600,urgency:'high'}},subscription,vapid);
      const response=await fetch(subscription.endpoint,{...request,redirect:'error'});
      responseCode=response.status;
      if (response.ok || response.status===201 || response.status===202) { status='sent'; sent++; }
      else {
        failed++;
        if (response.status===404 || response.status===410) {
          await env.CMS_DB.prepare('DELETE FROM cms_push_subscriptions WHERE id=?').bind(row.id).run();
        }
      }
    } catch (error) { failed++; console.error('VANNDIK push delivery failed',String(error?.message||error).slice(0,160)); }
    await env.CMS_DB.prepare('INSERT INTO cms_push_deliveries(id,content_id,subscription_id,status,response_code) VALUES(?,?,?,?,?) ON CONFLICT(content_id,subscription_id) DO UPDATE SET status=excluded.status,response_code=excluded.response_code,created_at=CURRENT_TIMESTAMP')
      .bind(uid(),item.id,row.id,status,responseCode).run();
  }
  return { sent, failed, total:(rows.results||[]).length, skipped:false };
}

export async function onRequest({request,env}) {
  if (!env.CMS_DB) return json({error:'Database CMS belum tersedia.'},503);
  const url=new URL(request.url), path=url.pathname.slice('/api/push/'.length).replace(/\/$/,'');
  try {
    await ensureDistributionTables(env);
    if (request.method==='GET' && path==='config') {
      return json({publicKey:env.VAPID_PUBLIC_KEY||'',enabled:!!(env.VAPID_PUBLIC_KEY&&env.VAPID_PRIVATE_KEY&&env.VAPID_SUBJECT)});
    }
    if (request.method==='POST' && path==='subscribe') {
      if (request.headers.get('origin')!==url.origin) return json({error:'Origin tidak diizinkan.'},403);
      if (Number(request.headers.get('content-length')||0)>16384) return json({error:'Permintaan terlalu besar.'},413);
      const raw=await request.text();
      if (new TextEncoder().encode(raw).byteLength>16384) return json({error:'Permintaan terlalu besar.'},413);
      let data;try{data=JSON.parse(raw)}catch{return json({error:'Format data tidak valid.'},400);}
      const sub=data.subscription;
      if (!sub || typeof sub.endpoint!=='string' || !validPushEndpoint(sub.endpoint) ||
          !sub.keys || typeof sub.keys.p256dh!=='string' || sub.keys.p256dh.length>256 ||
          typeof sub.keys.auth!=='string' || sub.keys.auth.length>128) return json({error:'Data langganan tidak valid.'},400);
      const categories=Array.isArray(data.categories)?data.categories.map(x=>String(x).slice(0,40)).slice(0,20):[];
      await env.CMS_DB.prepare(`INSERT INTO cms_push_subscriptions(id,endpoint,subscription_json,categories,last_seen_at)
        VALUES(?,?,?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(endpoint) DO UPDATE SET subscription_json=excluded.subscription_json,categories=excluded.categories,last_seen_at=CURRENT_TIMESTAMP`)
        .bind(uid(),sub.endpoint,JSON.stringify(sub),JSON.stringify(categories)).run();
      return json({ok:true});
    }
    if (request.method==='POST' && path==='unsubscribe') {
      if (request.headers.get('origin')!==url.origin) return json({error:'Origin tidak diizinkan.'},403);
      if (Number(request.headers.get('content-length')||0)>8192) return json({error:'Permintaan terlalu besar.'},413);
      const raw=await request.text();
      if (new TextEncoder().encode(raw).byteLength>8192) return json({error:'Permintaan terlalu besar.'},413);
      let data;try{data=JSON.parse(raw)}catch{return json({error:'Format data tidak valid.'},400);}
      const endpoint=String(data.endpoint||'');
      if (!validPushEndpoint(endpoint)) return json({error:'Endpoint tidak valid.'},400);
      await env.CMS_DB.prepare('DELETE FROM cms_push_subscriptions WHERE endpoint=?').bind(endpoint).run();
      return json({ok:true});
    }
    if (request.method==='POST' && path==='dispatch') {
      if (request.headers.get('origin')!==url.origin) return json({error:'Origin tidak diizinkan.'},403);
      const token=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('vanndik_cms_session='))?.slice('vanndik_cms_session='.length)||'';
      if (!token) return json({error:'Sesi admin diperlukan.'},401);
      const decoded=decodeURIComponent(token);
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(decoded));
      const tokenHash=btoa(String.fromCharCode(...new Uint8Array(digest)));
      const admin=await env.CMS_DB.prepare('SELECT a.id FROM cms_sessions s JOIN cms_admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.active=1')
        .bind(tokenHash,new Date().toISOString()).first();
      if (!admin) return json({error:'Sesi admin tidak valid.'},401);
      if (Number(request.headers.get('content-length')||0)>8192) return json({error:'Permintaan terlalu besar.'},413);
      const raw=await request.text();
      if (new TextEncoder().encode(raw).byteLength>8192) return json({error:'Permintaan terlalu besar.'},413);
      let data;try{data=JSON.parse(raw)}catch{return json({error:'Format data tidak valid.'},400);}
      const id=String(data.contentId||'');
      const item=await env.CMS_DB.prepare("SELECT id,type,title,slug,excerpt,status FROM cms_content WHERE id=? AND status='published' AND type IN ('news','article')").bind(id).first();
      if (!item) return json({error:'Berita/artikel tayang tidak ditemukan.'},404);
      const result=await dispatchContentPush(env,item);
      await env.CMS_DB.prepare('INSERT INTO cms_audit_logs(id,admin_id,action,target_type,target_id,details) VALUES(?,?,?,?,?,?)')
        .bind(uid(),admin.id,'distribution.push_dispatched',item.type,id,JSON.stringify(result)).run();
      return json({ok:true,result});
    }
    if (request.method==='GET' && path==='stats') {
      const count=await env.CMS_DB.prepare('SELECT COUNT(*) total FROM cms_push_subscriptions').first();
      const sent=await env.CMS_DB.prepare("SELECT COUNT(*) total FROM cms_push_deliveries WHERE status='sent'").first();
      return json({subscribers:Number(count?.total||0),delivered:Number(sent?.total||0)});
    }
    return json({error:'Endpoint tidak ditemukan.'},404);
  } catch(error) {
    console.error('VANNDIK push API',error);
    return json({error:'Layanan notifikasi mengalami gangguan.'},500);
  }
}
