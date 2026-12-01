const COOKIE = 'vanndik_cms_session';
const OWNER_EMAIL = 'dickv940@gmail.com';
const clientId = env => env.GOOGLE_GROWTH_CLIENT_ID || env.GOOGLE_DRIVE_CLIENT_ID;
const clientSecret = env => env.GOOGLE_GROWTH_CLIENT_SECRET || env.GOOGLE_DRIVE_CLIENT_SECRET;
const tokenKey = env => env.GOOGLE_GROWTH_TOKEN_KEY || env.GOOGLE_DRIVE_TOKEN_KEY;
const REDIRECT_URI = 'https://vanndik.pages.dev/api/cms/google-growth/callback';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const uid = () => crypto.randomUUID();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const random = (n = 32) => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async value => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));

async function ensureTables(env) {
  await env.CMS_DB.batch([
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_connection (
      id TEXT PRIMARY KEY, google_email TEXT NOT NULL, refresh_token_enc TEXT NOT NULL,
      connected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_oauth_states (
      state TEXT PRIMARY KEY, expires_at TEXT NOT NULL
    )`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_config (
      id TEXT PRIMARY KEY, search_console_site TEXT NOT NULL DEFAULT '',
      ga4_property_id TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`),
    env.CMS_DB.prepare(`INSERT OR IGNORE INTO cms_google_growth_config(id) VALUES('primary')`),
    env.CMS_DB.prepare(`CREATE TABLE IF NOT EXISTS cms_google_growth_snapshots (
      id TEXT PRIMARY KEY, period_days INTEGER NOT NULL DEFAULT 30,
      report_json TEXT NOT NULL, synced_at TEXT NOT NULL
    )`)
  ]);
}
async function adminFor(request, env) {
  const raw = (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!raw) return null;
  let token; try { token = decodeURIComponent(raw); } catch { return null; }
  return env.CMS_DB.prepare('SELECT a.id,a.email,a.role FROM cms_sessions s JOIN cms_admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.active=1')
    .bind(await sha(token), new Date().toISOString()).first();
}
async function cryptoKey(env) {
  if (!tokenKey(env)) throw new Error('Secret GOOGLE_DRIVE_TOKEN_KEY belum diatur di Cloudflare.');
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tokenKey(env)));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encrypt(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cryptoKey(env), new TextEncoder().encode(value));
  const out = new Uint8Array(iv.length + encrypted.byteLength); out.set(iv); out.set(new Uint8Array(encrypted), iv.length); return b64(out);
}
async function decrypt(value, env) {
  const data = unb64(value), plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, await cryptoKey(env), data.slice(12));
  return new TextDecoder().decode(plain);
}
function redirect(origin, params) {
  const target = new URL('/admin/growth-settings/', origin);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return Response.redirect(target.toString(), 302);
}
async function getAccessToken(env) {
  const conn = await env.CMS_DB.prepare("SELECT * FROM cms_google_growth_connection WHERE id='primary'").first();
  if (!conn?.refresh_token_enc) throw new Error('Akun Google belum terhubung.');
  if (!clientId(env) || !clientSecret(env)) throw new Error('OAuth Google Growth belum dikonfigurasi di Cloudflare.');
  const refresh = await decrypt(conn.refresh_token_enc, env);
  const form = new URLSearchParams({ client_id: clientId(env), client_secret: clientSecret(env), refresh_token: refresh, grant_type: 'refresh_token' });
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error('Token Google gagal diperbarui. Hubungkan ulang akun Google.');
  return data.access_token;
}
async function googleGet(url, token) {
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Google API gagal (' + response.status + ').');
  return data;
}
async function googlePost(url, token, payload) {
  const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Google API gagal (' + response.status + ').');
  return data;
}
function dateDaysAgo(days) { const d = new Date(); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); }

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/cms\/google-growth\/?/, '').replace(/\/$/, '');
  const method = request.method.toUpperCase();
  try {
    if (!env.CMS_DB) return json({ error: 'Database CMS belum terhubung.' }, 503);
    if (method !== 'GET') {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) return json({ error: 'Origin tidak diizinkan.' }, 403);
    }
    await ensureTables(env);

    if (path === 'callback' && method === 'GET') {
      const code = url.searchParams.get('code'), state = url.searchParams.get('state');
      if (url.searchParams.get('error')) return redirect(url.origin, { google_error: 'consent_denied' });
      if (!code || !state) return redirect(url.origin, { google_error: 'invalid_callback' });
      const row = await env.CMS_DB.prepare('SELECT state FROM cms_google_growth_oauth_states WHERE state=? AND expires_at>?').bind(state, new Date().toISOString()).first();
      if (!row) return redirect(url.origin, { google_error: 'state_expired' });
      await env.CMS_DB.prepare('DELETE FROM cms_google_growth_oauth_states WHERE state=?').bind(state).run();
      if (!clientId(env) || !clientSecret(env)) return redirect(url.origin, { google_error: 'oauth_not_configured' });
      const form = new URLSearchParams({ code, client_id: clientId(env), client_secret: clientSecret(env), redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' });
      const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
      const token = await response.json();
      if (!response.ok || !token.access_token) return redirect(url.origin, { google_error: 'token_exchange_failed' });
      const identity = await googleGet('https://openidconnect.googleapis.com/v1/userinfo', token.access_token);
      if (String(identity.email || '').toLowerCase() !== OWNER_EMAIL) return redirect(url.origin, { google_error: 'wrong_google_account' });
      const old = await env.CMS_DB.prepare("SELECT refresh_token_enc FROM cms_google_growth_connection WHERE id='primary'").first();
      const refresh = token.refresh_token || (old?.refresh_token_enc ? await decrypt(old.refresh_token_enc, env) : null);
      if (!refresh) return redirect(url.origin, { google_error: 'refresh_token_missing' });
      await env.CMS_DB.prepare("INSERT INTO cms_google_growth_connection(id,google_email,refresh_token_enc,connected_at) VALUES('primary',?,?,?) ON CONFLICT(id) DO UPDATE SET google_email=excluded.google_email,refresh_token_enc=excluded.refresh_token_enc,connected_at=excluded.connected_at")
        .bind(OWNER_EMAIL, await encrypt(refresh, env), new Date().toISOString()).run();
      return Response.redirect(new URL('/admin/monetization/?google_connected=1', url.origin).toString(), 302);
    }

    const cronSecret = env.GOOGLE_GROWTH_CRON_TOKEN || '';
    const cronAuthorized = !!cronSecret && request.headers.get('authorization') === 'Bearer ' + cronSecret;
    if (cronAuthorized && path !== 'report') return json({ error: 'Token terjadwal hanya boleh mengakses endpoint laporan.' }, 403);
    const admin = cronAuthorized ? { id: 'scheduled-google-sync', email: 'scheduled@vanndik.internal', role: 'system' } : await adminFor(request, env);
    if (!admin) return json({ error: 'Silakan login sebagai admin VANNDIK.' }, 401);

    if (path === 'connect' && method === 'GET') {
      if (!clientId(env) || !clientSecret(env) || !tokenKey(env))
        return json({ error: 'Konfigurasi Google Drive OAuth belum lengkap di Cloudflare Pages.' }, 503);
      const state = random();
      await env.CMS_DB.prepare('DELETE FROM cms_google_growth_oauth_states WHERE expires_at<?').bind(new Date().toISOString()).run();
      await env.CMS_DB.prepare('INSERT INTO cms_google_growth_oauth_states(state,expires_at) VALUES(?,?)').bind(state, new Date(Date.now() + 10 * 60 * 1000).toISOString()).run();
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.searchParams.set('client_id', clientId(env));
      auth.searchParams.set('redirect_uri', REDIRECT_URI);
      auth.searchParams.set('response_type', 'code');
      auth.searchParams.set('scope', 'openid email https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly https://www.googleapis.com/auth/adsense.readonly');
      auth.searchParams.set('access_type', 'offline');
      auth.searchParams.set('prompt', 'consent');
      // Keep this consent isolated from the Drive drive.file grant; Google rejects
      // the combined YouTube + drive.file scope set in one authorization request.
      auth.searchParams.set('state', state);
      return Response.redirect(auth.toString(), 302);
    }
    if (path === 'status' && method === 'GET') {
      const [conn, config] = await Promise.all([
        env.CMS_DB.prepare("SELECT google_email,connected_at FROM cms_google_growth_connection WHERE id='primary'").first(),
        env.CMS_DB.prepare("SELECT search_console_site,ga4_property_id,updated_at FROM cms_google_growth_config WHERE id='primary'").first()
      ]);
      return json({ configured: !!(clientId(env) && clientSecret(env) && tokenKey(env)), connected: !!conn, email: conn?.google_email || null, connectedAt: conn?.connected_at || null, searchConsoleSite: config?.search_console_site || '', ga4PropertyId: config?.ga4_property_id || '' });
    }
    if (path === 'config' && method === 'POST') {
      const data = await request.json();
      const site = String(data.searchConsoleSite || '').trim().slice(0, 500);
      const property = String(data.ga4PropertyId || '').trim().replace(/^properties\//, '').slice(0, 40);
      if (site && !/^(sc-domain:[A-Za-z0-9.-]+|https?:\/\/.+)$/i.test(site)) return json({ error: 'Format properti Search Console tidak valid. Gunakan sc-domain:domain.com atau URL prefix lengkap.' }, 400);
      if (property && !/^\d+$/.test(property)) return json({ error: 'GA4 Property ID harus berupa angka.' }, 400);
      await env.CMS_DB.prepare("UPDATE cms_google_growth_config SET search_console_site=?,ga4_property_id=?,updated_at=? WHERE id='primary'").bind(site, property, new Date().toISOString()).run();
      return json({ ok: true });
    }
    if (path === 'report' && method === 'GET') {
      const days = Math.max(7, Math.min(90, Number(url.searchParams.get('days')) || 30));
      const config = await env.CMS_DB.prepare("SELECT search_console_site,ga4_property_id FROM cms_google_growth_config WHERE id='primary'").first();
      if (!config?.search_console_site || !config?.ga4_property_id) return json({ error: 'Lengkapi properti Search Console dan GA4 di Pengaturan Growth sebelum sinkronisasi otomatis.' }, 400);
      const token = await getAccessToken(env);
      const result = { periodDays: days, searchConsole: null, analytics: null, youtube: null, warnings: [] };
      if (config.search_console_site) {
        try {
          const data = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
            startDate: dateDaysAgo(days + 3), endDate: dateDaysAgo(3), dimensions: ['date'], rowLimit: 90
          });
          const scRows = data.rows || [];
          const clicks = scRows.reduce((n, r) => n + Number(r.clicks || 0), 0);
          const impressions = scRows.reduce((n, r) => n + Number(r.impressions || 0), 0);
          const weightedPosition = scRows.reduce((n, r) => n + Number(r.position || 0) * Number(r.impressions || 0), 0);
          result.searchConsole = {
            rows: scRows, clicks, impressions,
            ctr: impressions ? clicks / impressions : 0,
            position: impressions ? weightedPosition / impressions : 0,
            queries: [], pages: []
          };
          try {
            const q = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
              startDate: dateDaysAgo(days + 3), endDate: dateDaysAgo(3), dimensions: ['query'], rowLimit: 10
            });
            result.searchConsole.queries = q.rows || [];
          } catch (e) { result.warnings.push('Search Console queries: ' + e.message); }
          try {
            const p = await googlePost('https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(config.search_console_site) + '/searchAnalytics/query', token, {
              startDate: dateDaysAgo(days + 3), endDate: dateDaysAgo(3), dimensions: ['page'], rowLimit: 10
            });
            result.searchConsole.pages = p.rows || [];
          } catch (e) { result.warnings.push('Search Console pages: ' + e.message); }
        } catch (e) { result.warnings.push('Search Console: ' + e.message); }
      }
      if (config.ga4_property_id) {
        try {
          const data = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
            dateRanges: [{ startDate: days + 'daysAgo', endDate: 'yesterday' }],
            metrics: [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }],
            dimensions: [{ name: 'date' }], metricAggregations: ['TOTAL'], limit: 90
          });
          const gaRows = data.rows || [];
          const metricNames = ['users','sessions','pageViews'];
          const totals = data.totals?.[0]?.metricValues;
          result.analytics = {
            rows: gaRows,
            // Never sum daily distinct users to estimate period-wide unique users.
            // Use Google's own aggregated totals only; daily rows remain chart-only.
            totals: totals?.length ? totals.map((x, i) => ({ metric: metricNames[i], value: Number(x.value || 0) })) : [],
            topPages: []
          };
          if (!totals?.length) result.warnings.push('GA4: Google tidak mengembalikan agregasi total; KPI periode disembunyikan agar tidak menampilkan penjumlahan pengguna harian yang keliru.');
          try {
            const pages = await googlePost('https://analyticsdata.googleapis.com/v1beta/properties/' + config.ga4_property_id + ':runReport', token, {
              dateRanges: [{ startDate: days + 'daysAgo', endDate: 'yesterday' }],
              metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }],
              dimensions: [{ name: 'pagePath' }],
              orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
              limit: 10
            });
            result.analytics.topPages = (pages.rows || []).map(row => ({
              page: row.dimensionValues?.[0]?.value || '/',
              views: Number(row.metricValues?.[0]?.value || 0),
              users: Number(row.metricValues?.[1]?.value || 0)
            }));
          } catch (e) { result.warnings.push('GA4 top pages: ' + e.message); }
        } catch (e) { result.warnings.push('GA4: ' + e.message); }
      }
      try {
        const params = new URLSearchParams({
          ids: 'channel==MINE',
          startDate: dateDaysAgo(days + 2),
          endDate: dateDaysAgo(2),
          metrics: 'views,estimatedMinutesWatched,likes,subscribersGained',
          dimensions: 'day,creatorContentType',
          sort: 'day',
          maxResults: '200'
        });
        const yt = await googleGet('https://youtubeanalytics.googleapis.com/v2/reports?' + params.toString(), token);
        const headers = (yt.columnHeaders || []).map(x => x.name);
        const rows = (yt.rows || []).map(row => Object.fromEntries(headers.map((key, index) => [key, row[index]])));
        const shorts = rows.filter(row => String(row.creatorContentType || '').toUpperCase() === 'SHORTS');
        const sum = key => shorts.reduce((total, row) => total + Number(row[key] || 0), 0);
        result.youtube = {
          rows: shorts,
          shortsViews: sum('views'),
          watchMinutes: sum('estimatedMinutesWatched'),
          likes: sum('likes'),
          subscribersGained: sum('subscribersGained'),
          contentType: 'SHORTS',
          startDate: dateDaysAgo(days + 2),
          endDate: dateDaysAgo(2)
        };
      } catch (e) {
        result.warnings.push('YouTube Analytics: ' + e.message);
      }
      const syncedAt = new Date().toISOString();
      // Persist the latest successful/partial Google API snapshot for audit and fallback.
      await env.CMS_DB.prepare(`INSERT INTO cms_google_growth_snapshots(id,period_days,report_json,synced_at)
        VALUES('latest',?,?,?) ON CONFLICT(id) DO UPDATE SET
        period_days=excluded.period_days,report_json=excluded.report_json,synced_at=excluded.synced_at`)
        .bind(days, JSON.stringify(result), syncedAt).run();
      return json({ ...result, syncedAt, syncMode: cronAuthorized ? 'scheduled' : 'dashboard' });
    }
    if (path === 'snapshot' && method === 'GET') {
      const row = await env.CMS_DB.prepare("SELECT period_days,report_json,synced_at FROM cms_google_growth_snapshots WHERE id='latest'").first();
      if (!row) return json({ available: false, message: 'Belum ada sinkronisasi Google.' });
      let report = {}; try { report = JSON.parse(row.report_json); } catch {}
      return json({ available: true, periodDays: row.period_days, syncedAt: row.synced_at, report });
    }
    return json({ error: 'Endpoint Google Growth tidak ditemukan.' }, 404);
  } catch (error) {
    console.error('VANNDIK Google Growth', error);
    return json({ error: error?.message || 'Integrasi Google Growth mengalami kesalahan.' }, 500);
  }
}