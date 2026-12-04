const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const clean = (value, max = 180) => String(value || '').trim().slice(0, max);
const host = value => { try { return new URL(value).hostname.toLowerCase().slice(0,180); } catch { return ''; } };
export async function onRequest({ request, env }) {
  if (!['POST','GET'].includes(request.method)) return json({ error: 'Method tidak diizinkan.' }, 405);
  if (!env.CMS_DB) return json({ error: 'Tracking belum tersedia.' }, 503);
  const origin = request.headers.get('origin');
  const url = new URL(request.url);
  if (request.method === 'POST' && origin !== url.origin) return json({ error: 'Origin tidak diizinkan.' }, 403);
  try {
    let data;
    if (request.method === 'GET') data = Object.fromEntries(url.searchParams.entries());
    else {
      if (Number(request.headers.get('content-length') || 0) > 16384) return json({ error: 'Permintaan terlalu besar.' }, 413);
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > 16384) return json({ error: 'Permintaan terlalu besar.' }, 413);
      try { data = JSON.parse(raw); } catch { return json({ error: 'Format data tidak valid.' }, 400); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return json({ error: 'Format data tidak valid.' }, 400);
    }
    const destination = clean(data.destination, 2000);
    let destinationUrl;
    try { destinationUrl = new URL(destination); } catch { return json({ error: 'Tujuan tautan tidak valid.' }, 400); }
    if (destinationUrl.protocol !== 'https:' || destinationUrl.username || destinationUrl.password) return json({ error: 'Tujuan tautan harus menggunakan HTTPS yang aman.' }, 400);
    if (request.method === 'GET') {
      const destinationHost = host(destination);
      const allowed = ['shopee.co.id','shopee.com','shope.ee','tiktok.com','tokopedia.com','lazada.co.id','lazada.com','amazon.com','amazon.co.uk','amazon.de','aliexpress.com','etsy.com','ebay.com'];
      if (!allowed.some(domain => destinationHost === domain || destinationHost.endsWith('.' + domain))) return json({ error: 'Domain tujuan tidak termasuk marketplace affiliate yang diizinkan.' }, 400);
    }
    await env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS affiliate_click_events (
      id TEXT PRIMARY KEY, event_type TEXT NOT NULL DEFAULT 'affiliate_click',
      product_name TEXT NOT NULL DEFAULT '', product_id TEXT NOT NULL DEFAULT '',
      page_path TEXT NOT NULL DEFAULT '', destination_host TEXT NOT NULL DEFAULT '',
      marketplace TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
      referrer_host TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    await env.CMS_DB.prepare('CREATE INDEX IF NOT EXISTS idx_affiliate_click_created ON affiliate_click_events(created_at)').run();
    await env.CMS_DB.prepare('INSERT INTO affiliate_click_events(id,event_type,product_name,product_id,page_path,destination_host,marketplace,country,referrer_host,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(crypto.randomUUID(), 'affiliate_click', clean(data.productName), clean(data.productId,100), clean(data.pagePath,300), host(destination), clean(data.marketplace,60), clean(request.headers.get('cf-ipcountry'),8), host(request.headers.get('referer') || ''), new Date().toISOString()).run();
    if (request.method === 'GET') return Response.redirect(destination, 302);
    return json({ ok: true }, 202);
  } catch (error) {
    console.error('VANNDIK affiliate tracking', error);
    return json({ error: 'Klik belum dapat dicatat.' }, 500);
  }
}
