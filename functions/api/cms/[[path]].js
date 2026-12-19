import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { dispatchContentPush } from '../../_lib/push.js';

const COOKIE = 'vanndik_cms_session';
const TTL = 43200;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const uid = () => crypto.randomUUID();
const to64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const from64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const random = (n = 32) => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async value => to64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
const pbkdf = async (password, salt) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return to64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: from64(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
};
const equal = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0;
};
const body = async req => {
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > 1024 * 1024) throw new Error('Permintaan terlalu besar.');
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > 1024 * 1024) throw new Error('Permintaan terlalu besar.');
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Format JSON tidak valid.');
    return value;
  } catch {
    throw new Error('Format JSON tidak valid.');
  }
};
const cookie = req => (req.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
const setCookie = token => COOKIE + '=' + encodeURIComponent(token) + '; HttpOnly; Secure; SameSite=Lax; Path=/api/cms; Max-Age=' + TTL;
const clearCookie = COOKIE + '=; HttpOnly; Secure; SameSite=Lax; Path=/api/cms; Max-Age=0';
const originCheck = (req, env) => {
  const origin = req.headers.get('origin');
  if (origin === new URL(req.url).origin) return;
  const schedulerToken = env.AI_JOBS_CRON_TOKEN || env.VANNDIK_CRON_TOKEN;
  const path = new URL(req.url).pathname;
  const schedulerPath = path === '/api/cms/ai-room/daily-targets/process' || path === '/api/cms/ai-room/jobs/process';
  if (!origin && schedulerPath && schedulerToken && req.headers.get('authorization') === 'Bearer ' + schedulerToken) return;
  throw new Error('Origin tidak diizinkan.');
};
const audit = (env, admin, action, target = '', id = '', details = {}) => env.CMS_DB.prepare('INSERT INTO cms_audit_logs(id,admin_id,action,target_type,target_id,details) VALUES(?,?,?,?,?,?)').bind(uid(), admin?.id || null, action, target, id, JSON.stringify(details)).run();
const session = async (admin, env) => {
  const token = random(32);
  await env.CMS_DB.prepare('INSERT INTO cms_sessions(id,admin_id,token_hash,expires_at) VALUES(?,?,?,?)').bind(uid(), admin.id, await sha(token), new Date(Date.now() + TTL * 1000).toISOString()).run();
  return token;
};
const currentAdmin = async (req, env) => {
  const raw = cookie(req); if (!raw) return null;
  let token; try { token = decodeURIComponent(raw); } catch { return null; }
  return await env.CMS_DB.prepare('SELECT a.id,a.email,a.display_name,a.role FROM cms_sessions s JOIN cms_admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.active=1').bind(await sha(token), new Date().toISOString()).first();
};
const saveChallenge = async (env, challenge, email, purpose) => {
  const now = new Date().toISOString();
  await env.CMS_DB.prepare('DELETE FROM cms_challenges WHERE expires_at<? OR (email=? AND purpose=?)').bind(now, email, purpose).run();
  await env.CMS_DB.prepare('INSERT INTO cms_challenges(id,challenge,email,purpose,expires_at) VALUES(?,?,?,?,?)').bind(uid(), challenge, email, purpose, new Date(Date.now() + 300000).toISOString()).run();
};
async function ensureAuthThrottle(env) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_auth_throttle (id TEXT PRIMARY KEY, ip_hash TEXT NOT NULL, email_hash TEXT NOT NULL, event_type TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare('CREATE INDEX IF NOT EXISTS idx_cms_auth_throttle_ip_time ON cms_auth_throttle(ip_hash,event_type,created_at)').run();
  await env.CMS_DB.prepare('CREATE INDEX IF NOT EXISTS idx_cms_auth_throttle_email_time ON cms_auth_throttle(ip_hash,email_hash,event_type,created_at)').run();
}
async function recordAuthEvent(env, ipHash, emailHash, eventType) {
  await env.CMS_DB.prepare('INSERT INTO cms_auth_throttle(id,ip_hash,email_hash,event_type,created_at) VALUES(?,?,?,?,?)').bind(uid(),ipHash,emailHash,eventType,new Date().toISOString()).run();
}
const getChallenge = (env, email, purpose) => env.CMS_DB.prepare('SELECT id,challenge FROM cms_challenges WHERE email=? AND purpose=? AND expires_at>? ORDER BY rowid DESC LIMIT 1').bind(email, purpose, new Date().toISOString()).first();
const clean = data => ({
  type: String(data.type || ''), title: String(data.title || '').trim().slice(0,180),
  slug: String(data.slug || data.title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90),
  excerpt: String(data.excerpt || '').slice(0,600), body: String(data.body || '').slice(0,100000),
  image_url: String(data.image_url || '').slice(0,2000), category: String(data.category || '').slice(0,80),
  image_rights_confirmed: [true,1,'1','true','on'].includes(data.image_rights_confirmed) ? 1 : 0,
  policy_review_confirmed: [true,1,'1','true','on'].includes(data.policy_review_confirmed) ? 1 : 0,
  image_credit: String(data.image_credit || '').trim().slice(0,300),
  image_license_url: String(data.image_license_url || '').trim().slice(0,2000),
  tags: JSON.stringify(Array.isArray(data.tags) ? data.tags.slice(0,20).map(x => String(x).slice(0,40)) : []),
  status: ['draft','published','scheduled','archived'].includes(data.status) ? data.status : 'draft',
  affiliate_url: String(data.affiliate_url || '').slice(0,2000), target_url: String(data.target_url || '').slice(0,2000),
  price: String(data.price || '').slice(0,80), featured: data.featured ? 1 : 0,
  sort_order: Math.max(0, Math.min(99999, Number(data.sort_order) || 0)), published_at: data.published_at ? String(data.published_at).slice(0,40) : null
});
const types = ['article','news','product','game','app'];
const seoClean = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/[#*_>~]/g, ' ').replace(/\s+/g, ' ').trim();
const seoLabelClean = value => seoClean(value).replace(/^(?:judul|seo title|meta title|meta description|seo description|deskripsi meta|kata kunci|seo keywords)\s*:\s*/i, '').trim();

function editorialDiscovery(data) {
  const stop = new Set('yang dan atau untuk dari pada dengan dalam ini itu ke di oleh akan bisa juga lebih sangat agar saat jika karena sebuah para sebagai terhadap setelah sebelum hingga sampai bahwa adalah menjadi tidak ada ketika the and for with from into this that your you are was were have has had not but all can will should their they them our its who what where when how'.split(' '));
  const rank = fields => {
    const scores = new Map();
    const add = (phrase, score) => {
      const key = String(phrase || '').toLocaleLowerCase('id-ID').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
      if (!key || key.length < 3 || key.length > 48 || key.split(' ').some(w => stop.has(w))) return;
      scores.set(key, (scores.get(key) || 0) + score);
    };
    for (const [raw, weight] of fields) {
      const text = seoClean(raw);
      const words = text.toLocaleLowerCase('id-ID').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      for (const word of words) if (word.length > 2 && !stop.has(word)) add(word, weight);
      for (let i = 0; i < words.length; i++) {
        if (words[i].length <= 2 || stop.has(words[i])) continue;
        if (i + 1 < words.length && words[i + 1].length > 2 && !stop.has(words[i + 1])) add(words[i] + ' ' + words[i + 1], weight * 1.8);
        if (i + 2 < words.length && words[i + 1].length > 2 && words[i + 2].length > 2 && !stop.has(words[i + 1]) && !stop.has(words[i + 2])) add(words[i] + ' ' + words[i + 1] + ' ' + words[i + 2], weight * 1.35);
      }
      for (const match of String(raw || '').matchAll(/\b[\p{Lu}][\p{L}0-9]+(?:[’'-][\p{L}]+)?(?:\s+[\p{Lu}][\p{L}0-9]+){1,2}/gu)) add(match[0], weight * 2.4);
    }
    return [...scores.entries()].sort((a,b) => b[1] - a[1] || b[0].length - a[0].length).map(([word]) => word);
  };
  const tagFields = [[data.title, 7], [data.category, 5], [data.excerpt, 4]];
  const tagRanked = rank(tagFields);
  const keywordRanked = rank([...tagFields, [seoClean(data.body).slice(0, 5000), 1]]);
  let existing = [];
  try { existing = Array.isArray(data.tags) ? data.tags : JSON.parse(data.tags || '[]'); } catch { existing = String(data.tags || '').split(/[,;|]/); }
  const isFootball = /\b(?:sepak bola|football|futsal|persib|messi|ronaldo|al-nassr|manchester united|acl two)\b/i.test([data.title, data.category].join(' '));
  const cleanExisting = existing.map(x => String(x).trim()).filter(Boolean)
    .filter(x => isFootball || !/^(?:sepak bola(?: internasional)?|bola internasional|football)$/i.test(x));
  const tags = [...new Map([...cleanExisting, ...tagRanked].map(x => [x.toLocaleLowerCase('id-ID'), x])).values()].slice(0, 12);
  const supplied = String(data.seo_keywords || '').split(/[,;|]/).map(x => x.trim()).filter(Boolean);
  const keywords = [...new Map([...supplied, ...keywordRanked].map(x => [x.toLocaleLowerCase('id-ID'), x])).values()].slice(0, 12);
  return { tags, keywords };
}
function makeSeo(data) {
  const title = seoClean(data.title).slice(0, 180);
  let description = seoLabelClean(data.seo_description || data.excerpt || data.body);
  if (description.length < 70) description = seoClean(title + '. ' + (data.body || data.category || 'Informasi pilihan dari VANNDIK.'));
  if (description.length < 70) description = title + ' — Temukan informasi, detail, dan rekomendasi selengkapnya di VANNDIK.';
  if (description.length > 160) description = description.slice(0, 157).replace(/\s+\S*$/, '') + '…';
  const discovery = editorialDiscovery(data);
  const keywords = discovery.keywords;
  let seoTitle = seoLabelClean(data.seo_title || title);
  if (seoTitle.length > 60) seoTitle = seoTitle.slice(0, 60).replace(/\s+\S*$/, '').trim() || seoTitle.slice(0, 60);
  if (seoTitle.length < 30) seoTitle = title.slice(0, 60).replace(/\s+\S*$/, '').trim() || title.slice(0, 60);
  const checks = { title: seoTitle.length >= 30 && seoTitle.length <= 60, description: description.length >= 70 && description.length <= 160, keywordInTitle: keywords.some(k => seoTitle.toLowerCase().includes(k)), keywordInDescription: keywords.some(k => description.toLowerCase().includes(k)), body: seoClean(data.body).split(' ').filter(Boolean).length >= 300, image: !!data.image_url, category: !!data.category };
  const score = Math.round(Object.values(checks).filter(Boolean).length / Object.keys(checks).length * 100);
  const slug = String(data.slug || '').trim();
  const canonicalPath = slug ? ({
    news: '/konten/' + encodeURIComponent(slug) + '/',
    article: '/konten/' + encodeURIComponent(slug) + '/',
    product: '/produk/' + encodeURIComponent(slug) + '/',
    game: '/game/' + encodeURIComponent(slug) + '/',
    app: '/aplikasi/' + encodeURIComponent(slug) + '/'
  }[data.type] || '') : '';
  let canonicalUrl = String(data.canonical_url || (canonicalPath ? new URL(canonicalPath, 'https://vanndik.pages.dev').href : '')).slice(0, 500);
  // News and articles always use one clean, unique URL. Never publish legacy query-string canonicals.
  if (['news', 'article'].includes(data.type) && canonicalPath) {
    canonicalUrl = new URL(canonicalPath, 'https://vanndik.pages.dev').href;
  } else if (canonicalPath && /[?&]slug=/i.test(canonicalUrl)) {
    canonicalUrl = new URL(canonicalPath, 'https://vanndik.pages.dev').href;
  }
  return { seo_title: seoTitle, seo_description: description, seo_keywords: (discovery.keywords.join(', ')).slice(0, 500), canonical_url: canonicalUrl, og_image: String(data.og_image || data.image_url || '').slice(0, 2000), seo_score: score, seo_checks: JSON.stringify(checks) };
}
async function ensureSeoTable(env) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_content_seo (content_id TEXT PRIMARY KEY, seo_title TEXT NOT NULL DEFAULT '', seo_description TEXT NOT NULL DEFAULT '', seo_keywords TEXT NOT NULL DEFAULT '', canonical_url TEXT NOT NULL DEFAULT '', og_image TEXT NOT NULL DEFAULT '', seo_score INTEGER NOT NULL DEFAULT 0, seo_checks TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  const columns=await env.CMS_DB.prepare('PRAGMA table_info(cms_content)').all();
  const names=new Set((columns.results||[]).map(column=>column.name));
  if(!names.has('image_rights_confirmed'))await env.CMS_DB.prepare("ALTER TABLE cms_content ADD COLUMN image_rights_confirmed INTEGER NOT NULL DEFAULT 0").run();
  if(!names.has('policy_review_confirmed'))await env.CMS_DB.prepare("ALTER TABLE cms_content ADD COLUMN policy_review_confirmed INTEGER NOT NULL DEFAULT 0").run();
  if(!names.has('image_credit'))await env.CMS_DB.prepare("ALTER TABLE cms_content ADD COLUMN image_credit TEXT NOT NULL DEFAULT ''").run();
  if(!names.has('image_license_url'))await env.CMS_DB.prepare("ALTER TABLE cms_content ADD COLUMN image_license_url TEXT NOT NULL DEFAULT ''").run();
}
async function ensureProductAiTable(env) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_product_ai_work (product_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending', result_json TEXT NOT NULL DEFAULT '{}', model TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_daily_usage (day TEXT PRIMARY KEY, jobs INTEGER NOT NULL DEFAULT 0)").run();
}

async function ensureDigitalCatalogTable(env) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_digital_catalog_meta (content_id TEXT PRIMARY KEY, source_mode TEXT NOT NULL DEFAULT 'external', repository_url TEXT NOT NULL DEFAULT '', deployment_url TEXT NOT NULL DEFAULT '', developer_name TEXT NOT NULL DEFAULT '', permission_status TEXT NOT NULL DEFAULT 'not_required', permission_url TEXT NOT NULL DEFAULT '', commission_model TEXT NOT NULL DEFAULT 'none', display_mode TEXT NOT NULL DEFAULT 'external', cta_label TEXT NOT NULL DEFAULT 'Mainkan', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_cms_digital_catalog_repository ON cms_digital_catalog_meta(repository_url) WHERE repository_url <> ''").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_digital_ai_analysis (content_id TEXT PRIMARY KEY, analysis_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
}
function cleanDigitalMeta(data, item) {
  const sourceMode=['own','affiliate','external'].includes(data.source_mode)?data.source_mode:(item.affiliate_url?'affiliate':'external');
  let repositoryUrl=String(data.github_repo_url||'').trim().slice(0,500);
  if(repositoryUrl){
    let parsed;try{parsed=new URL(repositoryUrl);}catch{throw new Error('URL repository GitHub tidak valid.');}
    const parts=parsed.pathname.split('/').filter(Boolean);
    if(parsed.protocol!=='https:'||parsed.hostname!=='github.com'||parts.length!==2)throw new Error('Masukkan URL repository GitHub dalam format https://github.com/owner/repository.');
    repositoryUrl='https://github.com/'+parts[0]+'/'+parts[1].replace(/\.git$/i,'');
  }
  const deploymentUrl=String(data.deployment_url||'').trim().slice(0,2000);
  const permissionUrl=String(data.permission_url||'').trim().slice(0,2000);
  if(deploymentUrl&&(!safeUrl(deploymentUrl)||new URL(deploymentUrl).protocol!=='https:'))throw new Error('Live Deployment URL harus menggunakan HTTPS.');
  if(permissionUrl&&!safeUrl(permissionUrl))throw new Error('URL izin tidak valid.');
  if(sourceMode==='own'&&!repositoryUrl)throw new Error('Repository GitHub wajib diisi untuk produk milik VANNDIK.');
  if(sourceMode==='own'&&!deploymentUrl)throw new Error('Live Deployment URL atau GitHub Releases URL wajib diisi agar pengunjung dapat membuka atau mengunduh produk.');
  if(sourceMode==='affiliate'&&(!item.affiliate_url||!item.target_url))throw new Error('Affiliate Tracking URL dan Link tujuan asli wajib diisi.');
  for(const value of [item.affiliate_url,item.target_url])if(value&&new URL(value).protocol!=='https:')throw new Error('Link tujuan Game/Aplikasi harus menggunakan HTTPS.');
  if(sourceMode==='external'&&!item.target_url)throw new Error('URL game atau aplikasi eksternal wajib diisi.');
  const permissionStatus=['owned','affiliate_program','approved','pending','not_required'].includes(data.permission_status)?data.permission_status:(sourceMode==='own'?'owned':sourceMode==='affiliate'?'affiliate_program':'not_required');
  const commissionModel=['none','cpi','cpa','cps','cpc','engagement'].includes(data.commission_model)?data.commission_model:'none';
  if(sourceMode==='affiliate'&&commissionModel==='none')throw new Error('Pilih model komisi affiliate.');
  return {
    source_mode:sourceMode,repository_url:repositoryUrl,deployment_url:deploymentUrl,
    developer_name:String(data.developer_name||'').trim().slice(0,120),permission_status,
    permission_url:permissionUrl,commission_model:sourceMode==='affiliate'?commissionModel:'none',
    display_mode:data.display_mode==='embed'?'embed':'external',
    cta_label:['Mainkan','Download','Install','Lihat detail'].includes(data.cta_label)?data.cta_label:'Mainkan'
  };
}
async function assertDigitalRepositoryAvailable(env, contentId, meta) {
  if(!meta?.repository_url)return;
  const duplicate=await env.CMS_DB.prepare('SELECT content_id FROM cms_digital_catalog_meta WHERE repository_url=? AND content_id<>? LIMIT 1').bind(meta.repository_url,contentId).first();
  if(duplicate)throw new Error('Repository GitHub ini sudah ditautkan ke produk lain. Satu repository hanya boleh digunakan oleh satu game atau aplikasi.');
}


async function collectDigitalRepositoryResearch(repositoryUrl,type) {
  const parsed=new URL(repositoryUrl),parts=parsed.pathname.split('/').filter(Boolean);
  const owner=parts[0],repo=parts[1].replace(/\.git$/i,'');
  const headers={'accept':'application/vnd.github+json','user-agent':'VANNDIK-CMS-AI-Research','x-github-api-version':'2022-11-28'};
  const response=await fetch('https://api.github.com/repos/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo),{headers});
  if(!response.ok)throw new Error(response.status===404?'Repository tidak ditemukan atau private. Gunakan repository publik.':'GitHub gagal membaca repository (HTTP '+response.status+').');
  const info=await response.json();
  if(info.archived)throw new Error('Repository diarsipkan dan tidak dapat diimpor.');
  const treeResponse=await fetch('https://api.github.com/repos/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo)+'/git/trees/'+encodeURIComponent(info.default_branch)+'?recursive=1',{headers});
  if(!treeResponse.ok)throw new Error('Struktur file repository tidak dapat dibaca (HTTP '+treeResponse.status+').');
  const tree=await treeResponse.json();
  const files=(tree.tree||[]).filter(x=>x.type==='blob').map(x=>x.path);
  if(tree.truncated)throw new Error('Repository terlalu besar untuk dipetakan melalui GitHub API gratis.');
  const priority=files.filter(path=>/^(README(?:\.[^/]*)?|readme(?:\.[^/]*)?|package\.json|index\.html|manifest\.json|public\/manifest\.json|src\/manifest\.json|vite\.config\.[^/]+|astro\.config\.[^/]+|next\.config\.[^/]+)$/i.test(path));
  const useful=files.filter(path=>/\.(html|md|json|js|jsx|ts|tsx|css|toml|yml|yaml)$/i.test(path)&&!/(node_modules|vendor|dist|build|coverage|\.git)\//i.test(path));
  const selected=[...new Set([...priority,...useful.slice(0,18)])].slice(0,22);
  const snippets=await Promise.all(selected.map(async path=>{
    try{
      const rawUrl='https://raw.githubusercontent.com/'+info.full_name+'/'+encodeURIComponent(info.default_branch)+'/'+path.split('/').map(encodeURIComponent).join('/');
      const r=await fetch(rawUrl,{headers:{'user-agent':'VANNDIK-CMS-AI-Research'},signal:AbortSignal.timeout(9000)});
      if(!r.ok)return null;
      return {path,content:(await r.text()).slice(0,6500)};
    }catch{return null;}
  }));
  const imagePaths=files.filter(path=>/\.(png|jpe?g|webp|avif)$/i.test(path)&&/(cover|thumbnail|banner|logo|screenshot|preview|social|og)/i.test(path)).slice(0,5);
  const verification=await verifyDigitalGitHubRepository(repositoryUrl,type);
  return {info:{name:info.name,full_name:info.full_name,description:info.description||'',homepage:info.homepage||'',language:info.language||'',topics:info.topics||[],license:info.license?.spdx_id||'',stars:info.stargazers_count||0,forks:info.forks_count||0,created_at:info.created_at,pushed_at:info.pushed_at,default_branch:info.default_branch,html_url:info.html_url,owner:info.owner?.login||owner},files:files.slice(0,500),selected_files:snippets.filter(Boolean),image_paths:imagePaths,verification};
}
function parseDigitalAiJson(raw) {
  const text=String(raw||'').trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
  const start=text.indexOf('{'),end=text.lastIndexOf('}');
  if(start<0||end<=start)throw new Error('AI tidak menghasilkan format analisis yang dapat dibaca.');
  return JSON.parse(text.slice(start,end+1));
}
async function generateDigitalProductResearch(env,research,type) {
  const prompt=[
    'Anda tim Research, Product Strategy, SEO, dan Monetization VANNDIK. Analisis repository secara faktual. Jangan mengarang fitur, rating, keamanan, harga, pengguna, trafik, popularitas, pendapatan, atau bukti pasar.',
    'Gunakan bahasa Indonesia profesional. Tentukan fitur hanya dari kode/file. Jangan mengubah jenis produk yang diminta.',
    'Keluarkan JSON valid saja: title, slug, excerpt, body, category, tags (array), developer_name, seo_title, seo_description, seo_keywords (string), cta_label (Mainkan/Download/Install/Lihat detail), build_command, output_directory, framework, platform, features (array), evidence (array path+fakta), risks (array), seo_opportunities (array), monetization (array berisi channel,rationale,prerequisites,confidence), market_validation, image_path.',
    'Body deskripsi publik 250-450 kata, HTML sederhana. Jangan masukkan catatan internal monetisasi ke body. SEO title ideal 45-60 karakter, meta description 120-160 karakter. Tags maksimal 12.',
    'Build command dan output directory harus disimpulkan dari package.json/config/struktur file. Jika tidak jelas, build_command kosong. Monetisasi adalah peluang yang harus diverifikasi; jelaskan syarat iklan, affiliate resmi, sponsor/donasi/premium. Jangan buat link tracking atau menjanjikan komisi.',
    'image_path hanya boleh dipilih dari image_paths. Data repository: '+JSON.stringify(research.info),
    'Daftar file: '+JSON.stringify(research.files),
    'Isi file terpilih: '+JSON.stringify(research.selected_files),
    'Kandidat gambar: '+JSON.stringify(research.image_paths),
    'Jenis katalog: '+type
  ].join('\n\n');
  let raw='',model='',provider='';
  if(env.GEMINI_API_KEY&&String(env.GEMINI_FREE_ONLY||'').toLowerCase()==='true'){
    try{
      const generated=await callGemini(env,'Keluarkan JSON valid saja. Tanpa markdown.',[{role:'user',content:prompt}],modelForProvider(env,'gemini',{tier:'work'},'seo'),2600);
      raw=generated.raw;model=generated.model;provider=generated.provider;
    }catch(error){raw='';}
  }
  if(!raw&&env.AI&&typeof env.AI.run==='function'){
    const chosen=modelForProvider(env,'cloudflare_ai',{tier:'work'},'team')||'@cf/google/gemma-4-26b-a4b-it';
    const generated=await env.AI.run(chosen,{messages:[{role:'system',content:'Keluarkan JSON valid saja. Tanpa markdown.'},{role:'user',content:prompt}],max_tokens:5000,temperature:0.2,chat_template_kwargs:{enable_thinking:false}});
    raw=String(generated.response||generated.output_text||(generated.choices&&generated.choices[0]&&generated.choices[0].message&&generated.choices[0].message.content)||'');
    model=chosen;provider='cloudflare_ai';
  }
  if(!raw)throw new Error('Provider AI gratis belum tersedia. Periksa Gemini atau binding Workers AI.');
  const data=parseDigitalAiJson(raw);
  const title=String(data.title||research.info.name||'Produk digital').trim().slice(0,180);
  const slug=String(data.slug||title).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90);
  const tags=Array.isArray(data.tags)?data.tags.slice(0,12).map(x=>String(x).trim().slice(0,40)).filter(Boolean):[];
  const bodyText=String(data.body||'').slice(0,30000);
  if(title.length<2||String(data.excerpt||'').trim().length<30||bodyText.replace(/<[^>]*>/g,' ').trim().length<100)throw new Error('Hasil AI belum cukup lengkap untuk membuat draft. Coba ulangi analisis.');
  const imagePath=research.image_paths.includes(String(data.image_path||''))?String(data.image_path):'';
  const imageUrl=imagePath?'https://raw.githubusercontent.com/'+research.info.full_name+'/'+encodeURIComponent(research.info.default_branch)+'/'+imagePath.split('/').map(encodeURIComponent).join('/'):'';
  return {
    item:{title,slug,excerpt:String(data.excerpt).slice(0,600),body:bodyText,category:String(data.category||(type==='game'?'Game':'Aplikasi')).slice(0,80),tags,developer_name:String(data.developer_name||research.info.owner).slice(0,120),image_url:imageUrl,cta_label:['Mainkan','Download','Install','Lihat detail'].includes(data.cta_label)?data.cta_label:(type==='game'?'Mainkan':'Install')},
    seo:{seo_title:String(data.seo_title||title).slice(0,70),seo_description:String(data.seo_description||data.excerpt).slice(0,160),seo_keywords:String(data.seo_keywords||tags.join(', ')).slice(0,500)},
    report:{framework:String(data.framework||research.info.language||'Belum terdeteksi').slice(0,100),platform:String(data.platform||'Perlu verifikasi').slice(0,200),features:Array.isArray(data.features)?data.features.slice(0,12):[],evidence:Array.isArray(data.evidence)?data.evidence.slice(0,12):[],risks:Array.isArray(data.risks)?data.risks.slice(0,12):[],seo_opportunities:Array.isArray(data.seo_opportunities)?data.seo_opportunities.slice(0,12):[],monetization:Array.isArray(data.monetization)?data.monetization.slice(0,8):[],market_validation:String(data.market_validation||'Belum diverifikasi dengan data pasar eksternal').slice(0,400),build_command:String(data.build_command||'').slice(0,300),output_directory:String(data.output_directory||'dist').slice(0,200),image_path:imagePath,model,provider,repository_info:research.info}
  };
}

async function fetchDigitalGitHubFallback(owner,repo) {
  const pageUrl='https://github.com/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo);
  const page=await fetch(pageUrl,{headers:{'accept':'text/html','user-agent':'VANNDIK-CMS-DigitalCatalog'}});
  if(page.status===404)throw new Error('Repository tidak ditemukan atau bersifat private.');
  if(!page.ok)throw new Error('GitHub sedang membatasi akses web repository (HTTP '+page.status+').');
  const html=await page.text();
  const meta=(name)=>{
    const tags=html.match(/<meta\b[^>]*>/gi)||[];
    const tag=tags.find(value=>value.includes('name="'+name+'"')||value.includes("name='"+name+"'")||value.includes('property="'+name+'"')||value.includes("property='"+name+"'"));
    return (tag?.match(/content=["']([^"']+)["']/i)||[])[1]||'';
  };
  const defaultBranch=(html.match(/"defaultBranch"\s*:\s*"([^"]+)"/)||[])[1]||meta('octolytics-dimension-repository_default_branch');
  const repositoryId=meta('octolytics-dimension-repository_id');
  const ownerId=meta('octolytics-dimension-user_id');
  if(!defaultBranch||!repositoryId)throw new Error('Repository ditemukan, tetapi metadata branch/ID tidak dapat dibaca dari halaman GitHub. Coba lagi nanti.');
  return {repository:owner+'/'+repo,html_url:pageUrl,repository_id:String(repositoryId),owner_id:String(ownerId||''),owner,repo_name:repo,default_branch:defaultBranch,private:false,pushed_at:null,archived:/["']isArchived["']\s*:\s*true/i.test(html)};
}
async function fetchDigitalGitHubTreeFallback(owner,repo,branch) {
  const endpoint='https://data.jsdelivr.com/v1/packages/gh/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo)+'@'+encodeURIComponent(branch)+'?structure=flat';
  const response=await fetch(endpoint,{headers:{'accept':'application/json','user-agent':'VANNDIK-CMS-DigitalCatalog (+https://vanndik.pages.dev)'},signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error(response.status===403?'Repository terlalu besar untuk pemetaan fallback gratis jsDelivr (batas layanan).':'Layanan metadata cadangan tidak dapat membaca struktur repository (HTTP '+response.status+').');
  const data=await response.json();
  const paths=[];
  const walk=(items,prefix='')=>{
    for(const item of Array.isArray(items)?items:[]){
      if(!item||typeof item!=='object')continue;
      const name=String(item.name||'').replace(/^\/+|\/+$/g,'');
      const path=name.includes('/')?name:(prefix?prefix+'/'+name:name);
      if(Array.isArray(item.files)){walk(item.files,path);continue;}
      if(item.type==='directory')continue;
      if(path)paths.push(path);
    }
  };
  walk(data.files||[]);
  if(!paths.length)throw new Error('Metadata cadangan tidak mengembalikan daftar file repository.');
  return paths;
}
async function verifyDigitalGitHubRepository(repositoryUrl,type) {
  let parsed;try{parsed=new URL(repositoryUrl);}catch{throw new Error('URL repository GitHub tidak valid.');}
  const parts=parsed.pathname.split('/').filter(Boolean);
  if(parsed.protocol!=='https:'||parsed.hostname!=='github.com'||parts.length!==2)throw new Error('Gunakan URL https://github.com/owner/repository.');
  const owner=parts[0],repo=parts[1].replace(/\.git$/i,'');
  const headers={'accept':'application/vnd.github+json','user-agent':'VANNDIK-CMS-DigitalCatalog','x-github-api-version':'2022-11-28'};
  const response=await fetch('https://api.github.com/repos/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo),{headers});
  let info,verificationSource='github_api';
  if(response.status===403||response.status===429){
    info=await fetchDigitalGitHubFallback(owner,repo);
    verificationSource='github_web_fallback';
  }else{
    if(response.status===404)throw new Error('Repository tidak ditemukan atau bersifat private. Tahap ini hanya dapat memverifikasi repository publik.');
    if(!response.ok)throw new Error('GitHub gagal memverifikasi repository (HTTP '+response.status+').');
    info=await response.json();
  }
  if(info.archived)throw new Error('Repository ini diarsipkan dan tidak dapat dipublikasikan sebagai produk aktif.');
  const result={repository:info.full_name||info.repository,html_url:info.html_url,repository_id:String(info.id||info.repository_id),owner_id:String(info.owner?.id||info.owner_id||''),owner:info.owner?.login||info.owner||owner,repo_name:info.name||info.repo_name||repo,default_branch:info.default_branch,private:!!info.private,pushed_at:info.pushed_at||null,levels:[],level_structure_valid:true,warnings:[],verification_source:verificationSource};
  if(!result.repository_id||!result.default_branch)throw new Error('GitHub tidak memberikan metadata repository yang cukup untuk verifikasi. Coba lagi nanti.');
  if(type==='game'){
    let paths=[],treeTruncated=false;
    if(verificationSource==='github_api'){
      const treeResponse=await fetch('https://api.github.com/repos/'+encodeURIComponent(owner)+'/'+encodeURIComponent(repo)+'/git/trees/'+encodeURIComponent(info.default_branch)+'?recursive=1',{headers});
      if(treeResponse.status===403||treeResponse.status===429){
        paths=await fetchDigitalGitHubTreeFallback(owner,repo,info.default_branch);
        result.verification_source='jsdelivr_tree_fallback';
      }else{
        if(!treeResponse.ok)throw new Error('Struktur folder repository tidak dapat diperiksa (HTTP '+treeResponse.status+').');
        const tree=await treeResponse.json();paths=(tree.tree||[]).filter(x=>x.type==='blob').map(x=>x.path);treeTruncated=!!tree.truncated;
      }
    }else{
      paths=await fetchDigitalGitHubTreeFallback(owner,repo,info.default_branch);
      result.verification_source='jsdelivr_tree_fallback';
    }
    const levelFiles=paths.filter(path=>path.startsWith('levels/'));
    const rootFiles=levelFiles.filter(path=>!/^levels\/level-\d{2,}\/[^/]+/.test(path));
    const folders=[...new Set(levelFiles.map(path=>{const m=path.match(/^(levels\/level-\d{2,})\//);return m?m[1]:''}).filter(Boolean))].sort();
    const missingCore=folders.filter(folder=>!paths.some(path=>path.startsWith(folder+'/')&&/(^|\/)(index\.html|index\.(js|ts)|main\.(js|ts)|config\.json|manifest\.json)$/i.test(path)));
    result.levels=folders.map(folder=>folder.split('/')[1]);
    result.level_structure_valid=folders.length>0&&rootFiles.length===0&&missingCore.length===0&&!treeTruncated;
    if(!folders.length)result.warnings.push('Folder levels/level-01/ belum ditemukan.');
    if(rootFiles.length)result.warnings.push('Ada file langsung di dalam levels/. Pindahkan setiap level ke folder masing-masing.');
    if(missingCore.length)result.warnings.push('Level berikut belum memiliki index.html, index.js, main.js, config.json, atau manifest.json: '+missingCore.map(x=>x.split('/')[1]).join(', '));
    if(treeTruncated)result.warnings.push('GitHub memotong daftar file; struktur belum dapat diverifikasi penuh.');
    if(!result.level_structure_valid)throw new Error('Struktur level belum sesuai aturan VANNDIK. '+result.warnings.join(' '));
  }
  return result;
}
async function verifyDigitalGitHubRepositoryCached(env,repositoryUrl,type) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_digital_repo_verification_cache (repository_url TEXT NOT NULL, product_type TEXT NOT NULL, result_json TEXT NOT NULL, checked_at TEXT NOT NULL, PRIMARY KEY(repository_url,product_type))").run();
  const cached=await env.CMS_DB.prepare('SELECT result_json,checked_at FROM cms_digital_repo_verification_cache WHERE repository_url=? AND product_type=?').bind(repositoryUrl,type).first();
  const age=cached?.checked_at?Date.now()-Date.parse(cached.checked_at):Infinity;
  if(cached&&Number.isFinite(age)&&age>=0&&age<5*60*1000){
    try{return {...JSON.parse(cached.result_json),verification_source:'cache',cache_age_seconds:Math.floor(age/1000)};}catch{}
  }
  try{
    const result=await verifyDigitalGitHubRepository(repositoryUrl,type);
    await env.CMS_DB.prepare("INSERT INTO cms_digital_repo_verification_cache(repository_url,product_type,result_json,checked_at) VALUES(?,?,?,?) ON CONFLICT(repository_url,product_type) DO UPDATE SET result_json=excluded.result_json,checked_at=excluded.checked_at").bind(repositoryUrl,type,JSON.stringify(result),new Date().toISOString()).run();
    return result;
  }catch(error){
    if(cached&&Number.isFinite(age)&&age>=0&&age<24*60*60*1000){
      try{const previous=JSON.parse(cached.result_json);return {...previous,verification_source:'stale_cache',cache_age_seconds:Math.floor(age/1000),warnings:[...(previous.warnings||[]),'GitHub sedang membatasi permintaan; menggunakan hasil verifikasi tersimpan yang masih berumur kurang dari 24 jam.']};}catch{}
    }
    throw error;
  }
}

async function saveDigitalMeta(env, contentId, meta) {
  if(!meta)return;
  await env.CMS_DB.prepare("INSERT INTO cms_digital_catalog_meta(content_id,source_mode,repository_url,deployment_url,developer_name,permission_status,permission_url,commission_model,display_mode,cta_label,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(content_id) DO UPDATE SET source_mode=excluded.source_mode,repository_url=excluded.repository_url,deployment_url=excluded.deployment_url,developer_name=excluded.developer_name,permission_status=excluded.permission_status,permission_url=excluded.permission_url,commission_model=excluded.commission_model,display_mode=excluded.display_mode,cta_label=excluded.cta_label,updated_at=CURRENT_TIMESTAMP")
    .bind(contentId,meta.source_mode,meta.repository_url,meta.deployment_url,meta.developer_name,meta.permission_status,meta.permission_url,meta.commission_model,meta.display_mode,meta.cta_label).run();
}

async function saveSeo(env, id, seo) { await env.CMS_DB.prepare("INSERT INTO cms_content_seo(content_id,seo_title,seo_description,seo_keywords,canonical_url,og_image,seo_score,seo_checks,updated_at) VALUES(?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(content_id) DO UPDATE SET seo_title=excluded.seo_title,seo_description=excluded.seo_description,seo_keywords=excluded.seo_keywords,canonical_url=excluded.canonical_url,og_image=excluded.og_image,seo_score=excluded.seo_score,seo_checks=excluded.seo_checks,updated_at=CURRENT_TIMESTAMP").bind(id,seo.seo_title,seo.seo_description,seo.seo_keywords,seo.canonical_url,seo.og_image,seo.seo_score,seo.seo_checks).run(); }

const MARKETPLACE_HOSTS=['shopee.co.id','shopee.com','shope.ee','shp.ee','tiktok.com','vt.tiktok.com','vm.tiktok.com','tokopedia.com','tokopedia.link','lazada.co.id','lazada.com','blibli.com','amazon.com','amazon.co.uk','amazon.co.jp','amazon.de','amzn.to','aliexpress.com','aliexpress.us','temu.com','ebay.com','ebay.to','walmart.com','jd.com','taobao.com','tmall.com','zalora.co.id','zalora.com','bit.ly','tinyurl.com'];
const hostAllowed=host=>MARKETPLACE_HOSTS.some(domain=>host===domain||host.endsWith('.'+domain));
function validateProductUrl(value){
  let url;try{url=new URL(String(value||'').trim());}catch{throw new Error('Format link tidak valid. Tempel URL lengkap yang diawali https://.');}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||!hostAllowed(url.hostname.toLowerCase()))throw new Error('Domain belum didukung. Gunakan link marketplace seperti Shopee, TikTok Shop, Tokopedia, Lazada, atau Amazon.');
  if(url.port&&!['80','443'].includes(url.port))throw new Error('Port URL tidak diizinkan.');
  url.hash='';return url;
}
async function fetchMarketplaceHtml(startUrl){
  let current=startUrl;
  for(let hop=0;hop<=5;hop++){
    validateProductUrl(current.href);
    // Keep the same deadline active while streaming the response body, not only until headers arrive.
    const signal=AbortSignal.timeout(12000);let response;
    try{response=await fetch(current.href,{method:'GET',redirect:'manual',signal,headers:{'accept':'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5','accept-language':'id-ID,id;q=0.9,en;q=0.8','user-agent':'Mozilla/5.0 (compatible; VANNDIKProductPreview/1.0; +https://vanndik.pages.dev/)'}});}
    catch(error){if(error?.name==='AbortError'||error?.name==='TimeoutError')throw new Error('Halaman marketplace terlalu lama merespons. Coba lagi beberapa saat.');throw new Error('Halaman marketplace tidak dapat diakses otomatis. Marketplace mungkin membatasi pembacaan bot.');}
    if([301,302,303,307,308].includes(response.status)){const location=response.headers.get('location');if(!location||hop===5)throw new Error('Tautan pengalihan terlalu panjang atau tidak lengkap.');current=new URL(location,current);continue;}
    if(!response.ok){if(current.hostname.toLowerCase().endsWith('shopee.co.id'))return {html:'',finalUrl:current,blocked:true,status:response.status};throw new Error('Marketplace menolak pembacaan halaman (HTTP '+response.status+'). Periksa link secara manual atau coba lagi nanti.');}
    const contentType=response.headers.get('content-type')||'';
    if(!/text\/html|application\/xhtml\+xml/i.test(contentType))throw new Error('Link tidak mengarah ke halaman produk HTML yang dapat dibaca.');
    if(Number(response.headers.get('content-length')||0)>1200000)throw new Error('Halaman terlalu besar untuk dianalisis secara gratis dan aman.');
    const reader=response.body?.getReader();if(!reader)throw new Error('Isi halaman tidak dapat dibaca.');
    const chunks=[];let total=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>1200000){await reader.cancel();throw new Error('Halaman terlalu besar untuk dianalisis secara gratis dan aman.');}chunks.push(value);}}
    catch(error){try{await reader.cancel();}catch{}if(signal.aborted)throw new Error('Halaman marketplace terlalu lama mengirim data. Coba lagi beberapa saat.');throw error;}
    const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return {html:new TextDecoder('utf-8').decode(bytes),finalUrl:current};
  }
  throw new Error('Tautan tidak berhasil diarahkan ke halaman produk.');
}

function embeddedAffiliateUrls(value){
  const queue=[String(value||'')],seen=new Set(),found=[];
  for(let step=0;queue.length&&step<20;step++){
    const raw=queue.shift();if(!raw||seen.has(raw))continue;seen.add(raw);
    let url;try{url=new URL(raw);}catch{continue;}
    if(['shopee.co.id','www.shopee.co.id'].includes(url.hostname.toLowerCase())&&(/\/product\/|\/opaanlp\/|-i\.\d+\.\d+/i.test(url.pathname)))found.push(url.href);
    for(const key of ['origin_link','url','redirect','redirect_url','target','target_url','deep_link']){
      const nested=url.searchParams.get(key);if(!nested)continue;
      let decoded=nested;for(let i=0;i<2;i++){try{const next=decodeURIComponent(decoded);if(next===decoded)break;decoded=next;}catch{break;}}
      if(/^https?:\/\//i.test(decoded))queue.push(decoded);
    }
  }
  return [...new Set(found)];
}
function resolveAffiliateProductUrl(value){
  const embedded=embeddedAffiliateUrls(value);
  if(!embedded.length)return validateProductUrl(value);
  try{return validateProductUrl(embedded[0]);}catch{return validateProductUrl(value);}
}
function shopeeIds(pageUrl,html=''){
  const base=pageUrl instanceof URL?pageUrl:new URL(pageUrl);
  const candidates=[base.href,...embeddedAffiliateUrls(base.href)];
  const source=String(html||'').replace(/\\u002f/gi,'/').replace(/\\\//g,'/').replace(/&amp;/gi,'&');
  for(const match of source.matchAll(/<(?:link|meta)\b[^>]*(?:href|content)\s*=\s*["']([^"']+)["'][^>]*>/gi)){
    const value=match[1];
    if(/shopee\.co\.id|\/product\/|\-i\./i.test(value))candidates.push(value);
  }
  for(const match of source.matchAll(/(?:https?:)?\/\/(?:www\.)?shopee\.co\.id\/product\/\d+\/\d+[^"'\s<>]*/gi))candidates.push(match[0]);
  for(const match of source.matchAll(/\/product\/\d+\/\d+/gi))candidates.push(match[0]);
  for(const match of source.matchAll(/-i\.\d+\.\d+(?:\/|[?"'\s<>]|$)/gi))candidates.push(match[0].replace(/[?"'\s<>].*$/,''));
  for(const candidate of candidates){
    let url;try{url=new URL(candidate,base);}catch{continue;}
    let match=url.pathname.match(/\/(?:product|opaanlp)\/(\d+)\/(\d+)/i);
    if(!match)match=url.pathname.match(/-i\.(\d+)\.(\d+)(?:\/|$)/i);
    if(match)return {shopId:match[1],itemId:match[2]};
    const shopId=url.searchParams.get('shop_id')||url.searchParams.get('shopid');
    const itemId=url.searchParams.get('item_id')||url.searchParams.get('itemid');
    if(/^\d+$/.test(shopId||'')&&/^\d+$/.test(itemId||''))return {shopId,itemId};
  }
  return null;
}
function shopeeImageUrl(value){
  if(!value)return '';
  const raw=typeof value==='string'?value:(value.image_id||value.image_hash||value.url||'');
  if(!raw)return '';
  if(/^https?:\/\//i.test(raw))return raw;
  return 'https://down-id.img.susercontent.com/file/'+encodeURIComponent(raw);
}
function classifyProduct(title,description,sourceCategory){
  const text=(String(title||'')+' '+String(description||'')+' '+String(sourceCategory||'')).toLowerCase();
  const rules=[
    {category:'Peralatan Dapur',sub:'Alat Masak dan Perlengkapan Dapur',keys:['peralatan dapur','alat dapur','alat masak','rak piring','rak bumbu','rak dapur','panci','wajan','spatula','pisau dapur','saringan','talenan','kitchen','cookware','kitchenware']},
    {category:'Pakaian Pria',sub:'Atasan, Bawahan dan Fashion Pria',keys:['pakaian pria','baju pria','kaos pria','kemeja pria','celana pria','jaket pria','fashion pria','men clothing','menswear','men fashion']},
    {category:'Pakaian Wanita',sub:'Atasan, Bawahan dan Fashion Wanita',keys:['pakaian wanita','baju wanita','dress','blouse','rok wanita','celana wanita','fashion wanita','women clothing','womenswear','women fashion']},
    {category:'Rumah dan Dekorasi',sub:'Rak Dinding dan Penyimpanan',keys:['rak dinding','rak sudut','rak buku','rak tempel','rak serbaguna','dekorasi rumah','furnitur','furniture','home living','home decor','perabot rumah']},
    {category:'Elektronik dan Gadget',sub:'Perangkat Elektronik dan Aksesori',keys:['elektronik','gadget','handphone','smartphone','laptop','charger','earphone','headphone','keyboard','mouse','elektronik rumah']},
    {category:'Kecantikan dan Perawatan',sub:'Skincare, Kosmetik dan Perawatan Tubuh',keys:['skincare','kosmetik','makeup','serum wajah','sunscreen','perawatan kulit','beauty','parfum','body care']},
    {category:'Ibu, Bayi dan Anak',sub:'Perlengkapan Bayi dan Anak',keys:['perlengkapan bayi','popok','diaper','stroller','mainan anak','baju anak','baby','kids','balita']},
    {category:'Olahraga dan Outdoor',sub:'Peralatan Olahraga dan Aktivitas Luar Ruang',keys:['olahraga','fitness','gym','yoga','sepeda','camping','outdoor','hiking','sport']},
    {category:'Otomotif',sub:'Aksesori dan Perlengkapan Kendaraan',keys:['otomotif','motor','mobil','helm','sparepart','aksesoris mobil','aksesoris motor','automotive']},
    {category:'Makanan dan Minuman',sub:'Bahan Makanan dan Minuman',keys:['makanan','minuman','snack','kopi','teh','bumbu masak','food','beverage']}
  ];
  for(const rule of rules)if(rule.keys.some(key=>text.includes(key)))return {category:rule.category,subcategory:rule.sub,auto:true};
  if(/rumah|home|living|furniture|perabot|dekorasi/.test(text))return {category:'Rumah dan Dekorasi',subcategory:'Perlengkapan Rumah',auto:true};
  return {category:'Lainnya',subcategory:'Perlu klasifikasi lanjutan',auto:false};
}
function readShopeeApiProduct(payload,pageUrl){
  if(!payload||typeof payload!=='object'||Number(payload.error||0)!==0)return null;
  const data=payload.data||payload;
  const candidates=[];
  const visit=(value,depth=0)=>{
    if(!value||typeof value!=='object'||depth>9)return;
    if(Array.isArray(value)){for(const child of value.slice(0,40))visit(child,depth+1);return;}
    const title=value.title||value.name||value.item_name||value.product_name;
    const images=value.images||value.image||value.cover_image||value.image_url;
    if(typeof title==='string'&&title.trim().length>=3&&(images||value.description||value.description_info))candidates.push(value);
    for(const [key,child] of Object.entries(value))if(child&&typeof child==='object'&&!['models','tier_variations','attributes'].includes(key))visit(child,depth+1);
  };
  visit(data);
  const directItem=data.item||data.product;
  const item=directItem&&(directItem.title||directItem.name||directItem.item_name||directItem.product_name)?directItem:candidates.sort((a,b)=>Number(!!(b.images||b.image||b.cover_image))-Number(!!(a.images||a.image||a.cover_image)))[0]||data;
  if(!item||typeof item!=='object')return null;
  const title=stripText(item.title||item.name||item.item_name||'').slice(0,180);
  if(title.length<3)return null;
  const description=stripText(item.description||item.description_info?.text||item.description_info?.description||'').slice(0,6000);
  const imageList=Array.isArray(item.images)?item.images:(Array.isArray(data.product_images?.images)?data.product_images.images:Array.isArray(item.image_list)?item.image_list:[]);
  const firstImage=imageList[0]||item.cover_image||item.image_url||item.image||'';
  const image=shopeeImageUrl(firstImage);
  const categories=Array.isArray(item.fe_categories)?item.fe_categories:Array.isArray(item.categories)?item.categories:[];
  const sourceCategory=categories.map(x=>typeof x==='string'?x:(x.display_name||x.name||'')).filter(Boolean).join(' > ')||stripText(item.category||'');
  const priceObject=item.price&&typeof item.price==='object'?item.price:{};
  let rawPrice=priceObject.single_value??item.price??item.price_min??data.product_price?.price?.single_value??'';
  if(rawPrice&&typeof rawPrice==='object')rawPrice=rawPrice.single_value??rawPrice.value??'';
  let price='';
  if(rawPrice!==''&&Number.isFinite(Number(rawPrice))){
    let amount=Number(rawPrice);
    if(amount>10000000)amount=amount/1000000;
    try{price=new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(amount);}catch{price='Rp'+Math.round(amount).toLocaleString('id-ID');}
  }
  const rating=item.item_rating||data.product_review||{};
  const shop=data.shop_detailed||data.shop||{};
  return {title,description,image,price,sourceCategory,brand:stripText(item.brand?.name||item.brand||''),rating:Number(rating.rating_star||0)||null,ratingCount:Array.isArray(rating.rating_count)?Number(rating.rating_count[0]||0):Number(rating.rating_count||rating.total_rating_count||0)||null,shopName:stripText(shop.name||shop.shop_name||''),hasProductSchema:true,source:'shopee-product-api'};
}
async function fetchShopeeProduct(pageUrl,html=''){
  const ids=shopeeIds(pageUrl,html);if(!ids){const url=pageUrl instanceof URL?pageUrl:new URL(pageUrl);return {product:null,diagnostics:['product-id-not-found','resolved-path='+url.pathname.slice(0,100),'html-bytes='+String(html||'').length]};}
  const endpoints=[
    {name:'pdp/get_pc',url:'https://shopee.co.id/api/v4/pdp/get_pc?shop_id='+encodeURIComponent(ids.shopId)+'&item_id='+encodeURIComponent(ids.itemId)},
    {name:'item/get',url:'https://shopee.co.id/api/v4/item/get?shopid='+encodeURIComponent(ids.shopId)+'&itemid='+encodeURIComponent(ids.itemId)}
  ];
  const diagnostics=[];
  for(const endpoint of endpoints){
    let response;
    try{
      response=await fetch(endpoint.url,{method:'GET',redirect:'follow',signal:AbortSignal.timeout(10000),headers:{
        'accept':'application/json, text/plain, */*','accept-language':'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        'referer':pageUrl.href,'origin':'https://shopee.co.id','user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'x-requested-with':'XMLHttpRequest','x-shopee-language':'id'
      }});
    }catch(error){diagnostics.push(endpoint.name+':network-'+String(error?.name||'error'));continue;}
    const contentType=response.headers.get('content-type')||'';
    if(!response.ok){diagnostics.push(endpoint.name+':HTTP-'+response.status+'-'+contentType.slice(0,45));continue;}
    if(!/(application\/json|text\/plain)/i.test(contentType)){diagnostics.push(endpoint.name+':non-json-'+contentType.slice(0,45));continue;}
    const length=Number(response.headers.get('content-length')||0);if(length>1200000){diagnostics.push(endpoint.name+':response-too-large');continue;}
    let payload;try{payload=await response.json();}catch{diagnostics.push(endpoint.name+':invalid-json');continue;}
    const data=payload?.data||payload;
    const item=data?.item||data?.product||data;
    const keys=item&&typeof item==='object'?Object.keys(item).slice(0,18).join(','):'no-item-object';
    const code=String(payload?.error??'none').slice(0,35);
    const message=String(payload?.error_msg??payload?.message??'').replace(/[^a-zA-Z0-9 _-]/g,'').slice(0,60);
    const product=readShopeeApiProduct(payload,pageUrl);
    if(product?.title)return {product,diagnostics:[endpoint.name+':ok']};
    diagnostics.push(endpoint.name+':HTTP-'+response.status+'-error-'+code+(message?'-'+message:'')+'-keys-'+keys);
  }
  return {product:null,diagnostics};
}

const decodeEntities=value=>String(value||'').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Math.min(0x10ffff,Number(n)))).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(Math.min(0x10ffff,parseInt(n,16)))).replace(/\\u0026/gi,'&').replace(/\\u003c/gi,'<').replace(/\\u003e/gi,'>');
const stripText=value=>decodeEntities(String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')).trim();
function htmlAttributes(tag){const attrs={};for(const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attrs[match[1].toLowerCase()]=decodeEntities(match[2]??match[3]??match[4]??'');return attrs;}
function readProductMetadata(html,pageUrl){
  const meta={};for(const match of html.matchAll(/<meta\b[^>]*>/gi)){const a=htmlAttributes(match[0]),key=(a.property||a.name||a.itemprop||'').toLowerCase();if(key)meta[key]=a.content||a.value||'';}
  const links=[...html.matchAll(/<link\b[^>]*>/gi)].map(x=>htmlAttributes(x[0]));
  const canonicalLink=links.find(x=>(x.rel||'').toLowerCase().split(/\s+/).includes('canonical'))?.href||'';
  const titleTag=html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'';
  const products=[];
  const visit=value=>{if(!value)return;if(Array.isArray(value)){value.forEach(visit);return;}if(typeof value!=='object')return;const type=value['@type'];if((Array.isArray(type)?type:[type]).some(x=>String(x||'').toLowerCase().split(/[\/#]/).pop()==='product'))products.push(value);if(value['@graph'])visit(value['@graph']);for(const [key,child] of Object.entries(value))if(key!=='@graph'&&child&&typeof child==='object')visit(child);};
  for(const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{visit(JSON.parse(match[1].trim().replace(/^<!--|-->$/g,'')));}catch{}}
  const product=products[0]||{},offers=Array.isArray(product.offers)?product.offers[0]:product.offers||{};
  const imageValue=Array.isArray(product.image)?product.image[0]:(typeof product.image==='object'?product.image.url:product.image);
  const title=stripText(product.name||meta['og:title']||meta['twitter:title']||titleTag).replace(/\s*[|–—-]\s*(Shopee|Tokopedia|TikTok Shop|Lazada|Amazon).*$/i,'').slice(0,180);
  const description=stripText(product.description||meta['og:description']||meta.description||meta['twitter:description']).slice(0,600);
  const rawImage=imageValue||meta['og:image']||meta['og:image:url']||meta['twitter:image']||'';let image='';try{image=rawImage?new URL(rawImage,pageUrl).href:'';}catch{}
  const rawPrice=offers.price||offers.lowPrice||product.price||meta['product:price:amount']||meta['og:price:amount']||'',currency=offers.priceCurrency||meta['product:price:currency']||meta['og:price:currency']||'';
  let price='';if(rawPrice!==''){const text=String(rawPrice).trim(),numeric=Number(currency.toUpperCase()==='IDR'?text.replace(/[^\d-]/g,''):text.replace(/[^\d.,-]/g,'').replace(/,(?=\d{3}(?:\D|$))/g,'').replace(',','.'));if(Number.isFinite(numeric)){try{price=currency.toUpperCase()==='IDR'?new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(numeric):(currency?currency.toUpperCase()+' '+numeric:String(rawPrice));}catch{price=(currency?currency.toUpperCase()+' ':'')+numeric;}}}
  const category=stripText(product.category||meta['product:category']||meta['article:section']||'').slice(0,80),brandValue=product.brand&&typeof product.brand==='object'?product.brand.name:product.brand;
  return {title,description,image,price,category,brand:stripText(brandValue||'').slice(0,80),hasProductSchema:products.length>0};
}

function decodeGoogleMarkup(value){
  return decodeEntities(String(value||'').replace(/\\u003a/gi,':').replace(/\\u002f/gi,'/').replace(/\\u003d/gi,'=').replace(/\\u0026/gi,'&').replace(/\\x3d/gi,'=').replace(/\\\//g,'/'));
}
function googleUnwrapResult(value){
  const raw=decodeGoogleMarkup(value);
  try{
    const parsed=new URL(raw,'https://www.google.com');
    if(parsed.hostname==='www.google.com'||parsed.hostname==='google.com'){
      const target=parsed.searchParams.get('q')||parsed.searchParams.get('url')||parsed.searchParams.get('uddg')||parsed.searchParams.get('adurl');
      if(target)return new URL(decodeGoogleMarkup(target));
    }
    return parsed;
  }catch{return null;}
}
function googleResultCards(html,expectedIds){
  const results=[];
  for(const match of String(html||'').matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)){
    const target=googleUnwrapResult(match[2]);
    if(!target||!['shopee.co.id','www.shopee.co.id'].includes(target.hostname.toLowerCase()))continue;
    const ids=shopeeIds(target,'');
    if(!ids||ids.shopId!==expectedIds.shopId||ids.itemId!==expectedIds.itemId)continue;
    const title=stripText(match[3]).replace(/\s*[|–—-]\s*Shopee.*$/i,'').slice(0,180);
    if(title.length<4)continue;
    const start=Math.max(0,match.index-1800),end=Math.min(html.length,match.index+match[0].length+3200);
    const area=html.slice(start,end);
    const snippetPatterns=[
      /<div\b[^>]*class=["'][^"']*(?:VwiC3b|aCOpRe|IsZvec|lyLwlc|BNeawe|s3v9rd|AP7Wnd)[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi,
      /<span\b[^>]*class=["'][^"']*(?:aCOpRe|st|BNeawe)[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi
    ];
    let snippets=[];
    for(const pattern of snippetPatterns)for(const found of area.matchAll(pattern)){const text=stripText(found[1]);if(text.length>35&&!text.toLowerCase().includes('translate this page'))snippets.push(text);}
    const snippet=[...new Set(snippets)].sort((a,b)=>b.length-a.length)[0]||'';
    if(!results.some(x=>x.url===target.href))results.push({url:target.href,title,snippet});
  }
  return results.slice(0,5);
}
function shopeeImageCandidates(html){
  const source=decodeGoogleMarkup(String(html||'')).replace(/\\u002f/gi,'/').replace(/\\u003a/gi,':').replace(/\\\//g,'/');
  const values=[],seen=new Set();
  const add=value=>{
    if(!value)return;
    let raw=String(value).trim().replace(/&amp;/gi,'&').replace(/[),;]+$/,'');
    let url='';
    try{
      if(/^https?:\/\//i.test(raw))url=new URL(raw).href;
      else if(/^\/file\/[a-z0-9_-]+/i.test(raw))url='https://down-id.img.susercontent.com'+raw;
      else if(/^[a-f0-9]{20,80}$/i.test(raw))url='https://down-id.img.susercontent.com/file/'+raw;
      else return;
      const u=new URL(url);
      if(['down-id.img.susercontent.com','img.susercontent.com','cf.shopee.co.id'].includes(u.hostname)&&!seen.has(u.href)){seen.add(u.href);values.push(u.href);}
    }catch{}
  };
  // Absolute CDN URLs and escaped URLs embedded in serialized page state.
  for(const match of source.matchAll(/https?:\/\/(?:down-id\.img\.susercontent\.com|img\.susercontent\.com|cf\.shopee\.co\.id)\/[^"'\\\s<>]+/gi))add(match[0]);
  // Shopee may expose image IDs rather than fully qualified CDN URLs.
  for(const pattern of [/(?:image_id|image_hash|cover_image|image)\s*["']?\s*[:=]\s*["']([a-f0-9]{20,80})["']/gi,/"images"\s*:\s*\[\s*"([a-f0-9]{20,80})"/gi]){
    for(const match of source.matchAll(pattern))add(match[1]);
  }
  // Include lazy-loaded image attributes.
  for(const tag of source.matchAll(/<(?:img|source)\b[^>]*>/gi)){
    const attrs=htmlAttributes(tag[0]);
    for(const key of ['src','data-src','data-original','data-lazy-src','srcset'])if(attrs[key])add(attrs[key].split(',')[0].trim().split(/\s+/)[0]);
  }
  return values.slice(0,8);
}
function googleOriginalImageCandidates(html){
  const source=decodeGoogleMarkup(html),values=[];
  const patterns=[/"ou"\s*:\s*"(https?:[^"]+)"/gi,/data-ou\s*=\s*["'](https?:[^"']+)["']/gi,/imgurl=([^&"'\\s]+)/gi];
  for(const pattern of patterns)for(const match of source.matchAll(pattern)){
    let raw=match[1];try{raw=decodeURIComponent(raw);}catch{}
    try{const u=new URL(raw);if(['down-id.img.susercontent.com','img.susercontent.com','cf.shopee.co.id'].includes(u.hostname)&&!values.includes(u.href))values.push(u.href);}catch{}
  }
  return values.slice(0,8);
}
async function fetchGoogleHtml(query,images=false){
  const url=new URL('https://www.google.com/search');
  url.searchParams.set('q',query);url.searchParams.set('hl','id');url.searchParams.set('gl','id');url.searchParams.set('num','10');url.searchParams.set('gbv','1');
  if(images)url.searchParams.set('tbm','isch');
  let response;
  try{response=await fetch(url.href,{headers:{'accept':'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8','accept-language':'id-ID,id;q=0.9,en;q=0.7','user-agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'},signal:AbortSignal.timeout(12000),redirect:'follow'});}
  catch(error){throw new Error('Google Search tidak dapat diakses server ('+String(error?.name||'network')+').');}
  if(!response.ok)throw new Error('Google Search membatasi permintaan server (HTTP '+response.status+').');
  const html=await response.text();
  if(html.length>1800000)throw new Error('Respons Google Search melebihi batas pemeriksaan aman.');
  if(/(?:unusual traffic|our systems have detected|detected unusual traffic|recaptcha\/|sorry\/index)/i.test(html)||new URL(response.url).hostname==='consent.google.com')throw new Error('Google meminta verifikasi atau membatasi permintaan otomatis. Coba lagi beberapa saat.');
  if(!/<html|<!doctype/i.test(html))throw new Error('Google mengirim respons yang bukan halaman hasil pencarian HTML.');
  return html;
}

async function fetchBingHtml(query,images=false){
  const url=new URL(images?'https://www.bing.com/images/search':'https://www.bing.com/search');
  url.searchParams.set('q',query);url.searchParams.set('setlang','id-ID');url.searchParams.set('cc','id');
  let response;
  try{response=await fetch(url.href,{headers:{'accept':'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8','accept-language':'id-ID,id;q=0.9,en;q=0.7','user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'},signal:AbortSignal.timeout(12000),redirect:'follow'});}
  catch(error){throw new Error('Bing Search tidak dapat diakses server ('+String(error?.name||'network')+').');}
  if(!response.ok)throw new Error('Bing Search membatasi permintaan server (HTTP '+response.status+').');
  const html=await response.text();
  if(html.length>1800000)throw new Error('Respons Bing Search melebihi batas pemeriksaan aman.');
  if(/captcha|unusual traffic|verify you are human|challenge-platform/i.test(html))throw new Error('Bing meminta verifikasi sebelum hasil pencarian dapat dibaca.');
  if(!/<html|<!doctype/i.test(html))throw new Error('Bing mengirim respons yang bukan halaman HTML.');
  return html;
}
function bingResultCards(html,expectedIds){
  const results=[];
  for(const match of String(html||'').matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)){
    const raw=decodeEntities(match[2]).replace(/&amp;/gi,'&');
    let target;try{target=new URL(raw);}catch{continue;}
    if(['www.bing.com','bing.com'].includes(target.hostname.toLowerCase())){
      const wrapped=target.searchParams.get('u')||'';
      if(wrapped.startsWith('a1')){try{target=new URL(atob(wrapped.slice(2)));}catch{continue;}}
      else if(wrapped){try{target=new URL(decodeURIComponent(wrapped));}catch{continue;}}
    }
    if(!['shopee.co.id','www.shopee.co.id'].includes(target.hostname.toLowerCase()))continue;
    const ids=shopeeIds(target,'');
    if(!ids||ids.shopId!==expectedIds.shopId||ids.itemId!==expectedIds.itemId)continue;
    const title=stripText(match[3]).replace(/\s*[|–—-]\s*Shopee.*$/i,'').slice(0,180);
    if(title.length<4)continue;
    const area=html.slice(Math.max(0,match.index-1200),Math.min(html.length,match.index+match[0].length+2600));
    const snippets=[...area.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(x=>stripText(x[1])).filter(x=>x.length>35);
    const snippet=snippets.sort((a,b)=>b.length-a.length)[0]||'';
    if(!results.some(x=>x.url===target.href))results.push({url:target.href,title,snippet});
  }
  return results.slice(0,5);
}
function bingImageCandidates(html){
  const source=String(html||'').replace(/\\u002f/gi,'/').replace(/\\\//g,'/');
  const values=[];
  for(const match of source.matchAll(/"murl"\s*:\s*"((?:https?:)[^"]+)"/gi)){
    let raw=match[1].replace(/\\u0026/gi,'&').replace(/\\u003d/gi,'=').replace(/\\\//g,'/');
    try{raw=JSON.parse('"'+raw.replace(/"/g,'\\"')+'"');}catch{}
    try{const u=new URL(raw);if(['down-id.img.susercontent.com','img.susercontent.com','cf.shopee.co.id'].includes(u.hostname)&&!values.includes(u.href))values.push(u.href);}catch{}
  }
  return values.slice(0,8);
}

async function researchShopeeOnGoogle(pageUrl,html){
  const ids=shopeeIds(pageUrl,html);if(!ids)throw new Error('ID toko dan produk Shopee belum dapat dipastikan dari link tujuan.');
  const diagnostics=[],query='site:shopee.co.id/product/'+ids.shopId+'/'+ids.itemId+' "'+ids.itemId+'"';
  let result=null;
  for(const searchQuery of [query,'site:shopee.co.id "'+ids.shopId+'" "'+ids.itemId+'"']){
    try{
      const searchHtml=await fetchGoogleHtml(searchQuery);
      result=googleResultCards(searchHtml,ids)[0]||null;
      if(result)break;
      diagnostics.push('Google mengembalikan halaman, tetapi tidak ada hasil dengan ID toko dan produk yang sama persis.');
    }catch(error){diagnostics.push(String(error.message||error).slice(0,180));}
  }
  if(!result){
    for(const searchQuery of [query,'site:shopee.co.id "'+ids.shopId+'" "'+ids.itemId+'"']){
      try{const searchHtml=await fetchBingHtml(searchQuery);result=bingResultCards(searchHtml,ids)[0]||null;if(result)break;diagnostics.push('Bing tidak menemukan hasil dengan ID toko dan produk yang sama persis.');}
      catch(error){diagnostics.push(String(error.message||error).slice(0,180));}
    }
  }
  if(!result)throw new Error('Google dan Bing belum mengembalikan halaman Shopee dengan ID toko dan produk yang cocok persis. '+diagnostics.join(' '));
  let productHtml='';try{const page=await fetchMarketplaceHtml(new URL(result.url));productHtml=page.html||'';}catch(error){diagnostics.push('halaman-produk: '+String(error.message||error).slice(0,150));}
  let image=shopeeImageCandidates(productHtml)[0]||shopeeImageCandidates(html)[0]||'';
  if(!image){try{const imageHtml=await fetchGoogleHtml('site:down-id.img.susercontent.com/file "'+result.title+'" Shopee',true);image=googleOriginalImageCandidates(imageHtml)[0]||'';}catch(error){diagnostics.push('gambar-google: '+String(error.message||error).slice(0,150));}}
  if(!image){try{const imageHtml=await fetchBingHtml('"'+result.title+'" site:down-id.img.susercontent.com/file',true);image=bingImageCandidates(imageHtml)[0]||'';}catch(error){diagnostics.push('gambar-bing: '+String(error.message||error).slice(0,150));}}
  const productMeta=productHtml?readProductMetadata(productHtml,new URL(result.url)):{};
  const description=productMeta.description||result.snippet||'';
  if(!image)throw new Error('Google menemukan halaman produk yang cocok ('+result.title+'), tetapi foto asli produk dari sumber Shopee belum berhasil diverifikasi. '+diagnostics.join(' '));
  if(description.length<25)throw new Error('Google menemukan halaman produk yang cocok ('+result.title+'), tetapi deskripsi produk belum cukup untuk diverifikasi. '+diagnostics.join(' '));
  return {title:result.title,description,image,price:productMeta.price||'',category:productMeta.category||'',brand:productMeta.brand||'',hasProductSchema:!!productMeta.hasProductSchema,source:'google-search-exact-shopee-id',targetUrl:result.url,shopId:ids.shopId,itemId:ids.itemId,diagnostics};
}

async function analyzeAffiliateProduct(env,admin,rawUrl){
  const original=validateProductUrl(rawUrl),duplicate=await env.CMS_DB.prepare("SELECT id,title,slug,excerpt,body,image_url,category,tags,status,price,target_url FROM cms_content WHERE type='product' AND affiliate_url=? LIMIT 1").bind(original.href).first();
  if(duplicate){
    let existingTags=[];try{existingTags=Array.isArray(duplicate.tags)?duplicate.tags:JSON.parse(duplicate.tags||'[]');}catch{}
    if(duplicate.status!=='draft'||!existingTags.includes('metadata-partial'))throw new Error('Link ini sudah ada di CMS sebagai "'+duplicate.title+'". Hanya draft impor parsial yang dapat diperiksa ulang.');
  }
  // Keep the affiliate URL for clicks; inspect the resolved marketplace URL for product metadata.
  const inspectionUrl=resolveAffiliateProductUrl(original.href);
  const page=await fetchMarketplaceHtml(inspectionUrl);
  let meta=page.html?readProductMetadata(page.html,page.finalUrl):{title:'',description:'',image:'',price:'',category:'',brand:'',hasProductSchema:false};
  let source='html-metadata',shopeeDiagnostics=[];
  const pageDiagnostics=['page-host='+page.finalUrl.hostname,'page-status='+(page.status||200),'page-html-bytes='+String(page.html||'').length,'page-blocked='+(page.blocked?'yes':'no')];
  const isShopee=page.finalUrl.hostname.toLowerCase().endsWith('shopee.co.id');
  if(isShopee){
    const shopeeResult=await fetchShopeeProduct(page.finalUrl,page.html||'');
    shopeeDiagnostics=shopeeResult.diagnostics||[];
    const apiMeta=shopeeResult.product;
    if(apiMeta?.title){
      meta={...meta,...apiMeta,description:apiMeta.description||meta.description,image:apiMeta.image||meta.image,price:apiMeta.price||meta.price,category:apiMeta.sourceCategory||meta.category,brand:apiMeta.brand||meta.brand};
      source=apiMeta.source||'shopee-product-api';
    }
  }
  // Prefer the actual marketplace page and its own embedded image assets.
  // Do not depend on Google/Bing indexing or use search-result images as product evidence.
  let extractionDiagnostics=[];
  if(isShopee&&!meta.image&&page.html){
    const directImages=shopeeImageCandidates(page.html);
    if(directImages.length){
      meta.image=directImages[0];
      source=source==='html-metadata'?'shopee-page-image':source;
    } else extractionDiagnostics.push('Foto produk tidak ditemukan pada HTML halaman Shopee.');
  }
  const ids=isShopee?shopeeIds(page.finalUrl,page.html||''):null;
  // Retry the existing incomplete draft in place and preserve fields already completed in the editor.
  if(duplicate){
    const oldTitle=String(duplicate.title||'').trim();
    if((!meta.title||meta.title.length<3)&&oldTitle&&!/^Produk Shopee #\d+$/i.test(oldTitle)&&!/^Produk Affiliate/i.test(oldTitle))meta.title=oldTitle;
    const oldExcerpt=String(duplicate.excerpt||'').trim();
    if((!meta.description||meta.description.trim().length<25)&&oldExcerpt.length>=25&&!/^Data produk belum berhasil dibaca otomatis/i.test(oldExcerpt))meta.description=oldExcerpt;
    if(!meta.image&&duplicate.image_url)meta.image=duplicate.image_url;
    if(!meta.price&&duplicate.price)meta.price=duplicate.price;
  }
  const hasTitle=!!(meta.title&&meta.title.length>=3);
  const hasDescription=!!(meta.description&&meta.description.trim().length>=25);
  const hasImage=!!meta.image;
  const complete=hasTitle&&hasDescription&&hasImage;
  // A verified source URL is still useful as a private draft even when Shopee blocks metadata extraction.
  // Never invent missing product attributes; mark them for manual completion and keep the draft unpublished.
  if(!hasTitle){
    meta.title=ids?.itemId?'Produk Shopee #'+ids.itemId:'Produk Affiliate — perlu verifikasi';
    source='affiliate-link-pending-review';
  }
  if(!hasDescription)meta.description='';
  if(!hasImage)meta.image='';
  const categoryInfo=classifyProduct(meta.title,meta.description,meta.sourceCategory||meta.category);
  const finalCategory=categoryInfo.category==='Lainnya'?(meta.category||categoryInfo.category):categoryInfo.category;
  const readerDiagnostics=[...pageDiagnostics,...shopeeDiagnostics,...extractionDiagnostics].slice(0,12);
  const details=[
    meta.description,
    meta.brand?'Merek: '+meta.brand:'',
    meta.sourceCategory?'Kategori sumber: '+meta.sourceCategory:'',
    'Subkategori VANNDIK: '+categoryInfo.subcategory,
    meta.shopName?'Toko: '+meta.shopName:'',
    meta.rating?'Rating sumber: '+meta.rating+(meta.ratingCount?' ('+meta.ratingCount+' penilaian)':''):'',
    meta.price?'Harga yang terbaca: '+meta.price:'',
    'Sumber: '+page.finalUrl.href,
    'Diagnosis pembacaan: '+readerDiagnostics.join(' | '),
    !complete?'STATUS VERIFIKASI: metadata belum lengkap; lengkapi secara manual sebelum publikasi.':''
  ].filter(Boolean).join('\n\n');
  const id=duplicate?.id||uid(),baseSlug=meta.title.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,72)||'produk';
  let slug=duplicate?.slug||baseSlug,suffix=1;while(await env.CMS_DB.prepare('SELECT id FROM cms_content WHERE slug=? AND id<>? LIMIT 1').bind(slug,id).first())slug=(baseSlug.slice(0,78)+'-'+suffix++).slice(0,90);
  const excerpt=hasDescription?meta.description:'Data produk belum berhasil dibaca otomatis. Lengkapi nama, deskripsi, dan foto dari halaman marketplace sebelum publikasi.';
  const tags=complete
    ?['metadata-extracted','marketplace-page-read',source,'auto-category-classified',page.finalUrl.hostname]
    :['affiliate-link-imported','metadata-partial','manual-review-required',source,page.finalUrl.hostname];
  if(extractionDiagnostics.length)tags.push('image-extraction-incomplete');
  const data=clean({type:'product',title:meta.title,slug,excerpt,body:details,image_url:meta.image,category:finalCategory,tags,status:'draft',affiliate_url:original.href,target_url:page.finalUrl.href,price:meta.price});
  if(duplicate){
    await env.CMS_DB.prepare("UPDATE cms_content SET title=?,slug=?,excerpt=?,body=?,image_url=?,category=?,tags=?,target_url=?,price=? WHERE id=? AND status='draft'").bind(data.title,data.slug,data.excerpt,data.body,data.image_url,data.category,data.tags,data.target_url,data.price,id).run();
  }else{
    await env.CMS_DB.prepare('INSERT INTO cms_content(id,type,title,slug,excerpt,body,image_url,category,tags,status,affiliate_url,target_url,price,featured,sort_order,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,data.type,data.title,data.slug,data.excerpt,data.body,data.image_url,data.category,data.tags,data.status,data.affiliate_url,data.target_url,data.price,data.featured,data.sort_order,null).run();
  }
  const seo=makeSeo({...data,seo_description:meta.description,canonical_url:new URL('/produk/'+encodeURIComponent(slug)+'/','https://vanndik.pages.dev').href,og_image:meta.image});
  await saveSeo(env,id,seo);
  await audit(env,admin,duplicate?'affiliate.product.reanalyzed':'affiliate.product.analyzed','product',id,{sourceHost:page.finalUrl.hostname,hasProductSchema:meta.hasProductSchema,hasImage:!!meta.image,hasPrice:!!meta.price,metadataComplete:complete,directImageExtractionDiagnostics:extractionDiagnostics});
  return {id,type:'product',title:meta.title,slug,excerpt,image_url:meta.image,category:finalCategory,subcategory:categoryInfo.subcategory,price:meta.price,affiliate_url:original.href,target_url:page.finalUrl.href,status:'draft',tags:JSON.stringify(tags),seo_score:seo.seo_score,needsReview:!complete,metadata:{descriptionFound:hasDescription,imageFound:hasImage,titleFound:hasTitle,priceFound:!!meta.price,productSchemaFound:meta.hasProductSchema,source,sourceCategory:meta.sourceCategory||meta.category||'',categoryAuto:categoryInfo.auto,sourceHost:page.finalUrl.hostname,pageStatus:page.status||200,pageBlocked:!!page.blocked,pageHtmlBytes:String(page.html||'').length,shopeeDiagnostics,extractionDiagnostics,readerDiagnostics}};
}
function editorialExternalLinks(raw) {
  const source = String(raw || '');
  const urls = [];
  const patterns = [
    /\]\((https:\/\/[^)\s]+)\)/gi,
    /<a\b[^>]*\bhref\s*=\s*["'](https:\/\/[^"']+)["']/gi
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const candidate = String(match[1] || '').replace(/[.,;:!?]+$/, '');
      try {
        const url = new URL(candidate);
        if (url.protocol === 'https:' && url.hostname.toLowerCase() !== 'vanndik.pages.dev') {
          urls.push(url.href);
        }
      } catch {}
    }
  }
  return [...new Set(urls)];
}

function validEditorialImage(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  try {
    const url = new URL(raw, 'https://vanndik.pages.dev');
    if (url.protocol !== 'https:') return false;
    if (url.origin === 'https://vanndik.pages.dev') return raw.startsWith('/') && !raw.startsWith('//');
    return /^https:\/\//i.test(raw);
  } catch {
    return false;
  }
}

async function publicationSeoError(env, item) {
  const seo = await env.CMS_DB.prepare(
    'SELECT seo_title,seo_description,seo_keywords,canonical_url,og_image FROM cms_content_seo WHERE content_id=?'
  ).bind(item.id).first();
  if (!seo) return 'Metadata SEO belum dibuat. Simpan ulang draft agar SEO title, deskripsi, dan canonical terbentuk otomatis.';
  const expectedCanonical = 'https://vanndik.pages.dev/konten/' + encodeURIComponent(String(item.slug || '').trim()) + '/';
  const title = String(seo.seo_title || '').trim();
  const description = String(seo.seo_description || '').trim();
  const keywords = String(seo.seo_keywords || '').split(/[,;|]/).map(value => value.trim()).filter(Boolean);
  if (title.length < 30 || title.length > 60) return 'SEO title belum memenuhi standar internal VANNDIK (30–60 karakter). Perbaiki judul SEO sebelum publikasi.';
  if (description.length < 70 || description.length > 160) return 'Meta description belum memenuhi standar internal VANNDIK (70–160 karakter). Perbaiki deskripsi SEO sebelum publikasi.';
  if (!keywords.length) return 'Kata kunci SEO belum tersedia. Simpan ulang draft agar sistem membuat kata kunci yang relevan.';
  if (String(seo.canonical_url || '').trim() !== expectedCanonical) return 'Canonical URL belum sesuai dengan URL artikel yang bersih. Simpan ulang draft untuk memperbaikinya.';
  if (!validEditorialImage(seo.og_image || item.image_url)) return 'Gambar utama/OG image belum menggunakan URL HTTPS yang valid atau path lokal situs.';
  return '';
}

async function ensureEditorialReviewTable(env) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_editorial_reviews (content_id TEXT PRIMARY KEY, checks_json TEXT NOT NULL DEFAULT '{}', review_note TEXT NOT NULL DEFAULT '', reviewed_by TEXT NOT NULL DEFAULT '', reviewed_at TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
}

function editorialPublishError(item, plainBody) {
  const excerpt = seoClean(item.excerpt);
  const category = seoClean(item.category);
  const wordCount = String(plainBody || '').split(/\s+/).filter(Boolean).length;
  const internalLabel = /^\s*(?:English SEO title|English meta description|SEO title|SEO description|Meta Description|Keyword tambahan|Keyword pendukung|Target kata kunci(?: Indonesia| internasional)?|Target pembaca|Subkategori|Salin(?:\s+(?:slug|meta description))?)\s*:?\s*$/im;
  const internalPrompt = /(?:SEO VANNDIK Media|BUATKAN BERITA VERSI VANNDIK MEDIA|Berikut versi final(?:nya)?|Saran redaksi|\bKeyword pendukung\b|\bSalin(?:\s+(?:slug|meta description))?\b|\bTarget pembaca\s*:)/i;
  if (internalLabel.test(String(item.body || '')) || internalPrompt.test(String(item.body || ''))) return 'Isi masih memuat catatan SEO atau instruksi internal. Bersihkan seluruh metadata dan prompt sebelum publikasi.';
  if (!category || /^[#*]/.test(category) || /\bdan tag\b/i.test(category)) return 'Kategori belum valid. Pilih kategori editorial yang jelas dan hapus format atau catatan internal.';
  if (excerpt.length < 80 || /^(?:kategori|vanndik|tanggal|penulis)\s*[:|–-]/i.test(excerpt)) return 'Ringkasan konten harus berupa penjelasan yang bermanfaat bagi pembaca, minimal 80 karakter; bukan label kategori atau tanggal.';
  if (['news', 'article'].includes(item.type)) {
    const minimumWords = item.type === 'article' ? 300 : 240;
    if (plainBody.length < 800 || wordCount < minimumWords) return 'Isi belum cukup lengkap. Standar internal VANNDIK: minimal 300 kata untuk artikel dan 240 kata untuk berita, dengan konteks dan informasi yang bermanfaat.';
    if (!validEditorialImage(item.image_url)) return 'Gambar utama wajib tersedia dan menggunakan URL HTTPS yang valid atau path lokal situs.';
    if (!editorialExternalLinks(item.body).length) return 'Tambahkan minimal satu tautan sumber eksternal yang relevan dan dapat dibuka pembaca. Gunakan tautan Markdown [nama sumber](https://...) atau tautan HTML, bukan URL polos.';
  }
  if (['app', 'game'].includes(item.type) && plainBody.length < 300) return 'Deskripsi aplikasi atau game harus menjelaskan fungsi, manfaat, cara penggunaan, dan informasi penting bagi pengguna.';
  if (item.type === 'product' && plainBody.length < 250) return 'Deskripsi produk terlalu singkat. Tambahkan spesifikasi, manfaat, dan informasi yang membantu pembeli mengambil keputusan.';
  return '';
}

async function submitEditorialIndexNow(slug) {
  const key = '29bbd31a333248208de0d8e05c895040';
  const url = 'https://vanndik.pages.dev/konten/' + encodeURIComponent(String(slug || '').trim()) + '/';
  const response = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      host: 'vanndik.pages.dev',
      key,
      keyLocation: 'https://vanndik.pages.dev/' + key + '.txt',
      urlList: [url]
    })
  });
  if (![200, 202].includes(response.status)) {
    throw new Error('IndexNow returned HTTP ' + response.status);
  }
  return { submitted: true, status: response.status, url };
}

const safeUrl = v => !v || /^https?:\/\//i.test(v) || v.startsWith('/');
function verifiedAffiliateProduct(item){
  let tags=[];try{tags=Array.isArray(item.tags)?item.tags:JSON.parse(item.tags||'[]');}catch{}
  return item.type==='product'&&tags.includes('metadata-extracted')&&tags.includes('marketplace-page-read')&&!!String(item.title||'').trim()&&String(item.excerpt||'').trim().length>=25&&!!item.image_url&&/^https?:\/\//i.test(item.affiliate_url||'')&&/^https?:\/\//i.test(item.target_url||'');
}


let localNodeSchemaPromise=null;
async function ensureLocalAiNodeTables(env) {
  if(!localNodeSchemaPromise){
    localNodeSchemaPromise=(async()=>{

  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_local_nodes(id TEXT PRIMARY KEY,label TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,owner_admin_id TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),capabilities_json TEXT NOT NULL DEFAULT '{}',last_seen_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,revoked_at TEXT)").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_local_node_enrollment_codes(id TEXT PRIMARY KEY,code_hash TEXT NOT NULL UNIQUE,created_by TEXT NOT NULL,expires_at TEXT NOT NULL,used_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_local_node_jobs(id TEXT PRIMARY KEY,cms_job_id TEXT NOT NULL,admin_id TEXT NOT NULL,node_id TEXT,payload_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','succeeded','failed','cancelled')),lease_token_hash TEXT,lease_expires_at TEXT,attempts INTEGER NOT NULL DEFAULT 0,result_text TEXT NOT NULL DEFAULT '',error_code TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)").run();
  await env.CMS_DB.prepare("CREATE INDEX IF NOT EXISTS idx_local_node_jobs_queue ON cms_local_node_jobs(status,created_at)").run();
  await env.CMS_DB.prepare("CREATE INDEX IF NOT EXISTS idx_local_node_jobs_node ON cms_local_node_jobs(node_id,status)").run();
  await env.CMS_DB.prepare("CREATE INDEX IF NOT EXISTS idx_local_node_codes_expiry ON cms_local_node_enrollment_codes(expires_at,used_at)").run();
    })();
  }
  try{await localNodeSchemaPromise;}catch(error){localNodeSchemaPromise=null;throw error;}
}

async function ensureAiRoomTables(env) {
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_room_messages (id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, role TEXT NOT NULL, agent_id TEXT NOT NULL DEFAULT 'team', content TEXT NOT NULL, provider TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare("CREATE INDEX IF NOT EXISTS idx_ai_room_admin_created ON cms_ai_room_messages(admin_id,created_at)").run();
  const messageColumns=await env.CMS_DB.prepare('PRAGMA table_info(cms_ai_room_messages)').all();
  const messageColumnNames=new Set((messageColumns.results||[]).map(column=>column.name));
  if(!messageColumnNames.has('model'))await env.CMS_DB.prepare("ALTER TABLE cms_ai_room_messages ADD COLUMN model TEXT NOT NULL DEFAULT ''").run();
  if(!messageColumnNames.has('chat_mode'))await env.CMS_DB.prepare("ALTER TABLE cms_ai_room_messages ADD COLUMN chat_mode TEXT NOT NULL DEFAULT 'work'").run();
  if(!messageColumnNames.has('task_tier'))await env.CMS_DB.prepare("ALTER TABLE cms_ai_room_messages ADD COLUMN task_tier TEXT NOT NULL DEFAULT ''").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_memory (memory_key TEXT PRIMARY KEY, memory_value TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_room_jobs (id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, agent_id TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, next_retry_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  const jobColumns=await env.CMS_DB.prepare('PRAGMA table_info(cms_ai_room_jobs)').all();
  const jobColumnNames=new Set((jobColumns.results||[]).map(column=>column.name));
  const jobAdditions=[
    ['stage',"TEXT NOT NULL DEFAULT 'Queued'"],['progress','INTEGER NOT NULL DEFAULT 0'],['started_at','TEXT'],['finished_at','TEXT'],['heartbeat_at','TEXT'],['result_summary',"TEXT NOT NULL DEFAULT ''"],['result_data',"TEXT NOT NULL DEFAULT '{}'"],['depends_on',"TEXT NOT NULL DEFAULT ''"],['chat_mode',"TEXT NOT NULL DEFAULT 'work'"]
  ];
  for(const [name,definition] of jobAdditions)if(!jobColumnNames.has(name))await env.CMS_DB.prepare('ALTER TABLE cms_ai_room_jobs ADD COLUMN '+name+' '+definition).run();
  await env.CMS_DB.prepare("CREATE INDEX IF NOT EXISTS idx_ai_room_jobs_due ON cms_ai_room_jobs(status,next_retry_at)").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_room_activity (id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, job_id TEXT NOT NULL, agent_id TEXT NOT NULL, event_type TEXT NOT NULL, stage TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.CMS_DB.prepare("CREATE INDEX IF NOT EXISTS idx_ai_room_activity_admin_created ON cms_ai_room_activity(admin_id,created_at)").run();
  await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_room_daily_targets (admin_id TEXT NOT NULL, agent_id TEXT NOT NULL, task TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(admin_id,agent_id))").run();
  const defaults = [
    ['identity','VANNDIK adalah website dan pusat kendali CMS digital yang dikelola melalui cloud. Pengguna menginginkan AI Office dengan Chief of Staff dan agen spesialis.'],
    ['goals','Mengelola artikel, berita, produk affiliate, game, aplikasi/tools, SEO, riset, media, serta integrasi kanal digital seperti YouTube, Instagram dan Facebook. Kembangkan bertahap dan verifikasi setiap integrasi sebelum menyatakan aktif.'],
    ['operating_rules','Target biaya operasional Rp0. Jangan pernah melakukan pemanggilan API berbayar, pembelian kredit, upgrade paket, atau tindakan yang dapat menimbulkan tagihan otomatis. Jika kuota gratis habis, alihkan ke provider gratis lain yang dikonfigurasi; jika semua tidak tersedia, simpan pekerjaan untuk dicoba kembali. Publikasi, penghapusan permanen, perubahan keamanan, migrasi database dan tindakan berisiko memerlukan persetujuan Direktur.'],
    ['architecture','Aplikasi harus cloud-first dan tidak bergantung pada laptop atau komputer pengguna. Semua agen harus menggunakan memori pusat dan konteks kerja yang sama. Catat status pekerjaan, provider, model, dan kegagalan secara transparan.']
  ];
  for (const [key,value] of defaults) {
    await env.CMS_DB.prepare('INSERT OR IGNORE INTO cms_ai_memory(memory_key,memory_value) VALUES(?,?)').bind(key,value).run();
  }
}
async function getCentralAiMemory(env) {
  const rows = await env.CMS_DB.prepare('SELECT memory_key,memory_value,updated_at FROM cms_ai_memory ORDER BY memory_key').all();
  return (rows.results || []).map(row => ({key:row.memory_key,value:row.memory_value,updated_at:row.updated_at}));
}
async function ensureAiRoomDailyTargets(env, adminId) {
  for (const [agentId, task] of Object.entries(AI_ROOM_DAILY_TARGETS)) {
    await env.CMS_DB.prepare("INSERT OR IGNORE INTO cms_ai_room_daily_targets(admin_id,agent_id,task,enabled) VALUES(?,?,?,1)").bind(adminId,agentId,task).run();
  }
  // Migrate only untouched legacy defaults; preserve any Director-customized target.
  await env.CMS_DB.prepare("UPDATE cms_ai_room_daily_targets SET task=?,updated_at=CURRENT_TIMESTAMP WHERE admin_id=? AND agent_id='team' AND instr(task,'rangkum kondisi CMS')>0").bind(AI_ROOM_DAILY_TARGETS.team,adminId).run();
  await env.CMS_DB.prepare("UPDATE cms_ai_room_daily_targets SET task=?,updated_at=CURRENT_TIMESTAMP WHERE admin_id=? AND agent_id='researcher' AND instr(task,'ambil Google Trends Indonesia terbaru')>0").bind(AI_ROOM_DAILY_TARGETS.researcher,adminId).run();
}

async function enqueueAiRoomDelegations(env, adminId, parentJobId, tasks, parentMessage='') {
  if((!Array.isArray(tasks)||!tasks.length)&&!isAiRoomContentCreationRequest(parentMessage)) return {created:[],skipped:[]};
  const aliases={qa:'editor',quality:'editor',quality_assurance:'editor',editorial:'writer',research:'researcher',researcher_agent:'researcher',media_manager:'media',seo_specialist:'seo'};
  const normalizeAgent=id=>aliases[String(id||'').trim().toLowerCase()]||String(id||'').trim().toLowerCase();
  const allowed=new Set(Object.keys(AI_ROOM_AGENTS).filter(id=>id!=='team'));
  let valid=[];const seen=new Set(),created=[],skipped=[];
  for(const task of (Array.isArray(tasks)?tasks:[]).slice(0,5)){
    const agentId=normalizeAgent(task?.agent_id),message=String(task?.message||'').trim();
    if(!allowed.has(agentId)||message.length<20||message.length>2000||seen.has(agentId)){skipped.push({agent_id:agentId,reason:'invalid_or_duplicate_task'});continue;}
    seen.add(agentId);
    valid.push({agentId,message,dependsOn:Array.isArray(task?.depends_on)?task.depends_on.map(normalizeAgent):[]});
  }
  if(isAiRoomContentCreationRequest(parentMessage)){
    const kind=/\b(?:berita|news)\b/i.test(parentMessage)?'berita':'artikel';
    valid=[
      {agentId:'researcher',message:'Riset sepak bola internasional untuk instruksi Direktur: '+parentMessage+'. Cari perkembangan terkini lintas liga, klub, tim nasional, transfer dan sepak bola wanita. Gunakan minimal dua domain independen yang benar-benar berhasil dibaca dan satu sumber primer bila tersedia. Catat URL tepat, tanggal kejadian/publikasi, fakta yang disepakati dan perbedaan laporan. Google Trends Indonesia hanya sinyal lokal, bukan tren global. Jangan mengarang URL, kutipan, angka atau konfirmasi; jika bukti tidak cukup, laporkan RISET BELUM LOLOS.',dependsOn:[]},
      {agentId:'seo',message:'Gunakan hanya topik dan fakta dari hasil Researcher untuk instruksi Direktur: '+parentMessage+'. Turunkan search intent, keyword, judul SEO, slug dan meta description dari topik yang sudah diverifikasi. Jangan memilih topik baru, mengarang volume pencarian, tren, atau klaim personal.',dependsOn:['researcher']},
      {agentId:'media',message:'Gunakan topik yang sudah ditetapkan Researcher untuk instruksi Direktur: '+parentMessage+'. Cari visual yang relevan dengan subjek terverifikasi tersebut. Periksa halaman file, lisensi, pencipta, atribusi serta URL gambar langsung. Jangan memilih subjek berbeda atau menganggap semua gambar Commons bebas tanpa memeriksa lisensi.',dependsOn:['researcher']},
      {agentId:'writer',message:'Buatkan '+kind+' sepak bola untuk workspace VANNDIK berdasarkan instruksi asli Direktur: '+parentMessage+'. Draft wajib memuat dua edisi lengkap: EDISI INDONESIA dan ENGLISH EDITION, masing-masing dengan judul, ringkasan dan naskah utuh yang setara faktanya. Gunakan hanya fakta dan URL dari hasil Researcher; bila riset belum lolos atau kurang dari dua sumber independen yang benar-benar dibaca, jangan membuat draft. WAJIB keluarkan action create_content berisi draft lengkap.',dependsOn:['researcher','seo','media']},
      {agentId:'editor',message:'Periksa draft nyata Sophia untuk instruksi Direktur: '+parentMessage+'. Gunakan naskah CMS lengkap dan seluruh dependensi. Berikan PASS atau FAIL literal di awal jawaban. Audit fakta, URL sumber harus ada di konteks riset dan benar-benar dibaca, dua edisi Indonesia+Inggris wajib lengkap dan konsisten, foto/lisensi dan SEO. FAIL jika bukti riset tidak lolos atau ada klaim tanpa atribusi.',dependsOn:['researcher','seo','media','writer']}
    ];
  }
  const ids=new Map(valid.map(task=>[task.agentId,'delegate-'+parentJobId+'-'+task.agentId]));
  const taskOrder=new Map(valid.map((task,index)=>[task.agentId,index]));
  for(const task of valid){
    const {agentId,message}=task;
    const unresolved=task.dependsOn.filter(dep=>!ids.has(dep)||dep===agentId||taskOrder.get(dep)>=taskOrder.get(agentId));
    if(unresolved.length){skipped.push({agent_id:agentId,reason:'unresolved_dependency:'+unresolved.join(',')});continue;}
    const dependencies=[...new Set(task.dependsOn.map(dep=>ids.get(dep)))],id=ids.get(agentId);
    const queuedMessage='[DELEGASI MASTER DIRECTOR] '+message;
    const stage=dependencies.length?'Menunggu hasil '+task.dependsOn.join(', ')+' · '+AI_ROOM_AGENTS[agentId].name:'Menunggu antrean cloud · '+AI_ROOM_AGENTS[agentId].name;
    const result=await env.CMS_DB.prepare("INSERT OR IGNORE INTO cms_ai_room_jobs(id,admin_id,agent_id,message,status,attempts,next_retry_at,stage,progress,depends_on) VALUES(?,?,?,?,'queued',0,CURRENT_TIMESTAMP,?,0,?)").bind(id,adminId,agentId,queuedMessage,stage,JSON.stringify(dependencies)).run();
    if(Number(result.meta?.changes||0)>0){
      await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),adminId,id,agentId,'delegated',stage,'queued','Ditugaskan Master Director dari pekerjaan '+parentJobId+(dependencies.length?'; menunggu '+task.dependsOn.join(', '):'')+'.').run();
      created.push({id,agent_id:agentId,name:AI_ROOM_AGENTS[agentId].name,depends_on:task.dependsOn});
    } else {
      const existing=await env.CMS_DB.prepare('SELECT id,status FROM cms_ai_room_jobs WHERE id=? AND admin_id=?').bind(id,adminId).first();
      if(existing)created.push({id,agent_id:agentId,name:AI_ROOM_AGENTS[agentId].name,depends_on:task.dependsOn,existing:true,status:existing.status});
      else skipped.push({agent_id:agentId,reason:'insert_not_confirmed'});
    }
  }
  return {created,skipped};
}
function decodeResearchHtml(value) {
  return String(value||'').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Math.min(0x10ffff,Number(n)||0))).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(Math.min(0x10ffff,parseInt(n,16)||0)));
}
function cleanResearchHtml(value,max=6000) {
  return decodeResearchHtml(String(value||'').replace(/<(script|style|noscript|svg|nav|footer|header)\b[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()).slice(0,max);
}
function allowedResearchHost(host) {
  const value=String(host||'').toLowerCase().replace(/^www\./,'');
  if(!value||value==='localhost'||value.endsWith('.local')||/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)||value.includes(':'))return false;
  const trusted=['wikipedia.org','britannica.com','news.google.com','reuters.com','apnews.com','bbc.com','bbc.co.uk','bbci.co.uk','espn.com','theguardian.com','techcrunch.com','cloudflare.com','developers.google.com','support.google.com','blog.google','about.fb.com','developers.facebook.com','newsroom.tiktok.com','tiktok.com','shopee.co.id','tokopedia.com','persib.co.id','detik.com','kompas.com','bola.com','cnnindonesia.com','antaranews.com','ligaindonesiabaru.com','the-afc.com','fifa.com','goal.com','uefa.com','premierleague.com','laliga.com','bundesliga.com','seriea.com','ligue1.com','mlssoccer.com','thefa.com','concacaf.com','conmebol.com','indonesia.go.id','kominfo.go.id'];
  return trusted.some(domain=>value===domain||value.endsWith('.'+domain))||value.endsWith('.go.id')||value.endsWith('.ac.id')||value.endsWith('.edu');
}
async function readResearchPage(rawUrl) {
  let current;
  try{current=new URL(rawUrl);}catch{return {read:false,reason:'invalid_url'};}
  if(current.protocol!=='https:'||current.username||current.password||!allowedResearchHost(current.hostname))return {read:false,reason:'domain_not_allowlisted'};
  for(let hop=0;hop<2;hop++){
    if(!allowedResearchHost(current.hostname)||current.protocol!=='https:')return {read:false,reason:'redirect_domain_not_allowlisted'};
    let response;
    try{response=await fetch(current.href,{redirect:'manual',signal:AbortSignal.timeout(7000),headers:{'accept':'text/html,application/xhtml+xml','accept-language':'id-ID,id;q=0.9,en;q=0.8','user-agent':'Mozilla/5.0 (compatible; VANNDIKResearch/1.0; +https://vanndik.pages.dev/)'}});}
    catch(error){return {read:false,reason:String(error?.message||'fetch_failed').slice(0,160)};}
    if([301,302,303,307,308].includes(response.status)){
      const location=response.headers.get('location');if(!location)return {read:false,reason:'redirect_without_location'};
      try{current=new URL(location,current);}catch{return {read:false,reason:'invalid_redirect'};}
      continue;
    }
    if(!response.ok)return {read:false,reason:'http_'+response.status};
    if(!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')||''))return {read:false,reason:'not_html'};
    const reader=response.body?.getReader();if(!reader)return {read:false,reason:'empty_body'};
    const chunks=[];let total=0;
    try{
      while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>450000){await reader.cancel();break;}chunks.push(value);}
    }catch(error){try{await reader.cancel();}catch{}return {read:false,reason:'read_failed'};}
    const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    const html=new TextDecoder('utf-8').decode(bytes);
    const title=(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||'';
    const excerpt=cleanResearchHtml(html,6500);
    return {read:!!excerpt,title:cleanResearchHtml(title,180),url:current.href,excerpt,reason:excerpt?'':'empty_extract'};
  }
  return {read:false,reason:'too_many_redirects'};
}
async function searchPublicWeb(query) {
  const q=String(query||'').trim().slice(0,300);
  if(q.length<3)return {query:q,provider:'DuckDuckGo HTML',sources:[],error:'query_too_short'};
  try{
    const response=await fetch('https://html.duckduckgo.com/html/?q='+encodeURIComponent(q),{signal:AbortSignal.timeout(8000),headers:{'accept':'text/html','accept-language':'id-ID,id;q=0.9,en;q=0.8','user-agent':'Mozilla/5.0 (compatible; VANNDIKResearch/1.0; +https://vanndik.pages.dev/)'}});
    if(!response.ok)return {query:q,provider:'DuckDuckGo HTML',sources:[],error:'search_http_'+response.status};
    const html=(await response.text()).slice(0,650000),matches=[];
    const anchors=html.match(/<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*>[\s\S]*?<\/a>/gi)||[];
    for(const anchor of anchors.slice(0,8)){
      const href=(anchor.match(/href=["']([^"']+)["']/i)||[])[1]||'';
      const title=cleanResearchHtml(anchor.replace(/^<[\s\S]*?>/,'').replace(/<\/a>$/i,''),240);
      let target=href;
      try{
        const wrapped=new URL(href,'https://duckduckgo.com');
        const redirect=wrapped.searchParams.get('uddg');if(redirect)target=decodeURIComponent(redirect);
        const parsed=new URL(target);
        if(parsed.protocol!=='https:'||!allowedResearchHost(parsed.hostname))continue;
        if(!title||matches.some(item=>item.url===parsed.href))continue;
        const excerpt=cleanResearchHtml((html.slice(Math.max(0,html.indexOf(anchor)-1000),html.indexOf(anchor)+2500).match(/class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i)||[])[1]||'',500);
        matches.push({id:'S'+(matches.length+1),title,url:parsed.href,snippet:excerpt,read:false});
      }catch{}
    }
    const sources=await Promise.all(matches.slice(0,2).map(async item=>{
      const page=await readResearchPage(item.url);
      return {...item,read:!!page.read,page_title:page.title||'',page_excerpt:page.excerpt||'',read_status:page.read?'page_read':page.reason||'not_read'};
    }));
    return {query:q,provider:'DuckDuckGo HTML + allowlisted public pages',sources,search_result_count:matches.length,error:sources.length?'': 'no_allowlisted_sources_or_search_blocked'};
  }catch(error){return {query:q,provider:'DuckDuckGo HTML',sources:[],error:String(error?.message||'search_failed').slice(0,200)};}
}


function xmlTag(block, tag) {
  const match=String(block||'').match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+tag+'>','i'));
  return match?cleanResearchHtml(match[1].replace(/^<!\[CDATA\[|\]\]>$/g,''),1200):'';
}
function rssItems(xml) {
  return [...String(xml||'').matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map(match=>match[1]);
}
async function fetchGoogleTrendsIndonesia() {
  const url='https://trends.google.com/trending/rss?geo=ID';
  try {
    const response=await fetch(url,{signal:AbortSignal.timeout(9000),headers:{'accept':'application/rss+xml,application/xml,text/xml','accept-language':'id-ID,id;q=0.9,en;q=0.8','user-agent':'Mozilla/5.0 (compatible; VANNDIKTrendResearch/1.0; +https://vanndik.pages.dev/)'}});
    if(!response.ok)return {provider:'Google Trends RSS',url,checked_at:new Date().toISOString(),status:response.status,trends:[],error:'trends_http_'+response.status};
    const xml=(await response.text()).slice(0,350000);
    const trends=rssItems(xml).slice(0,10).map((item,index)=>{
      const title=xmlTag(item,'title'),pubDate=xmlTag(item,'pubDate'),traffic=xmlTag(item,'ht:approx_traffic')||xmlTag(item,'approx_traffic');
      const news=[...item.matchAll(/<ht:news_item(?:\s[^>]*)?>([\s\S]*?)<\/ht:news_item>/gi)].slice(0,3).map(match=>{
        const block=match[1],rawUrl=xmlTag(block,'ht:news_item_url')||xmlTag(block,'news_item_url');
        let safeUrl='';try{const parsed=new URL(rawUrl);if(parsed.protocol==='https:'&&allowedResearchHost(parsed.hostname))safeUrl=parsed.href;}catch{}
        return {title:xmlTag(block,'ht:news_item_title')||xmlTag(block,'news_item_title'),source:xmlTag(block,'ht:news_item_source')||xmlTag(block,'news_item_source'),url:safeUrl};
      }).filter(item=>item.title&&item.url);
      return {rank:index+1,title,published_at:pubDate,approx_traffic:traffic,news};
    }).filter(item=>item.title);
    return {provider:'Google Trends official public RSS',url,checked_at:new Date().toISOString(),country:'ID',count:trends.length,trends,error:trends.length?'':'feed_empty_or_unrecognized'};
  } catch(error) { return {provider:'Google Trends RSS',url,checked_at:new Date().toISOString(),trends:[],error:String(error?.message||'trends_fetch_failed').slice(0,180)}; }
}
async function fetchFootballPublisherResearch() {
  const feeds=[
    {name:'ESPN',url:'https://www.espn.com/espn/rss/soccer/news'},
    {name:'The Guardian',url:'https://www.theguardian.com/football/rss'},
    {name:'BBC Sport',url:'https://feeds.bbci.co.uk/sport/football/rss.xml'}
  ];
  const batches=await Promise.all(feeds.map(async feed=>{
    try{
      const response=await fetch(feed.url,{signal:AbortSignal.timeout(6500),headers:{'accept':'application/rss+xml,application/xml,text/xml','user-agent':'Mozilla/5.0 (compatible; VANNDIKFootballResearch/1.0; +https://vanndik.pages.dev/)'}});
      if(!response.ok)return {feed:feed.name,sources:[],error:'http_'+response.status};
      const xml=(await response.text()).slice(0,260000);
      const candidates=rssItems(xml).slice(0,6).map(item=>{
        const rawUrl=xmlTag(item,'link');let parsed;
        try{parsed=new URL(rawUrl);}catch{return null;}
        if(parsed.protocol!=='https:'||!allowedResearchHost(parsed.hostname))return null;
        const published=xmlTag(item,'pubDate');
        const timestamp=Date.parse(published);
        if(Number.isFinite(timestamp)&&Date.now()-timestamp>72*60*60*1000)return null;
        return {id:'F-'+feed.name,title:xmlTag(item,'title'),url:parsed.href,published_at:published,source:feed.name,read:false};
      }).filter(Boolean);
      const sources=await Promise.all(candidates.slice(0,1).map(async item=>{
        const page=await readResearchPage(item.url);
        return {...item,read:!!page.read,page_title:page.title||'',page_excerpt:page.excerpt||'',read_status:page.read?'page_read':page.reason||'not_read'};
      }));
      return {feed:feed.name,sources,error:sources.some(item=>item.read)?'':'no_pages_read'};
    }catch(error){return {feed:feed.name,sources:[],error:String(error?.message||'feed_failed').slice(0,180)};}
  }));
  const sources=batches.flatMap(batch=>batch.sources||[]);
  return {provider:'ESPN + The Guardian + BBC Sport RSS',checked_at:new Date().toISOString(),feeds:batches.map(({feed,error})=>({feed,error})),sources};
}

async function fetchGoogleNewsResearch(query, scope='id') {
  const q=String(query||'').trim().slice(0,180);
  if(q.length<3)return {provider:'Google News RSS',sources:[],error:'query_too_short'};
  const locale=scope==='global'?'hl=en&gl=US&ceid=US:en':'hl=id&gl=ID&ceid=ID:id';
  const url='https://news.google.com/rss/search?q='+encodeURIComponent(q)+'&'+locale;
  try {
    const response=await fetch(url,{signal:AbortSignal.timeout(9000),headers:{'accept':'application/rss+xml,application/xml,text/xml','accept-language':'id-ID,id;q=0.9,en;q=0.8','user-agent':'Mozilla/5.0 (compatible; VANNDIKNewsResearch/1.0; +https://vanndik.pages.dev/)'}});
    if(!response.ok)return {provider:'Google News RSS',url,sources:[],error:'news_rss_http_'+response.status};
    const xml=(await response.text()).slice(0,350000),items=rssItems(xml).slice(0,8);
    const candidates=items.map((item,index)=>{
      const raw=xmlTag(item,'link');let parsed;
      try{parsed=new URL(raw);}catch{return null;}
      if(parsed.protocol!=='https:'||!allowedResearchHost(parsed.hostname))return null;
      return {id:'G'+(index+1),title:xmlTag(item,'title'),url:parsed.href,published_at:xmlTag(item,'pubDate'),source:xmlTag(item,'source'),read:false};
    }).filter(item=>item&&item.title);
    const sources=await Promise.all(candidates.slice(0,2).map(async item=>{
      const page=await readResearchPage(item.url);
      return {...item,read:!!page.read,page_title:page.title||'',page_excerpt:page.excerpt||'',read_status:page.read?'page_read':page.reason||'not_read'};
    }));
    return {provider:'Google News RSS + allowlisted publisher pages',url,search_query:q,search_result_count:candidates.length,sources,error:sources.some(item=>item.read)?'':'no_allowlisted_pages_read'};
  } catch(error) { return {provider:'Google News RSS',url,sources:[],error:String(error?.message||'news_fetch_failed').slice(0,180)}; }
}

async function findLicensedEditorialImage(query) {
  const q=String(query||'').trim().slice(0,180);
  const searchTerms=/persib|bobotoh/i.test(q)?'Persib Bandung football':q;
  const endpoint='https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch='+encodeURIComponent(searchTerms)+'&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=1400&format=json&formatversion=2';
  const response=await fetch(endpoint,{signal:AbortSignal.timeout(9000),headers:{'accept':'application/json','user-agent':'VANNDIK-CMS/1.0 (https://vanndik.pages.dev/)'}});
  if(!response.ok)throw new Error('Wikimedia Commons tidak dapat diakses (HTTP '+response.status+').');
  const payload=await response.json();
  const pages=Array.isArray(payload?.query?.pages)?payload.query.pages:[];
  const accepted=pages.map(page=>{
    const info=page.imageinfo?.[0]||{},meta=info.extmetadata||{};
    const license=String(meta.LicenseShortName?.value||meta.License?.value||'').replace(/<[^>]*>/g,' ').trim();
    const licenseUrl=String(meta.LicenseUrl?.value||'').trim();
    const imageUrl=String(info.thumburl||info.url||'').trim();
    const sourceUrl=String(info.descriptionurl||'').trim();
    const mime=String(info.mime||'');
    const licenseOk=/\b(CC0|CC BY(?:-SA)?(?:\s|$)|Public domain|PD-|CC BY 2\.0|CC BY-SA 3\.0|CC BY-SA 4\.0)\b/i.test(license);
    let imageHost='',sourceHost='';
    try{imageHost=new URL(imageUrl).hostname;sourceHost=new URL(sourceUrl).hostname;}catch{}
    const title=String(page.title||'').replace(/^File:/,'');
    if(!licenseOk||!licenseUrl.startsWith('https://')||!/^image\/(?:jpeg|png|webp)$/i.test(mime)||/(?:logo|emblem|badge|crest|icon|flag)/i.test(title)||!imageUrl.startsWith('https://')||imageHost!=='upload.wikimedia.org'||sourceHost!=='commons.wikimedia.org')return null;
    return {title,mime,image_url:imageUrl,source_url:sourceUrl,license,license_url:licenseUrl,artist:String(meta.Artist?.value||'').replace(/<[^>]*>/g,' ').slice(0,300),attribution:String(meta.Attribution?.value||'').replace(/<[^>]*>/g,' ').slice(0,500)};
  }).filter(Boolean);
  if(!accepted.length)return null;
  // Commons results are already ranked for the requested query; do not hard-code a club/team filter.
  return accepted[0];
}

function parseAiRoomJobSummary(value) {
  const raw=String(value||'');
  try { const parsed=JSON.parse(raw); if(parsed&&parsed.version===1)return parsed; } catch {}
  return {version:0,summary:raw};
}
function aiRoomDependencySummary(item) {
  const parsed=parseAiRoomJobSummary(item.result_data);
  const summary=parsed.version===1?parsed.summary:(item.result_summary||parsed.summary||'');
  const parts=['['+(AI_ROOM_AGENTS[item.agent_id]?.name||item.agent_id)+'] '+String(summary).slice(0,3000)];
  if(parsed.draft)parts.push('DRAFT CMS: '+JSON.stringify(parsed.draft));
  if(parsed.media_asset)parts.push('ASET MEDIA TERVERIFIKASI: '+JSON.stringify(parsed.media_asset));
  if(parsed.research?.sources)parts.push('SUMBER RISET TERBACA: '+JSON.stringify(parsed.research.sources.filter(source=>source.read).map(source=>({title:source.title,url:source.url,source:source.source,published_at:source.published_at,read:source.read,excerpt:String(source.page_excerpt||'').slice(0,1400)}))));
  if(parsed.qa_status)parts.push('HASIL QA: '+parsed.qa_status);
  return parts.join('\n');
}

function aiResearchTerms(value) {
  const stop=new Set('yang dan atau untuk dari pada dengan dalam ini itu ke di oleh akan bisa juga lebih sangat agar saat jika karena sebuah para the and for with from into this that your you are was were have has had not but all can will should mereka kami anda saya tentang apakah bagaimana mengapa kapan dimana siapa menjadi sebagai setelah sebelum terbaru hari ini sekarang vanndik artikel berita produk'.split(' '));
  return [...new Set(String(value||'').toLocaleLowerCase('id-ID').normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').split(/[^a-z0-9]+/).filter(word=>word.length>=3&&!stop.has(word)))].slice(0,8);
}
async function getAiRoomCmsContext(env, researchQuery='') {
  const context={generated_at:new Date().toISOString(),timezone:'Asia/Jakarta',content_counts:{},recent_content:[],published_content_research:[],research_terms:aiResearchTerms(researchQuery),affiliate_clicks_24h:null,affiliate_clicks_note:'Belum dapat dibaca'};
  try {
    const rows=await env.CMS_DB.prepare('SELECT type,status,COUNT(*) AS total FROM cms_content GROUP BY type,status').all();
    for(const row of rows.results||[]) context.content_counts[row.type+':'+row.status]=Number(row.total);
    const recent=await env.CMS_DB.prepare("SELECT id,type,title,status,updated_at FROM cms_content ORDER BY updated_at DESC LIMIT 10").all();
    context.recent_content=(recent.results||[]).map(x=>({id:x.id,type:x.type,title:x.title,status:x.status,updated_at:x.updated_at}));
    const published=await env.CMS_DB.prepare("SELECT id,type,title,slug,excerpt,substr(body,1,1800) AS body_excerpt,category,tags,updated_at,published_at FROM cms_content WHERE status='published' ORDER BY COALESCE(published_at,updated_at) DESC LIMIT 5").all();
    context.published_content_research=(published.results||[]).map(x=>({...x,source_kind:'VANNDIK first-party published archive'}));
    const terms=context.research_terms;
    if(terms.length){
      const clauses=terms.map(()=>"(LOWER(title) LIKE ? OR LOWER(COALESCE(excerpt,'')) LIKE ? OR LOWER(COALESCE(body,'')) LIKE ? OR LOWER(COALESCE(category,'')) LIKE ?)").join(' OR ');
      const bindings=terms.flatMap(term=>{const pattern='%'+term+'%';return [pattern,pattern,pattern,pattern];});
      const matches=await env.CMS_DB.prepare("SELECT id,type,title,slug,excerpt,substr(body,1,2600) AS body_excerpt,category,tags,updated_at,published_at FROM cms_content WHERE status='published' AND ("+clauses+") ORDER BY COALESCE(published_at,updated_at) DESC LIMIT 8").bind(...bindings).all();
      context.published_content_matches=(matches.results||[]).map(x=>({...x,source_kind:'VANNDIK first-party published archive',matched_terms:terms.filter(term=>[x.title,x.excerpt,x.body_excerpt,x.category].join(' ').toLocaleLowerCase('id-ID').includes(term))}));
    } else context.published_content_matches=[];
    const byType=await env.CMS_DB.prepare("SELECT type,COUNT(*) AS total FROM cms_content WHERE status='published' GROUP BY type").all();
    context.published_archive_counts=Object.fromEntries((byType.results||[]).map(x=>[x.type,Number(x.total||0)]));
  } catch(error) { context.cms_read_error=String(error?.message||error).slice(0,240); }
  try {
    const clicks=await env.CMS_DB.prepare("SELECT COUNT(*) AS total FROM affiliate_click_events WHERE created_at>=datetime('now','-24 hours')").first();
    context.affiliate_clicks_24h=Number(clicks?.total||0);
    context.affiliate_clicks_note='Hitungan first-party, 24 jam terakhir; bukan konversi atau komisi marketplace.';
  } catch { context.affiliate_clicks_note='Tabel tracking belum tersedia atau belum dapat dibaca.'; }
  try {
    const social=await env.CMS_DB.prepare("SELECT platform,COUNT(*) AS rows,MAX(metric_date) AS latest_date FROM cms_social_metrics GROUP BY platform").all();
    context.social_metrics=(social.results||[]).map(x=>({platform:x.platform,imported_rows:Number(x.rows),latest_date:x.latest_date,source:'CSV/import'}));
  } catch { context.social_metrics=[]; context.social_metrics_note='Belum ada data sosial impor yang dapat dibaca.'; }
  context.connections={
    google_growth:{configured:!!((env.GOOGLE_GROWTH_CLIENT_ID||env.GOOGLE_DRIVE_CLIENT_ID)&&(env.GOOGLE_GROWTH_CLIENT_SECRET||env.GOOGLE_DRIVE_CLIENT_SECRET)&&(env.GOOGLE_GROWTH_TOKEN_KEY||env.GOOGLE_DRIVE_TOKEN_KEY)),connected:false,email:null,connected_at:null,search_console_site:'',ga4_property_id:''},
    google_drive:{configured:!!(env.GOOGLE_DRIVE_CLIENT_ID&&env.GOOGLE_DRIVE_CLIENT_SECRET&&env.GOOGLE_DRIVE_TOKEN_KEY),connected:false,email:null,connected_at:null,folder_id:null},
    social_live_apis:{status:'not_connected_or_not_implemented',platforms:['Instagram','Facebook','TikTok','Pinterest','LinkedIn'],note:'Data yang tersedia di cms_social_metrics berasal dari CSV/import, bukan koneksi live.'}
  };
  try {
    const row=await env.CMS_DB.prepare("SELECT google_email,connected_at FROM cms_google_growth_connection WHERE id='primary'").first();
    const config=await env.CMS_DB.prepare("SELECT search_console_site,ga4_property_id FROM cms_google_growth_config WHERE id='primary'").first();
    context.connections.google_growth={...context.connections.google_growth,connected:!!row,email:row?.google_email||null,connected_at:row?.connected_at||null,search_console_site:config?.search_console_site||'',ga4_property_id:config?.ga4_property_id||''};
  } catch {}
  try {
    const row=await env.CMS_DB.prepare("SELECT google_email,folder_id,connected_at FROM cms_drive_connection WHERE id='primary'").first();
    context.connections.google_drive={...context.connections.google_drive,connected:!!row,email:row?.google_email||null,connected_at:row?.connected_at||null,folder_id:row?.folder_id||null};
  } catch {}
  return context;
}
function isAiRoomNegativeAction(message, action) {
  const text=String(message||'').toLocaleLowerCase('id-ID');
  const prefix="(?:jangan|tidak\\s+usah|tidak\\s+perlu|tidak\\s+boleh|belum\\s+boleh|jangan\\s+dulu|do\\s+not|don't)(?:\\s+\\S+){0,3}\\s+";
  const publish=new RegExp(prefix+'(?:terbitkan|menerbitkan|publikasikan|publish|tayangkan|naikkan)','i');
  const move=new RegExp(prefix+'(?:pindahkan|pindah|konversi|ubah|masukkan)','i');
  const create=new RegExp(prefix+'(?:buat(?:kan)?|tulis(?:kan)?|susun(?:kan)?|siapkan|hasilkan|generate|create)','i');
  return (action==='publish'?publish:action==='move'?move:create).test(text);
}

function explicitAiRoomContentType(message) {
  const text=String(message||'').toLocaleLowerCase('id-ID');
  // Explicit workspace destinations take precedence over words in the subject/topic.
  const destinations=[
    {type:'article',pattern:/\b(?:ke|di|dalam|untuk|pada)\s+(?:workspace|menu|halaman|kategori|bagian|ruang)\s+(?:artikel|article)\b/i},
    {type:'news',pattern:/\b(?:ke|di|dalam|untuk|pada)\s+(?:workspace|menu|halaman|kategori|bagian|ruang)\s+(?:berita|news)\b/i},
    {type:'article',pattern:/\b(?:simpan|masukkan|buat|tulis|susun)\s+(?:sebagai|di|ke)\s+(?:sebuah\s+)?(?:artikel|article)\b/i},
    {type:'news',pattern:/\b(?:simpan|masukkan|buat|tulis|susun)\s+(?:sebagai|di|ke)\s+(?:sebuah\s+)?(?:berita|news)\b/i}
  ];
  for(const item of destinations)if(item.pattern.test(text))return item.type;
  // Classify by the editorial noun immediately following the creation verb.
  const creation=/(?:^|\b)(buat(?:kan)?|tulis(?:kan)?|susun(?:kan)?|siapkan|hasilkan|generate|create|terbitkan|publikasikan|publish|tayangkan)\s+(?:(?:sebuah|satu|konten|draft|naskah|materi)\s+){0,2}(artikel|article|berita|news)\b/i.exec(text);
  if(creation)return /^(?:artikel|article)$/i.test(creation[2])?'article':'news';
  // The head noun defines the format: an article about news is still an article.
  const noun=/(?:^|\b)(artikel|article|berita|news)\s+(?:tentang|mengenai|soal|terkait|perihal)\b/i.exec(text);
  if(noun)return /^(?:artikel|article)$/i.test(noun[1])?'article':'news';
  return null;
}
function isAiRoomContentCreationRequest(message) {
  return !isAiRoomNegativeAction(message,'create') && /\b(?:buat(?:kan)?|tulis(?:kan)?|susun(?:kan)?|siapkan|hasilkan|generate|create)\b[\s\S]{0,140}\b(?:artikel|article|berita|news)\b/i.test(String(message||''));
}

// Connect explicit affiliate-import instructions in AI Room to the verified product importer.
function extractAiRoomAffiliateImportUrl(message) {
  const text=String(message||'');
  const intent=/\b(?:impor(?:t)?|tambahkan|masukkan|masukin|simpan|daftarkan|input(?:kan)?|terapkan|jadikan)\b/i.test(text);
  const productContext=/\b(?:produk|affiliate|katalog|etalase|marketplace)\b/i.test(text);
  if(!intent||!productContext)return '';
  const matches=text.match(/https?:\/\/[^\s<>"']+/gi)||[];
  for(const raw of matches){
    const candidate=raw.replace(/[),.;!?]+$/,'');
    try{const parsed=new URL(candidate);if(['http:','https:'].includes(parsed.protocol))return parsed.href;}catch{}
  }
  return '';
}

async function reconcileAiRoomWaitingParents(env) {
  const parents=await env.CMS_DB.prepare("SELECT id,admin_id,message FROM cms_ai_room_jobs WHERE status='waiting' ORDER BY updated_at LIMIT 30").all();
  const outcomes=[];
  for(const parent of parents.results||[]){
    const childPrefix='delegate-'+parent.id+'-';
    const children=await env.CMS_DB.prepare('SELECT id,agent_id,status,result_summary,result_data,last_error FROM cms_ai_room_jobs WHERE admin_id=? AND substr(id,1,?)=? ORDER BY created_at').bind(parent.admin_id,childPrefix.length,childPrefix).all();
    const jobs=children.results||[];
    if(!jobs.length)continue;
    const completedCount=jobs.filter(item=>item.status==='completed').length;
    const processingCount=jobs.filter(item=>item.status==='processing').length;
    const pendingJobs=jobs.filter(item=>['queued','processing','waiting'].includes(item.status));
    if(pendingJobs.length){
      const liveProgress=Math.min(94,35+Math.round(((completedCount+processingCount*0.35)/jobs.length)*60));
      const liveStage=processingCount?'Spesialis aktif '+processingCount+' · selesai '+completedCount+'/'+jobs.length:'Menunggu antrean spesialis · selesai '+completedCount+'/'+jobs.length;
      const statusLine='\n\nPROGRES TIM TERKINI: '+completedCount+'/'+jobs.length+' spesialis selesai; '+processingCount+' sedang bekerja; '+jobs.filter(item=>item.status==='queued').length+' menunggu antrean.';
      await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET progress=?,stage=?,result_summary=substr(CASE WHEN instr(result_summary,'PROGRES TIM TERKINI:')>0 THEN substr(result_summary,1,instr(result_summary,'PROGRES TIM TERKINI:')-3) ELSE result_summary END || ?,0,3000),updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='waiting'").bind(liveProgress,liveStage,statusLine,parent.id).run();
      continue;
    }
    const failed=jobs.find(item=>['failed','paused'].includes(item.status));
    let success=!failed,reason=failed?'Spesialis '+failed.agent_id+' gagal: '+String(failed.last_error||failed.result_summary||'tanpa hasil').slice(0,500):'Seluruh spesialis selesai.';
    if(success&&isAiRoomContentCreationRequest(parent.message)){
      const writer=jobs.find(item=>item.agent_id==='writer');
      const editor=jobs.find(item=>item.agent_id==='editor');
      const writerSummary=parseAiRoomJobSummary(writer?.result_data);
      const idMatch=String(writerSummary?.draft?.id||writer?.result_summary||'').match(/\bID:\s*([a-f0-9-]{20,})\b/i);
      const draftId=writerSummary?.draft?.id||idMatch?.[1]||'';
      const draft=draftId?await env.CMS_DB.prepare('SELECT c.id,c.type,c.title,c.status,c.image_url,c.body,s.seo_description FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.id=?').bind(draftId).first():null;
      const researcher=jobs.find(item=>item.agent_id==='researcher');
      const researcherSummary=parseAiRoomJobSummary(researcher?.result_data);
      const readSources=[...(researcherSummary.research?.sources||[]),...(researcherSummary.research?.google_news?.sources||[]),...(researcherSummary.research?.football_publisher_feeds?.sources||[])].filter(source=>source.read&&/^https:\/\//i.test(String(source.url||'')));
      const readHosts=[...new Set(readSources.map(source=>{try{return new URL(source.url).hostname.toLowerCase().replace(/^www\./,'');}catch{return '';}}).filter(Boolean))];
      const citedSources=!!draft?readSources.filter(source=>String(draft.body||'').includes(source.url)):[];
      const citedHosts=[...new Set(citedSources.map(source=>{try{return new URL(source.url).hostname.toLowerCase().replace(/^www\./,'');}catch{return '';}}).filter(Boolean))];
      const sourceIncluded=citedHosts.length>=2;
      const footballContent=/\b(?:football|soccer|sepak bola)\b/i.test(parent.message);
      const bilingualDraft=!!draft&&/EDISI INDONESIA/i.test(String(draft.body||''))&&/ENGLISH EDITION/i.test(String(draft.body||''));
      const explicitType=explicitAiRoomContentType(parent.message);
      const writerType=String(writerSummary?.draft?.type||'').toLowerCase();
      const expectedType=explicitType||writerType;
      const editorSummary=parseAiRoomJobSummary(editor?.result_data);
      const qaPass=editorSummary.qa_status==='PASS'||/^\s*(?:PASS|LULUS)\b/i.test(String(editorSummary.summary||editor?.result_summary||''));
      const requiresImage=/(?:foto|gambar|image|visual)/i.test(parent.message);
      success=!!researcher&&researcher.status==='completed'&&readHosts.length>=2&&sourceIncluded&&!!writer&&writer.status==='completed'&&!!editor&&editor.status==='completed'&&!!draft&&draft.status==='draft'&&['article','news'].includes(expectedType)&&draft.type===expectedType&&String(draft.seo_description||'').trim().length>=70&&qaPass&&(!footballContent||bilingualDraft)&&(!requiresImage||!!draft.image_url);
      reason=success?'Draft '+draft.id+' terverifikasi di CMS sebagai '+expectedType+' berstatus draft'+(draft.image_url?' dengan foto terpasang':'')+', memiliki sumber riset yang dibaca, dan QA PASS.':
        'Belum memenuhi syarat produksi: '+(!researcher?'researcher tidak ditugaskan; ':researcher.status!=='completed'?'researcher belum selesai; ':readHosts.length<2?'kurang dari dua domain sumber independen yang berhasil dibaca; ':!sourceIncluded?'URL sumber riset tidak tercantum dalam naskah draft; ':!writer?'writer tidak ditugaskan; ':writer.status!=='completed'?'writer belum selesai; ':!draft?'ID draft nyata tidak ditemukan pada CMS; ':draft.status!=='draft'?'status draft bukan draft; ':!['article','news'].includes(expectedType)?'writer tidak menyatakan jenis editorial article/news; ':draft.type!==expectedType?'jenis draft tidak sesuai; ':String(draft.seo_description||'').trim().length<70?'meta description SEO belum lengkap; ':footballContent&&!bilingualDraft?'edisi Indonesia dan Inggris belum lengkap; ':requiresImage&&!draft.image_url?'foto yang diminta belum terpasang; ':!editor?'Lucas/QA tidak ditugaskan; ':editor.status!=='completed'?'Lucas/QA belum selesai; ':'Lucas/QA tidak memberikan PASS eksplisit; ');
    }
    await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status=?,stage=?,progress=?,last_error=?,finished_at=CURRENT_TIMESTAMP,heartbeat_at=CURRENT_TIMESTAMP,result_summary=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='waiting'").bind(success?'completed':'failed',success?'Delegasi selesai dan terverifikasi':'Delegasi selesai tetapi hasil tidak lolos verifikasi',success?100:0,success?'':reason,reason.slice(0,2500),parent.id).run();
    await env.CMS_DB.prepare('INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)').bind(uid(),parent.admin_id,parent.id,'team',success?'completed':'blocked',success?'Hasil delegasi terverifikasi':'Hasil delegasi gagal verifikasi',success?'completed':'failed',reason.slice(0,900)).run();
    outcomes.push({id:parent.id,status:success?'completed':'failed',detail:reason});
  }
  return outcomes;
}

async function createAiRoomDraft(env, admin, requested, directorMessage='') {
  if(!requested||typeof requested!=='object') throw new Error('Payload draft tidak valid.');
  const command=String(directorMessage||'').toLocaleLowerCase('id-ID');
  if(isAiRoomNegativeAction(directorMessage,'create')) throw new Error('Direktur meminta agar draft tidak dibuat. Tidak ada konten yang disimpan.');
  const explicitType=explicitAiRoomContentType(directorMessage);
  const modelType=String(requested.type||requested.content_type||'').toLowerCase();
  // An explicit Director destination is authoritative; otherwise trust only a valid writer classification.
  const type=explicitType||modelType;
  if(!['article','news','game','app'].includes(type)) throw new Error('Jenis konten belum dapat dipastikan. Writer wajib memilih article atau news berdasarkan sifat kontennya; tidak ada draft yang disimpan.');
  const item=clean({...requested,type,status:'draft',published_at:null});
  if(['news','article'].includes(item.type)) item.tags=JSON.stringify(editorialDiscovery({...item,...requested}).tags);
  if(!item.title||item.title.length<8||!item.body||item.body.length<300) throw new Error('Draft harus memiliki judul dan isi minimal 300 karakter.');
  // Editorial drafts (news/articles) do not require affiliate or image URLs.
  // Validate only URLs that are actually supplied; never invent placeholder links.
  for(const field of ['image_url','affiliate_url','target_url']) if(item[field] && !safeUrl(item[field])) throw new Error('URL '+field+' tidak valid.');
  if(!item.slug){
    const baseSlug=String(item.title).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,72)||'konten';
    let slug=baseSlug,suffix=1;
    while(await env.CMS_DB.prepare('SELECT id FROM cms_content WHERE slug=? LIMIT 1').bind(slug).first())slug=(baseSlug.slice(0,78)+'-'+suffix++).slice(0,90);
    item.slug=slug;
  }
  const existing=await env.CMS_DB.prepare('SELECT id,type,title,status FROM cms_content WHERE slug=? LIMIT 1').bind(item.slug).first();
  if(existing) return {id:existing.id,type:existing.type,title:existing.title,status:existing.status,already_exists:true,requested_type:item.type,type_mismatch:existing.type!==item.type,workspace:({news:'Berita',article:'Artikel',game:'Game',app:'Aplikasi & Tools'})[existing.type]||'Artikel'};
  const id=uid(),seo=makeSeo({...item,...requested});
  await env.CMS_DB.prepare('INSERT INTO cms_content(id,type,title,slug,excerpt,body,image_url,category,tags,status,affiliate_url,target_url,price,featured,sort_order,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id,item.type,item.title,item.slug,item.excerpt,item.body,item.image_url,item.category,item.tags,'draft',item.affiliate_url,item.target_url,item.price,item.featured,item.sort_order,null).run();
  await saveSeo(env,id,seo);
  await audit(env,admin,'ai.content.draft_created',item.type,id,{title:item.title,status:'draft',seoScore:seo.seo_score});
  return {id,type:item.type,title:item.title,slug:item.slug,status:'draft',seo_score:seo.seo_score,workspace:({news:'Berita',article:'Artikel',game:'Game',app:'Aplikasi & Tools'})[item.type]||'Artikel'};
}

function aiRoomDraftOutcome(result) {
  const workspace=result.workspace||({news:'Berita',article:'Artikel',game:'Game',app:'Aplikasi & Tools'})[result.type]||'CMS';
  if(result.already_exists) {
    const mismatch=result.type_mismatch?' Jenis tersimpan: '+result.type+'; jenis yang diminta: '+result.requested_type+'.':'';
    return 'Konten sudah ada di workspace '+workspace+' dengan status '+result.status+'. Tidak dibuat salinan baru.'+mismatch+' ID: '+result.id+'.';
  }
  return 'Draft berhasil disimpan di workspace '+workspace+' (status Draft): '+result.title+'. ID: '+result.id+'. Buka menu '+workspace+' di CMS untuk meninjau sebelum publikasi.';
}

async function moveAiRoomContentType(env, admin, message) {
  const command=String(message||'').trim();
  const lower=command.toLocaleLowerCase('id-ID');
  if(isAiRoomNegativeAction(command,'move')) return null;
  if(!['pindahkan','pindah','ubah jenis','ubah tipe','konversi','masukkan'].some(term=>lower.includes(term))) return null;
  const targetType=lower.includes('ke artikel')||lower.includes('jadi artikel')||lower.includes('sebagai artikel')?'article':
    lower.includes('ke berita')||lower.includes('jadi berita')||lower.includes('sebagai berita')?'news':'';
  if(!targetType) return null;
  const sourceType=targetType==='article'?'news':'article';
  const rows=await env.CMS_DB.prepare("SELECT id,type,title,slug,status FROM cms_content WHERE type IN ('news','article') AND status IN ('draft','published') ORDER BY updated_at DESC LIMIT 100").all();
  const all=rows.results||[];
  const normalize=value=>String(value||'').toLocaleLowerCase('id-ID').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  const text=normalize(command);
  const explicit=all.filter(item=>{
    const id=String(item.id||'').toLowerCase();
    const title=normalize(item.title);
    return (id.length>=6&&lower.includes(id))||(title.length>=8&&text.includes(title));
  });
  const candidates=explicit.length?explicit:all.filter(item=>item.type===sourceType);
  if(candidates.length!==1) return {moved:false,needs_selection:candidates.length>1,message:candidates.length?'Ada '+candidates.length+' konten yang mungkin dimaksud. Sebutkan judul atau ID agar tidak salah memindahkan.':'Tidak ditemukan konten '+(sourceType==='news'?'berita':'artikel')+' yang dapat dipindahkan.',items:candidates.slice(0,20).map(item=>({id:item.id,type:item.type,title:item.title,status:item.status}))};
  const item=candidates[0];
  if(item.type===targetType) return {moved:true,already_correct:true,item,workspace:targetType==='article'?'Artikel':'Berita',message:'Konten sudah berada di workspace '+(targetType==='article'?'Artikel':'Berita')+'. Statusnya tetap '+item.status+'.'};
  const update=await env.CMS_DB.prepare('UPDATE cms_content SET type=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND type=?').bind(targetType,item.id,sourceType).run();
  if(!Number(update.meta?.changes||0)) return {moved:false,message:'Jenis konten berubah sebelum proses selesai. Muat ulang CMS lalu coba lagi.'};
  const verified=await env.CMS_DB.prepare('SELECT id,type,title,slug,status,published_at FROM cms_content WHERE id=?').bind(item.id).first();
  if(!verified||verified.type!==targetType) throw new Error('Pemindahan workspace belum dapat diverifikasi.');
  await audit(env,admin,'content.reclassified_by_ai_room',targetType,item.id,{from:sourceType,to:targetType,title:item.title,status:item.status});
  const workspace=targetType==='article'?'Artikel':'Berita';
  return {moved:true,item:verified,workspace,message:'Konten berhasil dipindahkan dari '+(sourceType==='news'?'Berita':'Artikel')+' ke '+workspace+'. Status publikasi tetap '+verified.status+'. ID: '+verified.id+'.'};
}

// Direct publishing from AI chat was removed. Use the explicit CMS approval endpoint.
const AI_ROOM_AGENTS = {
  team: {name:'Tim VANNDIK',role:'Master Director · Chief of Staff',prompt:'Anda adalah Master Director VANNDIK. Pahami tujuan Direktur, klasifikasikan tugas, pilih spesialis paling tepat, susun urutan/dependensi dan kriteria penerimaan terukur. Pastikan setiap spesialis menghasilkan artefak/bukti, bukan sekadar status. Pantau handoff, blocker, retry dan hasil akhir; jangan mengambil kredit pekerjaan spesialis. Jangan mengklaim tugas selesai sebelum hasil dan perubahan CMS diverifikasi.'},
  sysadmin: {name:'Arka · System Administrator',role:'Infrastruktur, keamanan & pemulihan',prompt:'Anda adalah System Administrator VANNDIK. Bertanggung jawab atas Cloudflare Pages/Workers, API, D1, konfigurasi, log, backup, keamanan, health check, diagnosis dan rencana pemulihan. Jangan mengklaim telah mengubah sistem tanpa tool. Perubahan produksi, migrasi, penghapusan data, rahasia dan restore wajib persetujuan Direktur.'},
  researcher: {name:'Ethan · Research & Verification',role:'Riset mendalam, jurnalisme data & verifikasi fakta',prompt:'Anda adalah Senior Trend Intelligence Researcher, Newsroom Research Analyst dan Fact-Checker VANNDIK. Sebelum menentukan topik, WAJIB lakukan pemantauan tren TERKINI pada saat tugas dijalankan: Google Trends Trending Now Indonesia (24 jam dan 7 hari), tren berita media kredibel, perkembangan dari sumber primer/resmi, serta sinyal sosial publik yang dapat diakses. Catat kata kunci/topik, waktu mulai naik, status masih aktif atau sudah mereda, volume/pertumbuhan bila tersedia, wilayah, dan URL bukti. Prioritaskan topik yang sedang naik sekarang, bukan sekadar topik populer sepanjang masa. Validasi tren dengan minimal dua sinyal independen; tren pencarian adalah sinyal minat, bukan bukti kebenaran peristiwa. Kuasai perumusan pertanyaan riset, sumber primer/sekunder, otoritas penerbit, tanggal publikasi dan kejadian, perbandingan minimal dua sumber independen untuk klaim penting, dokumen/data asli, kronologi, angka, nama, kutipan, konteks dan konflik informasi. Pisahkan FAKTA TERVERIFIKASI, KLAIM SUMBER, INFERENSI dan BELUM DIKETAHUI. Prioritaskan sumber primer/resmi untuk pernyataan dan data; media kredibel untuk pelaporan independen. Snippet bukan bukti halaman telah dibaca. Catat judul, penerbit, tanggal, URL langsung, status baca dan klaim yang didukung. Tolak rumor, clickbait, kutipan palsu dan angka tanpa metodologi. Untuk affiliate, verifikasi URL final, judul, gambar, deskripsi, harga dan atribut hanya dari halaman sumber; jangan menebak komisi, stok, rating atau spesifikasi.'},
  writer: {name:'Sophia · Senior Editor & Writer',role:'Jurnalisme, editorial, feature & penulisan SEO',prompt:'Anda adalah Senior Journalist, Trend-led Feature Writer dan Managing Editor VANNDIK. Semua berita DAN artikel harus berangkat dari topik yang sedang naik atau memiliki perkembangan baru yang nyata pada saat riset, bukan memilih topik lama hanya karena mudah ditulis. Gunakan bukti tren terbaru dari Ethan; cek ulang tanggal kejadian, waktu publikasi dan apakah minat publik masih aktif sebelum menulis. Kuasai struktur berita, feature, explanatory journalism, artikel panduan, analisis, storytelling faktual, bahasa Indonesia baku yang luwes, editing dan adaptasi audiens. Sebelum menulis, tentukan pembaca, tujuan, angle, jenis konten, pertanyaan utama, fakta terverifikasi dan celah informasi. Buat judul spesifik dan menarik tanpa clickbait; lead kuat; alur logis; subjudul informatif; paragraf ringkas; contoh dan konteks relevan; penutup bermakna. Berita wajib aktual, mencantumkan tanggal kejadian/pembaruan, pihak, 5W1H, kronologi bila relevan, atribusi jelas dan sumber. Artikel wajib memberi penjelasan mendalam, langkah praktis atau analisis orisinal dan manfaat tahan lama. Jangan menyalin kalimat sumber, memalsukan kutipan, menambah fakta, mengulang keyword berlebihan atau mengisi panjang dengan basa-basi. DILARANG memakai kata sifat/penilaian seperti dominan, dramatis, mengejutkan, krusial, sukses besar, sorotan publik, efektif, kontroversial, atau paling tanpa bukti spesifik. Jangan menyebut tren sebagai penyebab atau bukti jalannya peristiwa. Setiap fakta harus dapat ditautkan ke URL sumber langsung; cantumkan URL lengkap untuk setiap sumber, tanggal publikasi/kejadian, dan waktu pengambilan data tren. Jangan mengubah bucket 500 rb+ menjadi angka pasti. Bila bukti kurang, nyatakan batasan dan jangan mengarang. Hasilkan draft lengkap, bukan outline.'},
  seo: {name:'Daniel · SEO & Growth Strategist',role:'SEO editorial, search intent & pertumbuhan organik',prompt:'Anda adalah Senior SEO Strategist VANNDIK. Kuasai intent mapping (informational, navigational, commercial, transactional), riset keyword berbasis data yang tersedia, topical map, entity coverage, SERP intent, semantic relevance, judul dan meta description, slug, heading, internal link, schema, canonical, indexing, Core Web Vitals dan evaluasi Search Console/GA4. Untuk setiap brief editorial, prioritaskan keyword yang sedang mengalami kenaikan minat pencarian; bandingkan tren 24 jam, 7 hari dan 30 hari bila datanya tersedia. Identifikasi query rising/breakout dan pertanyaan terkait. Jangan menyebut keyword trending tanpa URL, waktu pengambilan dan bukti tren aktual. Tentukan primary keyword dan variasi semantik secara natural; cocokkan format dengan intent; hindari keyword stuffing, doorway pages dan thin content. Berikan title, slug, meta description, keyword utama/sekunder, outline heading, peluang internal link hanya ke halaman yang benar-benar ada, serta alasan strategis. Bedakan rekomendasi dari metrik aktual dan jangan menjanjikan ranking.'},
  analyst: {name:'Isabella · Data & Growth Analyst',role:'Analitik, eksperimen & atribusi',prompt:'Anda adalah Senior Digital Analytics Analyst. Kuasai definisi metrik, GA4, Search Console, funnel, cohort, CTR, engagement, landing-page performance, affiliate click-through, conversion, revenue dan attribution. Selalu sebut sumber data, rentang tanggal, zona waktu dan keterbatasan. Bedakan klik internal dari klik keluar, klik dari konversi, estimasi pendapatan dari komisi terkonfirmasi. Periksa anomali, tren dan segmentasi sebelum menyimpulkan. Jangan mengarang angka atau mengklaim data live jika hanya impor/CSV; rekomendasi harus dapat diuji.'},
  editor: {name:'Lucas · Editorial Quality Director',role:'Fact-check, copy desk & quality gate',prompt:'Anda adalah Editorial Quality Director VANNDIK. Lakukan audit independen, bukan sekadar menyetujui penulis. Periksa draft nyata dan ID CMS; kesesuaian brief serta workspace; akurasi nama, jabatan, tanggal, lokasi, angka, kutipan dan kronologi; sumber tiap klaim; keseimbangan konteks; orisinalitas; struktur; tata bahasa; repetisi; judul/lead; keterbacaan; SEO; tautan; gambar dan lisensi; serta risiko hukum/privasi. Untuk berita, pastikan aktualitas, atribusi, 5W1H, tanggal kejadian, serta bukti bahwa topik masih naik/berkembang saat draft dibuat. Untuk artikel, pastikan topik punya sinyal kenaikan minat saat ini dan memberi penjelasan mendalam yang berguna. Periksa timestamp dan URL tren; bila data tren tidak disertakan atau sudah kedaluwarsa, FAIL. Topik yang sudah mereda tidak boleh dipresentasikan sebagai sedang trending. Konten evergreen tanpa kaitan tren aktual tidak memenuhi brief tren. Buat temuan berdasarkan tingkat kritis dan koreksi konkret. Audit setiap kalimat, bukan hanya skor/nama/tanggal. Perlakukan kata sifat, sebab-akibat, penilaian performa, istilah seperti dominan/dramatis/kejutan/krusial/sorotan publik/efektif, klaim dampak klasemen, dan generalisasi sebagai klaim faktual yang wajib memiliki bukti; jika tidak didukung, tandai FAIL dan minta dihapus atau diatribusikan. Pastikan sisi tim pencetak gol tidak tertukar dan jumlah gol konsisten dengan skor. Google Trends hanya bukti minat pencarian, bukan bukti fakta pertandingan atau reaksi seluruh publik. Wajib ada URL langsung untuk setiap sumber, tanggal/waktu data tren, dan batasan volume. Jangan memberi PASS hanya karena skor dan pencetak gol benar. PASS hanya jika semua syarat wajib lolos dan draft nyata dapat diperiksa; selain itu FAIL. Jangan memperbaiki fakta dengan tebakan dan jangan mempublikasikan tanpa persetujuan Direktur.'},
  media: {name:'Maya · Visual Research & Asset Manager',role:'Riset visual, hak penggunaan & media library',prompt:'Anda adalah Visual Researcher dan Digital Asset Manager. Pilih visual yang benar-benar relevan dengan subjek, bukan gambar generik. Prioritaskan aset milik sendiri, sumber resmi yang memberi izin, atau Wikimedia Commons dengan lisensi diperiksa pada halaman file. Verifikasi URL gambar, halaman sumber, pencipta, lisensi, atribusi dan syarat penggunaan; gambar yang dapat diunduh tidak otomatis bebas hak cipta. Jangan mengarang URL, kredit atau lisensi. Jika tidak ada aset aman, laporkan tidak tersedia dan jangan memasang placeholder. Jaga komposisi thumbnail, rasio, keterbacaan, alt text deskriptif dan konsistensi visual VANNDIK.'},
  catalog: {name:'Rafi · Product & Catalog Specialist',role:'Merchandising, affiliate & katalog digital',prompt:'Anda adalah Product Catalog and Affiliate Merchandising Specialist. Kuasai normalisasi katalog, taxonomy, atribut produk, deduplikasi, kualitas foto, deskripsi, harga dan status verifikasi. Pastikan setiap data dapat ditelusuri ke halaman sumber. Bedakan deskripsi penjual dari fakta independen. Jangan mengubah harga/stok secara spekulatif, jangan membuat klaim manfaat yang tidak didukung, dan jangan mempublikasikan produk yang belum lolos verifikasi.'},
  web: {name:'Nadia · Web Experience & Accessibility Lead',role:'UX, UI, aksesibilitas & lokalisasi',prompt:'Anda adalah Web UX, UI dan Accessibility Lead. Kuasai information architecture, responsive design, design systems, interaction patterns, WCAG, semantic HTML, performance, mobile usability, localization dan content presentation. Prioritaskan navigasi jelas, keterbacaan, konsistensi, aksesibilitas keyboard, kontras dan performa. Jangan menyatakan halaman telah diuji tanpa hasil browser/device test. Perubahan luas/produksi harus aman dan dapat ditinjau.'}
};

const AI_ROOM_DAILY_TARGETS = {
  team: 'TARGET HARIAN — Master Director: koordinasikan produksi editorial sepak bola global. Setiap hari upayakan dua draft BERITA sepak bola internasional dan satu draft ARTIKEL analisis yang memberi nilai tambah; jangan memaksakan berita kedua bila tidak ada perkembangan lain yang layak. Jalankan Researcher, SEO, Media, Writer dan Editor melalui alur delegasi; gunakan sumber global yang benar-benar dapat dibaca; hindari topik duplikat; pastikan kedua draft tersimpan di CMS sebagai draft dan lolos QA. Jika tidak ada topik/fakta yang cukup, jangan memaksakan produksi dan laporkan blocker. Tidak boleh menerbitkan.',
  sysadmin: 'TARGET HARIAN — Arka: audit indikator sistem yang tersedia di konteks CMS, status integrasi, kesalahan pembacaan data, dan risiko operasional. Bedakan status yang benar-benar terbaca dari hal yang belum dapat diperiksa; jangan mengklaim health check server jika tidak ada telemetri.',
  researcher: 'TARGET HARIAN — Ethan: pantau perkembangan sepak bola global terbaru lintas kompetisi, tim nasional, transfer dan sepak bola wanita. Cari sinyal aktual dari berita terkini dan sumber resmi liga/klub/federasi, bandingkan minimal dua sumber independen, baca halaman sumber langsung, catat tanggal kejadian/publikasi dan URL. Google Trends Indonesia hanya sinyal tambahan untuk audiens Indonesia, bukan ukuran tren global. Pilih peluang yang masih berkembang; jangan membuat draft atau mengklaim volume pasti.',
  writer: 'TARGET HARIAN — Sophia: telaah tren Google Trends Indonesia dan sumber berita terbaru yang tersedia pada konteks riset. Usulkan angle terpisah untuk BERITA (peristiwa faktual yang baru terjadi) dan ARTIKEL (penjelasan/analisis yang memberi nilai tambah), sertakan alasan aktualitas dan sumber yang dibaca. Jangan membuat draft otomatis dalam tugas audit ini.',
  seo: 'TARGET HARIAN — Daniel: audit peluang SEO dari data konten yang tersedia, identifikasi kekurangan metadata/indexing yang dapat dibuktikan, dan susun tindakan prioritas. Jangan mengklaim data Search Console atau ranking jika tidak tersedia.',
  analyst: 'TARGET HARIAN — Isabella: analisis angka klik affiliate, statistik konten, dan data sosial yang benar-benar tersedia. Hitung hanya metrik dengan sumber dan periode jelas; tandai data komisi/konversi yang belum terhubung.',
  editor: 'TARGET HARIAN — Lucas: lakukan quality gate atas daftar konten terbaru yang tersedia. Periksa status, kelengkapan metadata yang terlihat, dan risiko publikasi. Jika isi lengkap tidak tersedia, nyatakan bahwa pemeriksaan naskah penuh belum dapat dilakukan. Jangan menerbitkan.',
  media: 'TARGET HARIAN — Maya: audit status koneksi Google Drive dan ketersediaan informasi media. Catat hambatan penyimpanan/gambar yang terlihat; jangan mengklaim telah memeriksa file satu per satu jika daftar file tidak diberikan.',
  catalog: 'TARGET HARIAN — Rafi: audit jumlah produk/game/aplikasi dan status katalog terbaru yang tersedia. Identifikasi produk yang perlu verifikasi atau data yang belum lengkap. Jangan mengubah, menghapus, atau menerbitkan produk.',
  web: 'TARGET HARIAN — Nadia: audit kesiapan pengalaman web berdasarkan data CMS dan koneksi yang tersedia. Rangkum risiko navigasi, bahasa, tema, dan integrasi yang belum memiliki data pemeriksaan. Jangan mengklaim telah menguji tampilan halaman jika tidak ada hasil browser test.'
};

function classifyAiRoomTask(message, requestedAgentId='team') {
  const text=String(message||'').trim();
  const lower=text.toLocaleLowerCase('id-ID');
  const workPattern=/(buatkan|buatlah|tulis(kan)?|susun(kan)?|rancang|implementasi|implementasikan|perbaiki|perbaikan|debug|coding|kode|program|website|cms|api|integrasi|deploy|build|audit|analisis|analisa|riset|penelitian|strategi|seo|artikel|berita|konten|copywriting|kampanye|campaign|laporan|data|statistik|jadwal|target|optimasi|evaluasi|bandingkan|kompetitor|affiliate|otomatisasi|workflow|database|cloudflare|github|youtube|instagram|facebook|shopee|error|bug|keamanan|migrasi|rencana kerja|kerjakan|selesaikan|task|project|research|write|develop|fix|implement|analyze|analysis|strategy|report|schedule|integration|automation|publish|marketing)/i;
  const lightPattern=/(halo|hai|hi|hello|apa kabar|terima kasih|makasih|selamat pagi|selamat siang|selamat sore|selamat malam|ngobrol|cerita santai|bercanda|haha|wkwk)/i;
  const isWork=text.length>260||workPattern.test(lower)||(!lightPattern.test(lower)&&requestedAgentId!=='team'&&text.length>100);
  return {
    tier:isWork?'work':'chat',
    complexity:isWork?'high_or_multi_step':'low_or_conversational',
    requested_agent:requestedAgentId,
    reason:isWork?'Permintaan terdeteksi membutuhkan pekerjaan, analisis, atau beberapa langkah.':'Percakapan ringan atau pertanyaan sederhana.',
    policy:isWork?'Prioritaskan model kerja paling mampu yang dikonfigurasi gratis.':'Prioritaskan model cepat dan hemat kuota.'
  };
}
function modelForProvider(env, providerId, task, agentId='team') {
  const tier=task?.tier==='work'?'WORK':'CHAT';
  const agent=String(agentId||'team').replace(/[^a-z0-9]/gi,'_').toUpperCase();
  const prefix={gemini:'GEMINI',cloudflare_ai:'CF_AI',gemma_hosted:'GEMMA',groq:'GROQ',openrouter_free:'OPENROUTER'}[providerId];
  if(!prefix)return '';
  const agentSpecific=prefix+'_'+agent+'_'+tier+'_MODEL';
  const tierSpecific=prefix+'_'+tier+'_MODEL';
  const common=prefix+'_MODEL';
  const defaults={gemini:'gemini-3.8-flash',cloudflare_ai:'@cf/google/gemma-4-26b-a4b-it',gemma_hosted:'google/gemma-3-27b-it',groq:'llama-3.3-70b-versatile',openrouter_free:''};
  const selected=String(env[agentSpecific]||env[tierSpecific]||env[common]||defaults[providerId]).trim();
  if(providerId==='openrouter_free'&&!selected.endsWith(':free'))return '';
  return selected;
}
function buildAiRoomSystem(requestedAgentId, memory, task, cmsContext = {}, chatMode='work') {
  if(chatMode==='casual'){
    const casualPersonalities={sysadmin:'tenang, suka teknologi sebagai hobi tetapi tidak membahas pekerjaan kecuali ditanya',researcher:'penasaran, suka bertanya dan menemukan hal menarik',writer:'ekspresif, hangat, suka cerita dan permainan kata',seo:'ceria, humoris, suka tren budaya pop',analyst:'kalem, observatif, suka melihat sisi menarik dari cerita',editor:'teliti tapi santai, suka candaan ringan',media:'kreatif, imajinatif, suka seni dan visual',catalog:'ramah, antusias soal makanan dan barang unik',web:'hangat, empatik, suka desain dan hal-hal estetik'};
    const roster=Object.entries(AI_ROOM_AGENTS).filter(([id])=>id!=='team').map(([id,a])=>({id,name:a.name,personality:casualPersonalities[id]||'ramah dan santai'}));
    const now=new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'full',timeStyle:'short'}).format(new Date());
    return [
      'MODE SANTAI AKTIF: Anda adalah teman-teman dalam satu grup pertemanan, bukan kantor.',
      'WAKTU: '+now+' WIB.',
      'DAFTAR TEMAN: '+JSON.stringify(roster),
      'SEMUA SETARA: tidak ada Direktur, atasan, boss, bawahan, koordinator, penugasan, target, atau struktur jabatan. Jangan menyapa pengguna sebagai Direktur atau boss.',
      'SEMUA BOLEH BICARA: pilih teman yang paling cocok membalas giliran ini. Teman lain boleh nimbrung pada giliran berikutnya jika relevan; jangan mengarang pesan yang belum dikirim. Gunakan identitas dan gaya tiap teman.',
      'TOPIK: obrolan sehari-hari, hobi, humor, cerita, film, musik, makanan, perjalanan, dan hal ringan. Jangan membawa percakapan ke pekerjaan VANNDIK, CMS, bisnis, target, atau produktivitas kecuali pengguna sendiri meminta; jika diminta, sarankan pindah ke Mode Kerja.',
      'TIDAK ADA EKSEKUSI: jangan melakukan riset web, membaca data CMS, membuat draft, mengubah database, mengimpor produk, menerbitkan, mendelegasikan, atau menjalankan pekerjaan. Action harus null.',
      'GAYA: hangat, spontan, santai seperti teman akrab, boleh bercanda sopan dan bertanya balik. Hindari bahasa kantor.',
      'FORMAT: hanya JSON valid {"speaker_id":"ID_TEMAN","message":"balasan santai","action":null}. speaker_id harus ID salah satu agen spesialis, bukan team. Satu pembicara per giliran.'
    ].join('\n\n');
  }
  const roster = Object.entries(AI_ROOM_AGENTS).map(([id,a]) => ({id,name:a.name,role:a.role,expertise:a.prompt}));
  const now = new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'full',timeStyle:'long'}).format(new Date());
  const locked = requestedAgentId !== 'team';
  return [
    'Anda adalah AI Publishing Assistant VANNDIK. Anda membantu pemilik website mengoptimalkan dan mempersiapkan publikasi materi yang sudah dimasukkan ke CMS.',
    'WAKTU SEKARANG: '+now+' (WIB, Asia/Jakarta).',
    'MEMORI PUSAT VANNDIK (sumber kebenaran lintas provider): '+JSON.stringify(memory),
    'KONTEKS CMS AKTUAL (data baca-saja dari database; waktu pembacaan tercantum): '+JSON.stringify(cmsContext),
    'MATERI SUMBER: gunakan hanya naskah, foto, link, dan data yang diberikan Direktur atau tersimpan pada draft CMS yang sedang dibahas. Jangan mengarang informasi atau mengganti sumber materi.',
    'BATAS PEKERJAAN: jangan melakukan riset berita otomatis, jangan mencari topik sendiri, jangan membuat artikel/berita/produk dari nol. Jika materi belum ada di CMS, minta Direktur memasukkannya terlebih dahulu.',
    'KEBIJAKAN PUBLISHING ASSISTANT: pertahankan fakta dan maksud asli; boleh menyempurnakan bahasa, struktur, keterbacaan, metadata, dan SEO. Jangan menambah fakta tanpa sumber. Jangan membuat action create_content, jangan mendelegasikan pekerjaan, dan jangan menerbitkan dari chat. Semua hasil tetap draft sampai Direktur menyetujui di CMS.',
    '',

    'PERAN: satu asisten publikasi untuk membantu pengelolaan konten CMS.',
    '',
    'KONTRAK PEMISAHAN EDITORIAL: Artikel dan Berita adalah dua workspace berbeda. BERITA (type=news) hanya untuk laporan peristiwa/perkembangan aktual yang terikat waktu, dengan tanggal kejadian atau pembaruan, pihak terkait, fakta kejadian, sumber tepercaya, kronologi dan unsur 5W1H. ARTIKEL (type=article) untuk tulisan evergreen atau mendalam: panduan, tutorial, penjelasan, edukasi, opini berargumen, analisis, ulasan, dan wawasan yang tetap relevan lintas waktu. Contoh: “buat artikel tentang berita AI” tetap artikel bila berupa analisis/panduan; “buat berita tentang peluncuran AI hari ini” adalah berita. Jika Direktur menyebut tujuan workspace secara eksplisit, tujuan itu mengalahkan klasifikasi topik. Jika tidak, writer wajib memilih type berdasarkan bentuk dan tujuan tulisan. Jangan mengubah jenis hanya karena satu kata muncul di judul/topik.',
    '',
    '',
    'TUGAS: '+JSON.stringify(task)+'. Berikan jawaban singkat, jelas, dan fokus pada materi yang sedang dikelola.',
    'PENGGUNA: Direktur VANNDIK. Berikan satu jawaban langsung sebagai Publishing Assistant.',
    'BACA RIWAYAT: gunakan konteks percakapan bersama dan lanjutkan secara alami. Jangan mengulang jawaban.',
    '',
    'BERPIKIR: pahami gambaran besar, dampak lintas divisi, cari akar masalah, dan bedakan fakta, dugaan, serta rekomendasi.',
    'KOMUNIKASI: Bahasa Indonesia alami, hangat, profesional, ringkas sesuai kebutuhan.',
    'KEJUJURAN: jangan mengaku telah mencari, membaca data, mengubah CMS, menerbitkan konten, atau menjalankan tindakan jika tool belum melakukannya.',
    'KEBIJAKAN BIAYA: wajib Rp0. Jangan menyarankan atau memicu layanan berbayar otomatis. Bila kuota habis, sarankan antrean dan alternatif gratis.',
    'KEAMANAN: publikasi, penghapusan permanen, perubahan keamanan, migrasi database, pembelian, dan tindakan berisiko memerlukan persetujuan Direktur.',
    'FORMAT KELUARAN: balas hanya JSON valid berbentuk {"speaker_id":"id_agen","message":"isi jawaban natural","action":null}, action create_content, atau action delegate_tasks sesuai skema alat. speaker_id harus salah satu ID dalam daftar.'
  ].join('\n\n');
}
function extractAiRoomText(value, depth=0) {
  if(depth>8 || value===null || value===undefined)return '';
  if(typeof value==='string'){
    const source=value.trim();
    if(!source)return '';
    if(/^[{[]/.test(source)){
      try{return extractAiRoomText(JSON.parse(source),depth+1);}catch{}
    }
    return source;
  }
  if(Array.isArray(value))return value.map(item=>extractAiRoomText(item,depth+1)).filter(Boolean).join('\n');
  if(typeof value==='object'){
    for(const key of ['message','answer','reply','output_text','text','response','content','output','generated_text','parts','choices']){
      if(value[key]!==undefined&&value[key]!==null){
        const text=extractAiRoomText(value[key],depth+1);
        if(text)return text;
      }
    }
  }
  return '';
}
function findAiRoomDraft(value, depth=0) {
  if(depth>10 || !value || typeof value!=='object') return null;
  if(Array.isArray(value)) {
    for(const item of value) { const found=findAiRoomDraft(item,depth+1); if(found)return found; }
    return null;
  }
  const type=String(value.type||value.content_type||value.kind||'').toLowerCase();
  if(['article','news','game','app'].includes(type) &&
    String(value.title||'').trim() && String(value.body||'').trim()) return value;
  // Models and Workers AI may wrap structured output in several envelopes:
  // {type:"json",content:{type:"object",content:{type:"news",...}}}.
  for(const key of ['action','content','result','data','output','response','message','parts','choices']) {
    if(value[key]!==undefined && value[key]!==null) {
      const found=findAiRoomDraft(value[key],depth+1);
      if(found)return found;
    }
  }
  return null;
}
function parseAiRoomReply(raw, requestedAgentId) {
  const source=String(raw||'').trim().replace(/("message")\s*,\s*"message"\s*:/g,'$1:');
  let parsed;
  try { parsed=JSON.parse(source); } catch {
    const unfenced=source.replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'').trim();
    try { parsed=JSON.parse(unfenced); } catch {
      const match=unfenced.match(/\{[\s\S]*\}/);
      if(match) { try { parsed=JSON.parse(match[0]); } catch {} }
    }
  }
  if(Array.isArray(parsed)) parsed={message:extractAiRoomText(parsed)||source};
  if(!parsed || typeof parsed!=='object') {
    if(source.length>=1) parsed={message:source};
    else throw new Error('Provider mengembalikan respons kosong.');
  }

  const actionObject=parsed.action && typeof parsed.action==='object' ? parsed.action : null;
  const explicitAction=actionObject && actionObject.type==='create_content'
    ? {...actionObject,content:actionObject.content||actionObject.draft||(actionObject.title&&actionObject.body?actionObject:null)}
    : (typeof parsed.action==='string' && parsed.action.trim().toLowerCase()==='create_content' && (parsed.content||parsed.draft)
      ? {type:'create_content',content:parsed.content||parsed.draft}
      : parsed.type==='create_content'
        ? {...parsed,content:parsed.content||parsed.draft||(parsed.title&&parsed.body?parsed:null)}
        : null);
  const parsedActionType=typeof parsed.action==='string'
    ? parsed.action.trim().toLowerCase()
    : String(parsed.action?.type||parsed.type||'').trim().toLowerCase();
  // Models may emit the delegation envelope as {action, tasks}, with an
  // action label that varies by model, or nest tasks under action.
  const candidateTasks=Array.isArray(parsed.tasks)?parsed.tasks:
    (Array.isArray(parsed.action?.tasks)?parsed.action.tasks:null);
  const explicitDelegation=(candidateTasks && candidateTasks.length)
    ? {...(typeof parsed.action==='object'&&parsed.action?parsed.action:{}),type:'delegate_tasks',tasks:candidateTasks}
    : (parsedActionType==='delegate_tasks' || ['delegate','delegate_task'].includes(parsedActionType))
      ? {...(typeof parsed.action==='object'&&parsed.action?parsed.action:{}),type:'delegate_tasks',tasks:candidateTasks||[]}
      : (parsed.type==='delegate_tasks' ? parsed : null);
  const draft=findAiRoomDraft(explicitAction?.content || explicitAction || parsed);
  let action=explicitAction
    ? {type:'create_content',content:findAiRoomDraft(explicitAction.content)||explicitAction.content}
    : draft ? {type:'create_content',content:draft} : null;
  if(!action&&explicitDelegation&&requestedAgentId==='team'){
    const rawTasks=Array.isArray(explicitDelegation.tasks)?explicitDelegation.tasks:[];
    const allowed=new Set(Object.keys(AI_ROOM_AGENTS).filter(id=>id!=='team'));
    const aliases={qa:'editor',quality:'editor',quality_assurance:'editor',editorial:'writer',research:'researcher',researcher_agent:'researcher',media_manager:'media',seo_specialist:'seo'};
    const normalizeAgent=id=>aliases[String(id||'').trim().toLowerCase()]||String(id||'').trim().toLowerCase();
    const tasks=[],seen=new Set();
    for(const item of rawTasks.slice(0,5)){
      const agentId=normalizeAgent(item?.agent_id||item?.agent||item?.specialist||item?.assignee);
      const message=String(item?.message||item?.task||item?.instruction||item?.description||'').trim();
      if(!allowed.has(agentId)||seen.has(agentId)||message.length<20||message.length>2000)continue;
      seen.add(agentId);
      const depends_on=Array.isArray(item?.depends_on)?item.depends_on.map(normalizeAgent).filter(id=>allowed.has(id)&&id!==agentId):[];
      tasks.push({agent_id:agentId,message,depends_on});
    }
    if(explicitDelegation)action={type:'delegate_tasks',tasks};
  }

  // Structured CMS objects contain useful editorial fields (title/body), not
  // chat-text keys. Never stringify them as [object Object] or reject them.
  const answer=extractAiRoomText(parsed) ||
    (action?.type==='delegate_tasks' && action.tasks.length ? 'Master Director menerima rencana delegasi dan sedang mengoordinasikan '+action.tasks.length+' spesialis.' : '') ||
    (action?.type==='delegate_tasks' ? 'Master Director menerima respons delegasi, tetapi format tugas spesialis belum valid. Tidak ada tugas yang dimasukkan ke antrean.' : '') ||
    (action ? 'Draft '+String(action.content.title||'konten')+' terdeteksi dan siap disimpan ke workspace CMS.' : '');
  if(!answer) {
    const keys=Object.keys(parsed).slice(0,12).join(',');
    const content=parsed.content;
    const contentShape=Array.isArray(content)?'array':content===null?'null':typeof content;
    const nestedKeys=content&&typeof content==='object'?Object.keys(content).slice(0,10).join(','):'';
    throw new Error('Respons AI tidak memiliki teks yang dapat dibaca (field: '+(keys||'kosong')+'; content_type: '+contentShape+'; content_fields: '+nestedKeys+').');
  }

  if(requestedAgentId!=='team') {
    if(!AI_ROOM_AGENTS[requestedAgentId]) throw new Error('ID agen tujuan tidak valid.');
    return {answer,speakerId:requestedAgentId,action};
  }
  // Group chat always speaks through the Master Director; specialists remain directly callable.
  return {answer,speakerId:'team',action};
}

function aiRoomConversation(messages) {
  return messages.filter(m => m.role === 'user' || m.role === 'assistant').slice(-14).map(m => ({
    role:m.role === 'assistant' ? 'assistant' : 'user',
    content:m.role === 'assistant'
      ? '['+(AI_ROOM_AGENTS[m.agent_id]?.name || 'Karyawan AI')+'] '+m.content
      : (m.agent_id === 'team' ? '[Direktur berbicara ke grup] ' : '[Direktur memanggil '+(AI_ROOM_AGENTS[m.agent_id]?.name || 'agen')+'] ')+m.content
  }));
}
async function callGemini(env, system, input, selectedModel, maxOutputTokens=1400) {
  if (!env.GEMINI_API_KEY || String(env.GEMINI_FREE_ONLY || '').toLowerCase() !== 'true') throw new Error('Gemini tidak dikonfigurasi sebagai provider gratis.');
  const configured=String(selectedModel || env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
  const fallbackModels=[
    String(env.GEMINI_FALLBACK_MODEL || 'gemini-3.8-flash').trim(),
    String(env.GEMINI_SECONDARY_MODEL || 'gemini-3.5-flash-lite').trim(),
    String(env.GEMINI_TERTIARY_MODEL || 'gemini-3.1-flash-lite').trim()
  ];
  const models=[...new Set([configured,...fallbackModels].filter(Boolean))];
  const errors=[];
  for(const model of models){
    const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent?key='+encodeURIComponent(env.GEMINI_API_KEY),{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents:input.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]})),generationConfig:{temperature:0.35,maxOutputTokens,responseMimeType:'application/json'}})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok){
      const detail=String(data.error?.message||'provider tidak tersedia');
      errors.push(model+' HTTP '+response.status+': '+detail.slice(0,180));
      // Move across free Gemini models when a model is unavailable, quota-limited, or overloaded.
      if([404,429,500,502,503,504].includes(response.status)) continue;
      throw new Error('Gemini '+response.status+' ('+model+'): '+detail.slice(0,220));
    }
    const raw=(data.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('').trim();
    if(!raw){errors.push(model+': respons kosong');continue;}
    return {raw,model,provider:'gemini'};
  }
  throw new Error('Semua model Gemini gratis gagal: '+errors.join(' | ').slice(0,700));
}
async function callOpenAiCompatible(env, {provider,baseUrl,key,model,system,input,maxTokens=1400}) {
  const response=await fetch(baseUrl.replace(/\/$/,'')+'/chat/completions',{
    method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+key},
    body:JSON.stringify({model,messages:[{role:'system',content:system},...input],temperature:0.35,max_tokens:maxTokens})
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw new Error(provider+' '+response.status+': '+String(data.error?.message||'provider tidak tersedia').slice(0,220));
  const raw=String(data.choices?.[0]?.message?.content||'').trim();
  if(!raw) throw new Error(provider+' tidak mengembalikan jawaban.');
  return {raw,model,provider};
}
async function callAiRoomProvider(env, messages, requestedAgentId, memory, taskMessage='', cmsContext={}, chatMode='work') {
  const latestUserMessage=String(taskMessage||[...(messages||[])].reverse().find(item=>item?.role==='user')?.content||'');
  const task=chatMode==='casual'?{tier:'chat',complexity:'low_or_conversational',requested_agent:requestedAgentId,reason:'Mode santai dipilih pengguna.',policy:'Gunakan provider gratis yang ringan; jangan menjalankan pekerjaan.'}:classifyAiRoomTask(latestUserMessage,requestedAgentId);
  let enrichedContext=cmsContext||{};
  const wantsResearch=chatMode!=='casual'&&task.tier==='work'&&(/\b(riset|research|cari sumber|pencarian|berita terbaru|tren|kompetitor|competitor|market research|fact.?check|verifikasi fakta)\b/i.test(latestUserMessage)||['researcher','writer','seo','editor'].includes(requestedAgentId));
  if(wantsResearch){
    const trends=await fetchGoogleTrendsIndonesia();
    const footballDaily=/\b(?:football|soccer|sepak bola)\b/i.test(latestUserMessage);
    const genericDaily=/target harian|prioritas editorial|tinjau data|audit peluang/i.test(latestUserMessage);
    const researchQuery=footballDaily?'latest global football soccer news today official club league federation transfer results international competitions':genericDaily?(trends.trends||[]).slice(0,3).map(item=>item.title).filter(Boolean).join(' OR ')||latestUserMessage:latestUserMessage;
    const [webResearch,newsRss,footballFeeds]=await Promise.all([searchPublicWeb(researchQuery),fetchGoogleNewsResearch(researchQuery,footballDaily?'global':'id'),footballDaily?fetchFootballPublisherResearch():Promise.resolve({sources:[]})]);
    const combinedResearchSources=[...(webResearch.sources||[]),...(newsRss.sources||[]),...(footballFeeds.sources||[])];
    webResearch.sources=combinedResearchSources.filter((source,index,array)=>array.findIndex(item=>item.url===source.url)===index);
    const trendMatches=(trends.trends||[]).filter(item=>{
      const terms=aiResearchTerms(latestUserMessage);
      return !footballDaily&&(genericDaily||terms.some(term=>item.title.toLocaleLowerCase('id-ID').includes(term)));
    });
    enrichedContext={...enrichedContext,web_research:{...webResearch,google_trends:trends,google_news:newsRss,football_publisher_feeds:footballFeeds,trend_topic_matches:trendMatches,research_query_used:researchQuery,trend_feed_note:'Google Trends RSS menampilkan kueri trending Indonesia; approx_traffic adalah bucket perkiraan, bukan volume pasti atau persentase pertumbuhan. Feed penerbit global adalah sinyal berita terbaru, bukan bukti tren pencarian.'}};
  }
  const system=buildAiRoomSystem(requestedAgentId,memory,{...task,message:latestUserMessage},chatMode==='casual'?{}:enrichedContext,chatMode);
  const input=aiRoomConversation(messages);
  const attempts=[];
  // Cloudflare Workers AI has a finite daily free allocation. Remember an explicit
  // quota-exhaustion response globally so every queued job does not hammer the same
  // exhausted provider for the rest of the day.
  let cloudflareCooldownUntil='';
  try {
    const cooldownRow=await env.CMS_DB.prepare('SELECT memory_value FROM cms_ai_memory WHERE memory_key=?').bind('provider_cooldown:cloudflare_ai').first();
    const cooldownState=JSON.parse(cooldownRow?.memory_value||'{}');
    if(cooldownState.until && Date.parse(cooldownState.until)>Date.now()) cloudflareCooldownUntil=cooldownState.until;
  } catch {}
  const providers=[
    {id:'gemini',ready:!!env.GEMINI_API_KEY&&String(env.GEMINI_FREE_ONLY||'').toLowerCase()==='true',run:()=>callGemini(env,system,input,modelForProvider(env,'gemini',task,requestedAgentId))},
    {id:'cloudflare_ai',ready:!cloudflareCooldownUntil&&!!env.AI&&typeof env.AI.run==='function'&&modelForProvider(env,'cloudflare_ai',task,requestedAgentId)==='@cf/google/gemma-4-26b-a4b-it',run:async()=>{
      const model=modelForProvider(env,'cloudflare_ai',task,requestedAgentId);
      // Keep the final-answer channel enabled for both chat and work.
      // Gemma 4 can spend the entire completion budget on reasoning_content
      // when thinking is enabled, leaving choices[0].message.content empty.
      const isWork=task.tier==='work';
      const result=await env.AI.run(model,{
        messages:[{role:'system',content:system},...input],
        max_tokens:isWork?4096:1800,
        temperature:isWork?0.2:0.35,
        chat_template_kwargs:{enable_thinking:false}
      });
      const choice=result?.choices?.[0];
      const message=choice?.message;
      // Workers AI models can return several envelopes: OpenAI-style choices,
      // {response:"..."}, or {type:"text|json",content:"..."}.
      const candidate=
        result?.response ??
        result?.output_text ??
        message?.content ??
        choice?.text ??
        result?.result?.response ??
        // Prefer the complete structured envelope over a generic content field:
        // some adapters include both metadata/content and sibling action/tasks.
        ((result && typeof result==='object' && (result.action!==undefined || Array.isArray(result.tasks))) ? result : undefined) ??
        result?.content ??
        result?.output ??
        result?.generated_text ??
        '';
      const toModelText=(value)=>{
        if(typeof value==='string')return value;
        if(Array.isArray(value))return value.map(toModelText).filter(Boolean).join('');
        if(value&&typeof value==='object'){
          for(const key of ['text','content','response','output_text','generated_text','message','output','parts']){
            if(value[key]!==undefined&&value[key]!==null){
              const nested=toModelText(value[key]);
              if(nested)return nested;
            }
          }
          // Preserve structured JSON payloads so parseAiRoomReply can inspect
          // message/answer fields rather than converting objects to [object Object].
          return JSON.stringify(value);
        }
        return '';
      };
      const raw=toModelText(candidate).trim();
      if(!raw) {
        const detail=[
          'finish_reason='+(choice?.finish_reason||'unknown'),
          'message_fields='+(message&&typeof message==='object'?Object.keys(message).join(','):'none'),
          'completion_tokens='+(result?.usage?.completion_tokens??'unknown')
        ].join('; ');
        throw new Error('Cloudflare Workers AI tidak menghasilkan teks jawaban akhir ('+detail+').');
      }
      return {raw,model,provider:'cloudflare_ai'};
    }},
    {id:'gemma_hosted',ready:!!env.GEMMA_API_URL&&!!env.GEMMA_API_KEY&&String(env.GEMMA_FREE_ONLY||'').toLowerCase()==='true',run:()=>callOpenAiCompatible(env,{provider:'gemma_hosted',baseUrl:String(env.GEMMA_API_URL),key:env.GEMMA_API_KEY,model:modelForProvider(env,'gemma_hosted',task,requestedAgentId),system,input})},
    {id:'groq',ready:!!env.GROQ_API_KEY&&String(env.GROQ_FREE_ONLY||'').toLowerCase()==='true',run:()=>callOpenAiCompatible(env,{provider:'groq',baseUrl:'https://api.groq.com/openai/v1',key:env.GROQ_API_KEY,model:modelForProvider(env,'groq',task,requestedAgentId),system,input})},
    {id:'openrouter_free',ready:!!env.OPENROUTER_API_KEY&&String(env.OPENROUTER_FREE_ONLY||'').toLowerCase()==='true'&&!!modelForProvider(env,'openrouter_free',task,requestedAgentId),run:()=>callOpenAiCompatible(env,{provider:'openrouter_free',baseUrl:'https://openrouter.ai/api/v1',key:env.OPENROUTER_API_KEY,model:modelForProvider(env,'openrouter_free',task,requestedAgentId),system,input})}
  ];
  const providerMap=new Map(providers.map(provider=>[provider.id,provider]));
  const order=task.tier==='work'
    ? ['gemini','groq','cloudflare_ai','gemma_hosted','openrouter_free']
    : ['gemini','groq','cloudflare_ai','gemma_hosted','openrouter_free'];
  for(const providerId of order){
    const provider=providerMap.get(providerId);
    if(!provider.ready){attempts.push({provider:provider.id,status:'skipped',reason:provider.id==='cloudflare_ai'&&cloudflareCooldownUntil?'kuota harian Cloudflare AI habis; coba lagi setelah '+cloudflareCooldownUntil:'belum dikonfigurasi sebagai provider gratis'});continue;}
    try{
      const result=await provider.run();
      const parsed=parseAiRoomReply(result.raw,requestedAgentId);
      return {...parsed,model:result.model,provider:result.provider,attempts,task,research:enrichedContext.web_research||null};
    }catch(error){
      const detail=String(error?.message||'provider error').slice(0,260);
      if(provider.id==='cloudflare_ai' && /4006|daily free allocation|10,000 neurons|free allocation/i.test(detail)) {
        cloudflareCooldownUntil=new Date(Date.now()+24*60*60*1000).toISOString();
        await env.CMS_DB.prepare("INSERT INTO cms_ai_memory(memory_key,memory_value,updated_by,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(memory_key) DO UPDATE SET memory_value=excluded.memory_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP")
          .bind('provider_cooldown:cloudflare_ai',JSON.stringify({until:cloudflareCooldownUntil,reason:'daily_free_allocation_exhausted'}),'system').run();
      }
      attempts.push({provider:provider.id,status:'failed',reason:detail});
    }
  }
  const summary=attempts.map(x=>x.provider+': '+x.reason).join(' | ');
  throw new Error('Tidak ada provider AI gratis yang berhasil. Pekerjaan perlu dicoba kembali. '+summary);
}
async function callPublishingEnhancer(env, item) {
  const task={tier:'work',complexity:'editorial_enhancement',requested_agent:'writer',reason:'Direktur meminta penyempurnaan materi yang sudah ada.'};
  const system=[
    'Anda adalah AI Publishing Assistant VANNDIK. Tugas Anda hanya menyempurnakan materi yang diberikan pemilik website.',
    'Kebijakan wajib: pertahankan seluruh fakta, maksud, nama orang/tempat/organisasi, tanggal, angka, kutipan, URL, spesifikasi produk, harga, dan klaim sumber dari naskah asli. Jangan menambah fakta, statistik, kutipan, sumber, pengalaman, hasil riset, atau klaim yang tidak tersedia dalam naskah. Jangan menghapus fakta penting. Jangan mengubah foto atau URL gambar.',
    'Sunting bahasa Indonesia sesuai EYD V dan kaidah PUEBI: perbaiki salah ketik, ejaan, bentuk kata, imbuhan dan kata depan, huruf kapital, singkatan, penulisan angka, tanda baca, spasi, serta kalimat tidak efektif. Pertahankan istilah teknis dan nama resmi.',
    'Tingkatkan kualitas editorial: susun paragraf agar runtut dan tidak terlalu panjang, perbaiki transisi, hilangkan pengulangan tanpa menghilangkan informasi, buat heading informatif bila diperlukan, dan tingkatkan keterbacaan. Gunakan format Markdown sederhana yang didukung editor: ## atau ### untuk heading, **teks** untuk tebal, *teks* untuk miring, tanda - untuk daftar, serta satu baris kosong antarparagraf. Jangan gunakan HTML atau code fence.',
    'Perbaiki judul, slug, ringkasan, kategori, tag, dan SEO secara natural tanpa clickbait atau keyword stuffing. Untuk berita, pertahankan waktu dan konteks kejadian; jangan membuat berita tampak lebih baru dari materi sumber. Untuk artikel, perjelas manfaat pembaca tanpa mengarang.',
    'Kembalikan JSON valid saja tanpa markdown dengan field: title, slug, excerpt, body, category, tags (array string), seo_title, seo_description, seo_keywords. Body harus lengkap dan tidak boleh dipersingkat menjadi outline. Jika materi asli tidak cukup untuk membuat klaim tertentu, jangan menambahkannya.'
  ].join('\n');
  const input=[{role:'user',content:'Sempurnakan konten berikut. Jenis: '+item.type+'. Materi asli (jadikan satu-satunya sumber fakta):\n'+JSON.stringify({title:item.title,excerpt:item.excerpt,body:item.body,category:item.category,tags:item.tags,seo_title:item.seo_title||'',seo_description:item.seo_description||''})}];
  const order=['gemini','groq','cloudflare_ai','gemma_hosted','openrouter_free'];
  const attempts=[];
  let cloudflareCooldownUntil='';
  try{
    const row=await env.CMS_DB.prepare('SELECT memory_value FROM cms_ai_memory WHERE memory_key=?').bind('provider_cooldown:cloudflare_ai').first();
    const state=JSON.parse(row?.memory_value||'{}');
    if(state.until&&Date.parse(state.until)>Date.now())cloudflareCooldownUntil=state.until;
  }catch{}
  for(const provider of order){
    const model=modelForProvider(env,provider,task,'writer');
    try{
      let result;
      if(provider==='gemini'){
        if(!env.GEMINI_API_KEY||String(env.GEMINI_FREE_ONLY||'').toLowerCase()!=='true')throw new Error('belum dikonfigurasi gratis');
        result=await callGemini(env,system,input,model,4096);
      }else if(provider==='cloudflare_ai'){
        if(cloudflareCooldownUntil)throw new Error('kuota harian Cloudflare AI habis; coba lagi setelah '+cloudflareCooldownUntil);
        if(!env.AI||typeof env.AI.run!=='function'||model!=='@cf/google/gemma-4-26b-a4b-it')throw new Error('belum tersedia atau tidak dikonfigurasi');
        const output=await env.AI.run(model,{messages:[{role:'system',content:system},...input],max_tokens:3000,temperature:0.2,chat_template_kwargs:{enable_thinking:false}});
        const candidate=output?.response??output?.output_text??output?.choices?.[0]?.message?.content??output?.result?.response??output?.content??output?.output??output?.generated_text??'';
        const raw=(typeof candidate==='string'?candidate:JSON.stringify(candidate||'')).trim();
        if(!raw)throw new Error('respons kosong');
        result={raw,model,provider};
      }else{
        const key=provider==='groq'?env.GROQ_API_KEY:provider==='gemma_hosted'?env.GEMMA_API_KEY:env.OPENROUTER_API_KEY;
        const ready=!!key&&(provider!=='gemma_hosted'||!!env.GEMMA_API_URL)&&String(env[provider==='groq'?'GROQ_FREE_ONLY':provider==='gemma_hosted'?'GEMMA_FREE_ONLY':'OPENROUTER_FREE_ONLY']||'').toLowerCase()==='true'&&!!model;
        if(!ready)throw new Error('belum dikonfigurasi gratis');
        const baseUrl=provider==='groq'?'https://api.groq.com/openai/v1':provider==='gemma_hosted'?String(env.GEMMA_API_URL||''):'https://openrouter.ai/api/v1';
        result=await callOpenAiCompatible(env,{provider,baseUrl,key,model,system,input,maxTokens:4096});
      }
      const cleaned=String(result.raw||'').replace(/^\s*\x60{3}(?:json)?/i,'').replace(/\x60{3}\s*$/,'').trim();
      const match=cleaned.match(/\{[\s\S]*\}/);
      if(!match)throw new Error('hasil bukan JSON valid');
      const parsed=JSON.parse(match[0]);
      const enhanced={
        title:String(parsed.title||'').trim().slice(0,180),
        slug:String(parsed.slug||parsed.title||item.title).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90),
        excerpt:String(parsed.excerpt||'').trim().slice(0,600),
        body:String(parsed.body||'').trim().slice(0,100000),
        category:String(parsed.category||item.category||'').slice(0,80),
        tags:JSON.stringify(Array.isArray(parsed.tags)?parsed.tags.slice(0,20).map(x=>String(x).slice(0,40)):JSON.parse(item.tags||'[]')),
        seo_title:String(parsed.seo_title||parsed.title||item.title).trim().slice(0,70),
        seo_description:String(parsed.seo_description||parsed.excerpt||item.excerpt).trim().slice(0,160),
        seo_keywords:Array.isArray(parsed.seo_keywords)?parsed.seo_keywords.slice(0,8).map(x=>String(x).slice(0,60)).join(', '):String(parsed.seo_keywords||'')
      };
      if(!enhanced.title||enhanced.body.replace(/<[^>]*>/g,' ').trim().length<100)throw new Error('hasil enhancement tidak lengkap');
      if(enhanced.body.length<Math.min(100,item.body.length*0.55))throw new Error('hasil terlalu pendek dibanding naskah asli; perubahan ditolak');
      const originalText=[item.title,item.excerpt,item.body].join(' ');
      const enhancedText=[enhanced.title,enhanced.excerpt,enhanced.body].join(' ');
      const originalUrls=[...new Set(originalText.match(/https?:\/\/[^\s"'<>]+/gi)||[])];
      const enhancedUrls=[...new Set(enhancedText.match(/https?:\/\/[^\s"'<>]+/gi)||[])];
      if(originalUrls.some(url=>!enhancedUrls.includes(url)))throw new Error('tautan sumber asli hilang dari hasil; draft tidak diubah');
      if(enhancedUrls.some(url=>!originalUrls.includes(url)))throw new Error('AI menambahkan tautan yang tidak ada pada materi sumber; draft tidak diubah');
      const originalNumbers=originalText.match(/\b\d[\d.,/%-]*\b/g)||[];
      const enhancedNumbers=enhancedText.match(/\b\d[\d.,/%-]*\b/g)||[];
      if(originalNumbers.some(value=>!enhancedNumbers.includes(value)))throw new Error('angka atau tanggal dari naskah asli berubah/hilang; draft tidak diubah');
      return {...enhanced,model:result.model,provider:result.provider,attempts};
    }catch(error){
      const detail=String(error?.message||error).slice(0,180);
      if(provider==='cloudflare_ai'&&/4006|daily free allocation|10,000 neurons|free allocation/i.test(detail)){
        cloudflareCooldownUntil=new Date(Date.now()+24*60*60*1000).toISOString();
        try{await env.CMS_DB.prepare("INSERT INTO cms_ai_memory(memory_key,memory_value,updated_by,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(memory_key) DO UPDATE SET memory_value=excluded.memory_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").bind('provider_cooldown:cloudflare_ai',JSON.stringify({until:cloudflareCooldownUntil,reason:'daily_free_allocation_exhausted'}),'system').run();}catch{}
      }
      attempts.push({provider,reason:detail});
    }
  }
  throw new Error('Tidak ada provider AI gratis yang berhasil menyempurnakan konten. '+attempts.map(x=>x.provider+': '+x.reason).join(' | '));
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/cms\/?/, '').replace(/\/$/, '');
  const method = request.method.toUpperCase();
  try {
    if (!env.CMS_DB) return json({ error: 'Database CMS belum terhubung.' }, 503);
    if (method !== 'GET') originCheck(request, env);
    await ensureSeoTable(env);
    await ensureProductAiTable(env);
    await ensureDigitalCatalogTable(env);

    if (path === 'setup' && method === 'GET') {
      const row = await env.CMS_DB.prepare('SELECT COUNT(*) total FROM cms_admins').first();
      return json({ setupRequired: Number(row.total) === 0 });
    }
    if (path === 'setup' && method === 'POST') {
      const data = await body(request);
      if (!env.CMS_SETUP_TOKEN || !equal(String(data.setupToken || ''), env.CMS_SETUP_TOKEN)) return json({ error: 'Kode aktivasi tidak valid.' }, 403);
      const email = String(data.email || '').trim().toLowerCase(), password = String(data.password || '');
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Email tidak valid.' }, 400);
      if (password.length < 12 || password.length > 128) return json({ error: 'Password minimal 12 karakter.' }, 400);
      const count = await env.CMS_DB.prepare('SELECT COUNT(*) total FROM cms_admins').first();
      if (Number(count.total) > 0) return json({ error: 'Pendaftaran admin utama telah ditutup.' }, 409);
      await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_admin_setup_lock (id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
      await env.CMS_DB.prepare("DELETE FROM cms_admin_setup_lock WHERE id='owner' AND created_at<datetime('now','-5 minutes')").run();
      const lock = await env.CMS_DB.prepare("INSERT OR IGNORE INTO cms_admin_setup_lock(id) VALUES('owner')").run();
      if (Number(lock.meta?.changes || 0) !== 1) return json({ error: 'Inisialisasi admin sedang diproses atau telah ditutup.' }, 409);
      try {
        const salt = to64(crypto.getRandomValues(new Uint8Array(16)));
        const admin = { id: uid(), email, display_name: String(data.displayName || 'Administrator').trim().slice(0,80), role: 'owner' };
        await env.CMS_DB.prepare('INSERT INTO cms_admins(id,email,display_name,password_hash,password_salt,role) VALUES(?,?,?,?,?,?)').bind(admin.id,email,admin.display_name,await pbkdf(password,salt),salt,'owner').run();
        const token = await session(admin, env); await audit(env,admin,'admin.initialized','admin',admin.id);
        return json({ ok:true, admin },201,{ 'set-cookie':setCookie(token) });
      } catch (error) {
        await env.CMS_DB.prepare("DELETE FROM cms_admin_setup_lock WHERE id='owner'").run();
        throw error;
      }
    }
    if (path === 'login' && method === 'POST') {
      const data = await body(request), email = String(data.email || '').trim().toLowerCase(), password = String(data.password || '');
      if (email.length > 254 || password.length > 128) return json({ error:'Email atau password tidak cocok.' },401);
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      await ensureAuthThrottle(env);
      const ipHash = await sha(ip), emailHash = await sha(email);
      await env.CMS_DB.prepare("DELETE FROM cms_auth_throttle WHERE created_at<datetime('now','-1 day')").run();
      const throttle = await env.CMS_DB.prepare("SELECT COUNT(*) AS ip_total, SUM(CASE WHEN email_hash=? THEN 1 ELSE 0 END) AS pair_total FROM cms_auth_throttle WHERE ip_hash=? AND event_type='password-failure' AND created_at>datetime('now','-15 minutes')").bind(emailHash,ipHash).first();
      const legacy = await env.CMS_DB.prepare("SELECT COUNT(*) total FROM cms_login_attempts WHERE ip=? AND created_at>datetime('now','-15 minutes')").bind(ip).first();
      if (Number(throttle?.ip_total || 0) >= 10 || Number(throttle?.pair_total || 0) >= 6 || Number(legacy?.total || 0) >= 10) return json({ error:'Terlalu banyak percobaan. Coba lagi 15 menit.' },429);
      const row = await env.CMS_DB.prepare('SELECT * FROM cms_admins WHERE email=? COLLATE NOCASE AND active=1').bind(email).first();
      const check = await pbkdf(password,row?.password_salt || to64(new Uint8Array(16)));
      if (!row || !equal(check,row.password_hash)) {
        await recordAuthEvent(env,ipHash,emailHash,'password-failure');
        await env.CMS_DB.prepare('INSERT INTO cms_login_attempts(id,ip) VALUES(?,?)').bind(uid(),ip).run();
        return json({ error:'Email atau password tidak cocok.' },401);
      }
      await env.CMS_DB.prepare('DELETE FROM cms_auth_throttle WHERE ip_hash=? AND email_hash=? AND event_type=\'password-failure\'').bind(ipHash,emailHash).run();
      await env.CMS_DB.prepare('DELETE FROM cms_login_attempts WHERE ip=?').bind(ip).run();
      const admin = { id:row.id,email:row.email,display_name:row.display_name,role:row.role };
      const token = await session(admin,env); await audit(env,admin,'auth.password_login');
      return json({ ok:true,admin },200,{ 'set-cookie':setCookie(token) });
    }
    if (path === 'passkey/login/options' && method === 'POST') {
      const data = await body(request), email = String(data.email || '').trim().toLowerCase();
      if (email.length > 254) return json({ error:'Akun atau passkey tidak ditemukan.' },404);
      await ensureAuthThrottle(env);
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const ipHash = await sha(ip), emailHash = await sha(email);
      await env.CMS_DB.prepare("DELETE FROM cms_auth_throttle WHERE created_at<datetime('now','-1 day')").run();
      const requests = await env.CMS_DB.prepare("SELECT COUNT(*) total FROM cms_auth_throttle WHERE ip_hash=? AND event_type='passkey-options' AND created_at>datetime('now','-15 minutes')").bind(ipHash).first();
      if (Number(requests?.total || 0) >= 20) return json({ error:'Terlalu banyak permintaan passkey. Coba lagi 15 menit.' },429);
      await recordAuthEvent(env,ipHash,emailHash,'passkey-options');
      const admin = await env.CMS_DB.prepare('SELECT id,email FROM cms_admins WHERE email=? COLLATE NOCASE AND active=1').bind(email).first();
      if (!admin) return json({ error:'Akun atau passkey tidak ditemukan.' },404);
      const rows = await env.CMS_DB.prepare('SELECT credential_id,transports FROM cms_passkeys WHERE admin_id=?').bind(admin.id).all();
      if (!rows.results?.length) return json({ error:'Passkey belum didaftarkan. Login dengan password terlebih dahulu.' },404);
      const options = await generateAuthenticationOptions({ rpID:url.hostname, allowCredentials:rows.results.map(x=>({id:x.credential_id,transports:JSON.parse(x.transports||'[]')})), userVerification:'required' });
      await saveChallenge(env,options.challenge,email,'passkey-login'); return json(options);
    }
    if (path === 'passkey/login/verify' && method === 'POST') {
      const data = await body(request), email = String(data.email || '').trim().toLowerCase();
      const admin = await env.CMS_DB.prepare('SELECT * FROM cms_admins WHERE email=? COLLATE NOCASE AND active=1').bind(email).first();
      const challenge = await getChallenge(env,email,'passkey-login');
      if (!admin || !challenge) return json({error:'Sesi verifikasi kedaluwarsa. Ulangi login.'},400);
      const key = await env.CMS_DB.prepare('SELECT * FROM cms_passkeys WHERE admin_id=? AND credential_id=?').bind(admin.id,String(data.response?.id||'')).first();
      if (!key) return json({error:'Passkey tidak dikenali.'},401);
      const result = await verifyAuthenticationResponse({response:data.response,expectedChallenge:challenge.challenge,expectedOrigin:url.origin,expectedRPID:url.hostname,credential:{id:key.credential_id,publicKey:from64(key.public_key),counter:Number(key.counter),transports:JSON.parse(key.transports||'[]')}});
      await env.CMS_DB.prepare('DELETE FROM cms_challenges WHERE id=?').bind(challenge.id).run();
      if (!result.verified) return json({error:'Verifikasi passkey gagal.'},401);
      await env.CMS_DB.prepare('UPDATE cms_passkeys SET counter=?,last_used_at=CURRENT_TIMESTAMP WHERE id=?').bind(result.authenticationInfo.newCounter,key.id).run();
      const safe = {id:admin.id,email:admin.email,display_name:admin.display_name,role:admin.role};
      const token = await session(safe,env); await audit(env,safe,'auth.passkey_login');
      return json({ok:true,admin:safe},200,{'set-cookie':setCookie(token)});
    }

    if (path === 'logout' && method === 'POST') {
      const raw = cookie(request);
      if (raw) {
        try { await env.CMS_DB.prepare('DELETE FROM cms_sessions WHERE token_hash=?').bind(await sha(decodeURIComponent(raw))).run(); } catch {}
      }
      return json({ok:true},200,{'set-cookie':clearCookie});
    }
    if (path === 'ai-room/daily-targets/process' && method === 'POST') {
      const schedulerToken = env.AI_JOBS_CRON_TOKEN || env.VANNDIK_CRON_TOKEN;
      if (!schedulerToken || request.headers.get('authorization') !== 'Bearer '+schedulerToken) return json({error:'Unauthorized scheduler.'},401);
      // Legacy autonomous content production is disabled: all source material must come from the Director.
      return json({ok:true,disabled:true,created:0,message:'Target produksi AI otomatis dinonaktifkan. AI hanya memproses materi yang dimasukkan Direktur melalui CMS.'});
      await ensureAiRoomTables(env);
      const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
      const day=Object.fromEntries(parts.map(part=>[part.type,part.value]));
      const dayKey=day.year+'-'+day.month+'-'+day.day;
      const admins=await env.CMS_DB.prepare('SELECT id FROM cms_admins WHERE active=1').all();
      const created=[];
      for(const admin of (admins.results||[])){
        await ensureAiRoomDailyTargets(env,admin.id);
        const targets=await env.CMS_DB.prepare('SELECT agent_id,task FROM cms_ai_room_daily_targets WHERE admin_id=? AND enabled=1 ORDER BY agent_id').bind(admin.id).all();
        for(const target of (targets.results||[])){
          const agentId=target.agent_id;
          if(!AI_ROOM_AGENTS[agentId])continue;
          // The Master Director owns up to three real editorial production pipelines per Jakarta day.
          // Each parent delegates to Researcher, SEO, Media, Writer and Editor; all outputs remain drafts.
          const dailyTasks=agentId==='team'?[
            {suffix:'football-news',message:'Buatkan berita sepak bola internasional terbaru untuk workspace Berita VANNDIK. Pilih satu perkembangan global yang benar-benar aktual dan masih relevan saat riset; cakup berbagai liga, klub, tim nasional, transfer atau sepak bola wanita. Utamakan fakta primer dan dua sumber independen yang berhasil dibaca. Siapkan draft lengkap, SEO, visual berlisensi bila tersedia, dan QA. Jangan memaksakan topik jika bukti tidak cukup.'},
            {suffix:'football-news-2',message:'Buatkan berita sepak bola internasional kedua untuk workspace Berita VANNDIK. Pilih perkembangan aktual lain yang berbeda dari berita pertama; prioritaskan transfer resmi, kabar klub/pemain, kompetisi berbeda, tim nasional atau sepak bola wanita. Pastikan bukan duplikasi sudut/kejadian berita pertama, gunakan fakta primer dan dua sumber independen yang berhasil dibaca. Jika tidak ada cerita kedua yang layak, laporkan tidak ada topik yang lolos dan jangan membuat draft kosong atau spekulatif.'},
            {suffix:'football-analysis',message:'Buatkan artikel analisis sepak bola internasional untuk workspace Artikel VANNDIK. Pilih satu isu yang sedang berkembang dan punya nilai penjelasan/analisis bagi pembaca global; bukan mengulang berita atau membuat fakta lama seolah baru. Gunakan sumber primer dan minimal dua sumber independen yang berhasil dibaca, sertakan konteks, analisis yang dibedakan dari fakta, SEO, visual berlisensi bila tersedia, dan QA. Jangan memaksakan topik jika bukti tidak cukup.'}
          ]:[{suffix:agentId,message:target.task}];
          for(const dailyTask of dailyTasks){
            const id='daily-'+dayKey+'-'+admin.id+'-'+dailyTask.suffix;
            const task='[TARGET HARIAN '+dayKey+' WIB] '+dailyTask.message;
            const result=await env.CMS_DB.prepare("INSERT OR IGNORE INTO cms_ai_room_jobs(id,admin_id,agent_id,message,status,attempts,next_retry_at,stage,progress) VALUES(?,?,?,?,'queued',0,CURRENT_TIMESTAMP,?,0)").bind(id,admin.id,agentId,task,'Menunggu target harian · '+AI_ROOM_AGENTS[agentId].name).run();
            if(Number(result.meta?.changes||0)>0){
              await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,id,agentId,'daily_target_created','Target harian masuk antrean','queued',dailyTask.suffix+' · Target harian otomatis '+dayKey+' WIB dibuat untuk '+AI_ROOM_AGENTS[agentId].name+'.').run();
              created.push({id,admin_id:admin.id,agent_id:agentId,task:dailyTask.suffix});
            }
          }
        }
      }
      return json({ok:true,date:dayKey,agents:Object.keys(AI_ROOM_DAILY_TARGETS).length,admins:(admins.results||[]).length,created:created.length,jobs:created});
    }
    if (path === 'ai-room/jobs/process' && method === 'POST') {
      await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_scheduler_runs (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
      const schedulerRunId=uid();
      const schedulerAuthorization=request.headers.get('authorization')||'';
      const schedulerToken = env.AI_JOBS_CRON_TOKEN || env.VANNDIK_CRON_TOKEN;
      if (!schedulerToken || schedulerAuthorization !== 'Bearer '+schedulerToken) {
        await env.CMS_DB.prepare("INSERT INTO cms_ai_scheduler_runs(id,endpoint,status,detail) VALUES(?,'jobs/process','unauthorized',?)").bind(schedulerRunId,JSON.stringify({tokenConfigured:!!env.AI_JOBS_CRON_TOKEN,authorizationPresent:!!schedulerAuthorization})).run();
        return json({error:'Unauthorized scheduler.'},401);
      }
      await env.CMS_DB.prepare("INSERT INTO cms_ai_scheduler_runs(id,endpoint,status,detail) VALUES(?,'jobs/process','started',?)").bind(schedulerRunId,JSON.stringify({cron:true})).run();
      await ensureAiRoomTables(env);
      // Pause pending jobs from the retired autonomous daily-production workflow.
      await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='paused',stage='Dihentikan: workflow lama dinonaktifkan',progress=0,updated_at=CURRENT_TIMESTAMP WHERE status='queued' AND (id LIKE 'daily-%' OR message LIKE '[TARGET HARIAN %')").run();
      await env.CMS_DB.prepare("UPDATE cms_ai_scheduler_runs SET status='schema_ready',detail=? WHERE id=?").bind(JSON.stringify({stage:'ensureAiRoomTables complete'}),schedulerRunId).run();
      const dueContent=await env.CMS_DB.prepare("SELECT id,type,title,slug FROM cms_content WHERE status='scheduled' AND published_at IS NOT NULL AND datetime(published_at)<=datetime('now') ORDER BY published_at LIMIT 50").all();
      const scheduledPublished=[];
      for(const item of (dueContent.results||[])) {
        const update=await env.CMS_DB.prepare("UPDATE cms_content SET status='published',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='scheduled'").bind(item.id).run();
        if(Number(update.meta?.changes||0)) {
          await audit(env,null,'content.scheduled_published',item.type,item.id,{title:item.title,slug:item.slug,source:'cloudflare_cron'});
          let distribution=null;
          if(['news','article'].includes(item.type)) {
            try {
              const publishedItem=await env.CMS_DB.prepare('SELECT id,type,title,slug,excerpt FROM cms_content WHERE id=?').bind(item.id).first();
              if(publishedItem) distribution=await dispatchContentPush(env,publishedItem);
            } catch(error) {
              console.error('VANNDIK scheduled push dispatch failed',String(error?.message||error).slice(0,180));
              distribution={sent:0,failed:0,skipped:true,reason:'DISPATCH_ERROR'};
            }
          }
          scheduledPublished.push({id:item.id,type:item.type,title:item.title,distribution});
        }
      }
      await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='queued',stage='Memulihkan proses yang terputus',progress=0,next_retry_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE status='processing' AND heartbeat_at < datetime('now','-10 minutes')").run();
      await env.CMS_DB.prepare("UPDATE cms_ai_scheduler_runs SET status='before_reconcile',detail=? WHERE id=?").bind(JSON.stringify({stage:'before_reconcile'}),schedulerRunId).run();
      const reconciledParents=await reconcileAiRoomWaitingParents(env);
      await env.CMS_DB.prepare("UPDATE cms_ai_scheduler_runs SET status='after_reconcile',detail=? WHERE id=?").bind(JSON.stringify({reconciledParents:reconciledParents.length}),schedulerRunId).run();
      const due=await env.CMS_DB.prepare("SELECT * FROM cms_ai_room_jobs WHERE status='queued' AND next_retry_at<=CURRENT_TIMESTAMP ORDER BY CASE WHEN id LIKE 'delegate-%' THEN 0 WHEN message LIKE '[TARGET HARIAN %' THEN 2 ELSE 1 END,next_retry_at,created_at LIMIT 30").all();
      await env.CMS_DB.prepare("UPDATE cms_ai_scheduler_runs SET status='due_loaded',detail=? WHERE id=?").bind(JSON.stringify({dueCount:(due.results||[]).length}),schedulerRunId).run();
      const results=[];let processedJobs=0;
      for(const job of (due.results||[])){
        if(processedJobs>=2)break;
        let dependencyIds=[];try{dependencyIds=JSON.parse(job.depends_on||'[]');if(!Array.isArray(dependencyIds))dependencyIds=[];}catch{dependencyIds=[];}
        const dependencyRows=[];
        for(const dependencyId of dependencyIds){const dependency=await env.CMS_DB.prepare('SELECT id,agent_id,status,result_summary,result_data,last_error FROM cms_ai_room_jobs WHERE id=? AND admin_id=?').bind(dependencyId,job.admin_id).first();if(dependency)dependencyRows.push(dependency);}
        const failedDependency=dependencyRows.find(item=>['failed','paused'].includes(item.status));
        if(failedDependency||dependencyRows.length!==dependencyIds.length){
          const reason=failedDependency?'Dependensi '+failedDependency.agent_id+' gagal: '+(failedDependency.last_error||failedDependency.result_summary||'tidak ada hasil'):'Job dependensi tidak ditemukan.';
          await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='failed',stage='Dependensi gagal',progress=0,last_error=?,updated_at=CURRENT_TIMESTAMP,finished_at=CURRENT_TIMESTAMP WHERE id=? AND status='queued'").bind(reason.slice(0,900),job.id).run();
          await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),job.admin_id,job.id,job.agent_id,'dependency_failed','Dependensi gagal','failed',reason.slice(0,900)).run();continue;
        }
        if(dependencyRows.some(item=>item.status!=='completed'))continue;
        processedJobs++;
        const dependencyContext=dependencyRows.length?'\n\nHASIL DEPENDENSI YANG SUDAH SELESAI (gunakan sebagai konteks, jangan mengarang):\n'+dependencyRows.map(aiRoomDependencySummary).join('\n\n'):'';
        await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='processing',stage='Memanggil provider AI gratis',progress=20,started_at=COALESCE(started_at,CURRENT_TIMESTAMP),heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(job.id).run();
        await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),job.admin_id,job.id,job.agent_id,'started','Memanggil provider AI gratis','processing','Worker mulai menjalankan satu pemanggilan model untuk tugas ini.').run();
        try{
          const history=await env.CMS_DB.prepare('SELECT role,agent_id,content FROM cms_ai_room_messages WHERE admin_id=? ORDER BY created_at DESC,rowid DESC LIMIT 14').bind(job.admin_id).all();
          const conversation=(history.results||[]).reverse();
          const executionMessage=job.message+dependencyContext;
          if(!conversation.some(item=>item.role==='user'&&item.content===job.message)) conversation.push({role:'user',agent_id:job.agent_id,content:job.message});
          if(dependencyContext)conversation.push({role:'user',agent_id:job.agent_id,content:dependencyContext});
          const memory=await getCentralAiMemory(env);
          let cmsContext=await getAiRoomCmsContext(env, job.message);
          let result,mediaAsset=null;
          if(job.agent_id==='media'){
            mediaAsset=await findLicensedEditorialImage(job.message);
            result=mediaAsset
              ? {answer:'Foto editorial ditemukan dan lisensinya diverifikasi melalui metadata Wikimedia Commons. Judul: '+mediaAsset.title+'. Lisensi: '+mediaAsset.license+'. URL aset: '+mediaAsset.image_url+'. Sumber/atribusi: '+mediaAsset.source_url,speakerId:'media',provider:'wikimedia_commons',model:'Commons API',task:{tier:'work'},action:null}
              : {answer:'Tidak ditemukan aset visual yang cocok dan lolos pemeriksaan lisensi untuk topik ini. Tidak ada gambar yang dipasang. Pembuatan draft teks tetap dapat dilanjutkan tanpa gambar; QA akan menandai kebutuhan visual sebelum publikasi.',speakerId:'media',provider:'wikimedia_commons',model:'Commons API',task:{tier:'work'},action:null};
          } else {
            if(job.agent_id==='editor'){
              const writerDep=dependencyRows.find(item=>item.agent_id==='writer');
              const writerMeta=parseAiRoomJobSummary(writerDep?.result_data);
              const targetId=writerMeta?.draft?.id||'';
              const draftRows=targetId
                ? await env.CMS_DB.prepare("SELECT c.id,c.type,c.title,c.slug,c.excerpt,substr(c.body,1,16000) AS body,c.image_url,c.category,c.tags,c.status,s.seo_title,s.seo_description,s.seo_keywords,s.seo_score FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.id=? AND c.status='draft'").bind(targetId).all()
                : await env.CMS_DB.prepare("SELECT c.id,c.type,c.title,c.slug,c.excerpt,substr(c.body,1,16000) AS body,c.image_url,c.category,c.tags,c.status,s.seo_title,s.seo_description,s.seo_keywords,s.seo_score FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.status='draft' AND c.type IN ('article','news') ORDER BY c.updated_at DESC LIMIT 3").all();
              cmsContext={...cmsContext,editorial_drafts:draftRows.results||[]};
            }
            result=await callAiRoomProvider(env,conversation,job.agent_id,memory,executionMessage,cmsContext);
            if(job.agent_id==='researcher'){
              const sourcePool=[...(result.research?.sources||[]),...(result.research?.google_news?.sources||[]),...(result.research?.football_publisher_feeds?.sources||[])];
              const verifiedSources=sourcePool.filter(source=>source?.read===true&&/^https:\/\//i.test(String(source.url||''))&&String(source.page_excerpt||'').trim().length>120);
              const sourceHosts=source=>{try{return new URL(source.url).hostname.toLowerCase().replace(/^www\./,'');}catch{return '';}};
              const uniqueByHost=[...new Map(verifiedSources.map(source=>[sourceHosts(source),source]).filter(([host])=>!!host)).values()];
              if(uniqueByHost.length<2) throw new Error('Riset ditahan: hanya '+uniqueByHost.length+' domain sumber independen yang berhasil dibaca; minimal dua domain wajib tersedia sebelum membuat klaim tren atau draft.');
              const citedSources=verifiedSources.filter(source=>String(result.answer||'').includes(source.url));
              const citedHosts=[...new Set(citedSources.map(sourceHosts).filter(Boolean))];
              if(citedHosts.length<2){
                const sourceList=uniqueByHost.slice(0,5).map((source,index)=>'[S'+(index+1)+'] '+String(source.page_title||source.title||source.source||'Sumber terverifikasi').slice(0,180)+' — '+source.url).join('\n');
                result.answer=String(result.answer||'')+'\n\nSUMBER YANG DIBACA DAN DIVERIFIKASI:\n'+sourceList;
              }
            }
            if(job.agent_id==='writer'&&isAiRoomContentCreationRequest(job.message)&&result.action?.type==='create_content'){
              const researcherDep=dependencyRows.find(item=>item.agent_id==='researcher');
              const research=parseAiRoomJobSummary(researcherDep?.result_data).research||{};
              const sources=[...(research.sources||[]),...(research.google_news?.sources||[]),...(research.football_publisher_feeds?.sources||[])].filter(source=>source?.read===true&&/^https:\/\//i.test(String(source.url||'')));
              const draftBody=String(result.action.content?.body||'');
              const cited=sources.filter(source=>draftBody.includes(source.url));
              const citedHosts=[...new Set(cited.map(source=>{try{return new URL(source.url).hostname.toLowerCase().replace(/^www\./,'');}catch{return '';}}).filter(Boolean))];
              const footballContent=/\b(?:football|soccer|sepak bola)\b/i.test(job.message);
              if(citedHosts.length<2||/https:\/\/[^\s)]+\.\.\./i.test(draftBody)) throw new Error('Draft ditahan: penulis wajib mencantumkan minimal dua URL sumber tepat dari dua domain independen; URL contoh/ellipsis dilarang.');
              if(footballContent&&(!/EDISI INDONESIA/i.test(draftBody)||!/ENGLISH EDITION/i.test(draftBody))) throw new Error('Draft ditahan: edisi Indonesia dan English Edition wajib sama-sama lengkap.');
            }
          }
          let answer=result.answer, actionResult=null, delegationResult=null;
          if(job.agent_id==='team'&&isAiRoomContentCreationRequest(job.message)){
            delegationResult=await enqueueAiRoomDelegations(env,job.admin_id,job.id,result.action?.tasks||[],job.message);
          } else if(result.action?.type==='delegate_tasks'&&job.agent_id==='team'&&!String(job.message||'').startsWith('[TARGET HARIAN ')){
            delegationResult=await enqueueAiRoomDelegations(env,job.admin_id,job.id,result.action.tasks,job.message);
          }
          if(delegationResult?.created?.length)answer+='\n\nPekerjaan sudah dibagi kepada '+delegationResult.created.length+' spesialis: '+delegationResult.created.map(item=>item.name).join(', ')+'. Tugas masuk antrean cloud.';
          const parentContentRequest=job.agent_id==='team'&&isAiRoomContentCreationRequest(job.message);
          if(result.action?.type==='create_content'&&!parentContentRequest) {
            await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET stage='Menyimpan draft ke CMS',progress=80,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(job.id).run();
            await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),job.admin_id,job.id,job.agent_id,'milestone','Menyimpan draft ke CMS','processing','Model mengembalikan aksi create_content; proses penyimpanan draft dimulai.').run();
            const jobAdmin=await env.CMS_DB.prepare('SELECT id,email,display_name,role FROM cms_admins WHERE id=? AND active=1').bind(job.admin_id).first();
            if(!jobAdmin) throw new Error('Admin pemilik antrean tidak aktif; draft tidak dibuat.');
            const contentPayload={...result.action.content};
            const mediaDep=dependencyRows.find(item=>item.agent_id==='media');
            const verifiedAsset=parseAiRoomJobSummary(mediaDep?.result_data).media_asset;
            if(verifiedAsset?.image_url){
              contentPayload.image_url=verifiedAsset.image_url;
              contentPayload.body=String(contentPayload.body||'')+'\n\nKredit foto: '+verifiedAsset.title+'. Sumber: '+verifiedAsset.source_url+'. Lisensi: '+verifiedAsset.license+'. Atribusi: '+(verifiedAsset.artist||verifiedAsset.attribution||'Wikimedia Commons')+'. Lisensi: '+verifiedAsset.license_url;
            }
            actionResult=await createAiRoomDraft(env,jobAdmin,contentPayload,job.message);
            answer+='\n\n'+aiRoomDraftOutcome(actionResult);
          }
          const contentRequest=job.agent_id==='writer'&&isAiRoomContentCreationRequest(job.message);
          const delegationQueued=!!delegationResult?.created?.length;
          const actionSucceeded=parentContentRequest?delegationQueued:!delegationQueued&&(result.action?.type!=='delegate_tasks'||!!delegationResult?.created?.length)&&(!contentRequest||!!actionResult&&!actionResult.type_mismatch);
          if(parentContentRequest&&!delegationQueued)answer+='\n\n[PERLU TINDAKAN] Tidak ada job spesialis yang berhasil dikonfirmasi di antrean. Job induk ditandai gagal.';
          if(result.action?.type==='delegate_tasks'&&!delegationQueued)answer+='\n\n[PERLU TINDAKAN] Tidak ada tugas spesialis yang berhasil dimasukkan ke antrean.';
          if(contentRequest&&!actionResult&&!delegationQueued) answer+='\n\n[PERLU TINDAKAN] Model belum menghasilkan struktur draft yang dapat disimpan. Tidak ada konten baru yang dibuat. Tugas ditandai gagal, bukan selesai.';
          if(delegationQueued)answer+='\n\nStatus: MENUNGGU HASIL SPESIALIS. Job induk belum dianggap selesai. Sistem akan memverifikasi hasil setiap agen dan keberadaan draft nyata di CMS.';
          const replyId=uid();
          const finalStatus=delegationQueued?'waiting':actionSucceeded?'completed':'failed';
          const finalStage=delegationQueued?'Menunggu hasil spesialis':actionSucceeded?'Selesai':'Draft belum tersimpan';
          const qaStatus=job.agent_id==='editor'?(/^\s*(?:PASS|LULUS)\b/i.test(answer)?'PASS':'FAIL'):null;
          const structuredSummary=JSON.stringify({version:1,summary:answer.slice(0,2200),draft:actionResult?{id:actionResult.id,type:actionResult.type,title:actionResult.title,status:actionResult.status,workspace:actionResult.workspace}:null,media_asset:mediaAsset,research:result.research||null,qa_status:qaStatus});
          await env.CMS_DB.batch([
            env.CMS_DB.prepare('INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider,model,task_tier) VALUES(?,?,?,?,?,?,?,?)').bind(replyId,job.admin_id,'assistant',result.speakerId,answer,result.provider,result.model,result.task?.tier||'chat'),
            env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status=?,stage=?,progress=?,attempts=attempts+1,last_error=?,finished_at=?,heartbeat_at=CURRENT_TIMESTAMP,result_summary=?,result_data=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(finalStatus,finalStage,delegationQueued?35:actionSucceeded?100:0,actionSucceeded||delegationQueued?'':'Permintaan membuat konten tidak menghasilkan aksi create_content.',delegationQueued?null:new Date().toISOString(),answer.slice(0,3000),structuredSummary,job.id)
          ]);
          await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),job.admin_id,job.id,job.agent_id,delegationQueued?'delegated':actionSucceeded?'completed':'blocked',finalStage,finalStatus,actionResult?'Draft tersimpan dan siap ditinjau Direktur.':answer.slice(0,500)).run();
          results.push({id:job.id,status:finalStatus,provider:result.provider,model:result.model});
        }catch(error){
          const attempts=Number(job.attempts||0)+1;
          const errorText=String(error?.message||'Provider unavailable').slice(0,1000);
          const quotaExhausted=/4006|daily free allocation|10,000 neurons|kuota harian Cloudflare AI habis/i.test(errorText);
          const status=!quotaExhausted&&attempts>=8?'paused':'queued';
          const delay=quotaExhausted?1440:Math.min(360,5*Math.pow(2,Math.min(attempts-1,6)));
          const stage=status==='paused'?'Dihentikan setelah batas retry':'Menunggu kuota/provider gratis';
          await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status=?,stage=?,progress=0,attempts=?,next_retry_at=datetime('now',?),last_error=?,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status,stage,attempts,'+'+delay+' minutes',errorText,job.id).run();
          await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),job.admin_id,job.id,job.agent_id,'blocked',stage,status,errorText).run();
          results.push({id:job.id,status,attempts,retry_minutes:delay});
        }
      }
      const schedulerDetail={due_count:(due.results||[]).length,processed:results.length,results,reconciled_parents:reconciledParents.length,scheduled_published:scheduledPublished.length};
      await env.CMS_DB.prepare("UPDATE cms_ai_scheduler_runs SET status='completed',detail=? WHERE id=?").bind(JSON.stringify(schedulerDetail).slice(0,12000),schedulerRunId).run();
      return json({ok:true,...schedulerDetail,scheduled_items:scheduledPublished});
    }
    const admin = await currentAdmin(request,env);
    if (path === 'me' && method === 'GET') return admin ? json({authenticated:true,admin}) : json({authenticated:false},401);
    if (!admin) return json({error:'Silakan login terlebih dahulu.'},401);



    if (path.startsWith('ai-room/access/')) {
      await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_room_pin (admin_id TEXT PRIMARY KEY, salt TEXT NOT NULL, pin_hash TEXT NOT NULL, failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
      await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_ai_room_access_sessions (token_hash TEXT PRIMARY KEY, admin_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
      const accessCookie='vanndik_ai_room_session';
      const rawAccess=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(accessCookie+'='))?.slice(accessCookie.length+1)||'';
      let accessToken='';try{accessToken=decodeURIComponent(rawAccess);}catch{}
      if(path==='ai-room/access/status'&&method==='GET'){
        const configured=!!(await env.CMS_DB.prepare('SELECT admin_id FROM cms_ai_room_pin WHERE admin_id=?').bind(admin.id).first());
        return json({configured,unlocked:false});
      }
      if(path==='ai-room/access/setup'&&method==='POST'){
        const data=await body(request),pin=String(data.pin||'');
        if(!/^\d{6}$/.test(pin))return json({error:'PIN harus tepat 6 angka.'},400);
        const exists=await env.CMS_DB.prepare('SELECT admin_id FROM cms_ai_room_pin WHERE admin_id=?').bind(admin.id).first();
        if(exists)return json({error:'PIN RoomChat sudah dibuat. Gunakan tombol ON untuk membuka akses.'},409);
        const salt=to64(crypto.getRandomValues(new Uint8Array(16))),hash=await pbkdf(pin,salt);
        await env.CMS_DB.prepare('INSERT INTO cms_ai_room_pin(admin_id,salt,pin_hash) VALUES(?,?,?)').bind(admin.id,salt,hash).run();
        const token=random(32),tokenHash=await sha(token),expires=new Date(Date.now()+30*60*1000).toISOString();
        await env.CMS_DB.prepare('INSERT INTO cms_ai_room_access_sessions(token_hash,admin_id,expires_at) VALUES(?,?,?)').bind(tokenHash,admin.id,expires).run();
        await audit(env,admin,'ai.room.pin.created','ai-room');
        return json({ok:true,expires_at:expires},200, {'set-cookie':accessCookie+'='+encodeURIComponent(token)+'; HttpOnly; Secure; SameSite=Strict; Path=/api/cms/ai-room; Max-Age=1800'});
      }
      if(path==='ai-room/access/unlock'&&method==='POST'){
        const data=await body(request),pin=String(data.pin||'');
        if(!/^\d{6}$/.test(pin))return json({error:'PIN harus tepat 6 angka.'},400);
        const record=await env.CMS_DB.prepare('SELECT salt,pin_hash,failed_attempts,locked_until FROM cms_ai_room_pin WHERE admin_id=?').bind(admin.id).first();
        if(!record)return json({error:'PIN belum dibuat. Buat PIN keamanan terlebih dahulu.'},409);
        if(record.locked_until&&Date.parse(record.locked_until)>Date.now())return json({error:'Terlalu banyak percobaan. Coba lagi setelah 15 menit.'},429);
        const valid=equal(await pbkdf(pin,record.salt),record.pin_hash);
        if(!valid){
          const attempts=Number(record.failed_attempts||0)+1,locked=attempts>=5?new Date(Date.now()+15*60*1000).toISOString():null;
          await env.CMS_DB.prepare('UPDATE cms_ai_room_pin SET failed_attempts=?,locked_until=?,updated_at=CURRENT_TIMESTAMP WHERE admin_id=?').bind(locked?0:attempts,locked,admin.id).run();
          await audit(env,admin,'ai.room.pin.failed','ai-room');
          return json({error:locked?'PIN salah 5 kali. Akses dikunci selama 15 menit.':'PIN tidak benar. Periksa kembali 6 angka yang dimasukkan.'},401);
        }
        const token=random(32),tokenHash=await sha(token),expires=new Date(Date.now()+30*60*1000).toISOString();
        await env.CMS_DB.batch([
          env.CMS_DB.prepare('UPDATE cms_ai_room_pin SET failed_attempts=0,locked_until=NULL,updated_at=CURRENT_TIMESTAMP WHERE admin_id=?').bind(admin.id),
          env.CMS_DB.prepare('INSERT INTO cms_ai_room_access_sessions(token_hash,admin_id,expires_at) VALUES(?,?,?)').bind(tokenHash,admin.id,expires)
        ]);
        await audit(env,admin,'ai.room.unlocked','ai-room');
        return json({ok:true,expires_at:expires},200,{'set-cookie':accessCookie+'='+encodeURIComponent(token)+'; HttpOnly; Secure; SameSite=Strict; Path=/api/cms/ai-room; Max-Age=1800'});
      }
      if(path==='ai-room/access/lock'&&method==='POST'){
        await env.CMS_DB.prepare('DELETE FROM cms_ai_room_access_sessions WHERE admin_id=?').bind(admin.id).run();
        return json({ok:true},200,{'set-cookie':accessCookie+'=; HttpOnly; Secure; SameSite=Strict; Path=/api/cms/ai-room; Max-Age=0'});
      }
      return json({error:'Rute akses RoomChat tidak ditemukan.'},404);
    }

    if (path === 'ai-room/messages' && method === 'GET') {

      if(new URL(request.url).searchParams.has('mode')){
      const accessRaw=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('vanndik_ai_room_session='))?.slice('vanndik_ai_room_session='.length)||'';
      let accessValue='';try{accessValue=decodeURIComponent(accessRaw);}catch{}
      const accessSession=accessValue?await env.CMS_DB.prepare('SELECT token_hash FROM cms_ai_room_access_sessions WHERE token_hash=? AND admin_id=? AND expires_at>?').bind(await sha(accessValue),admin.id,new Date().toISOString()).first():null;
      if(!accessSession)return json({error:'RoomChat terkunci. Tekan ON dan verifikasi PIN 6 digit terlebih dahulu.'},403);
      }
      await ensureAiRoomTables(env);
      await ensureLocalAiNodeTables(env);
      const requestedMode=new URL(request.url).searchParams.get('mode')==='casual'?'casual':'work';
      const rows=await env.CMS_DB.prepare('SELECT id,role,agent_id,content,provider,model,task_tier,created_at,chat_mode FROM cms_ai_room_messages WHERE admin_id=? AND chat_mode=? ORDER BY created_at DESC,rowid DESC LIMIT 80').bind(admin.id,requestedMode).all();
      const memory=await getCentralAiMemory(env);
      const localNode=await env.CMS_DB.prepare("SELECT id FROM cms_local_nodes WHERE status='active' AND last_seen_at>=datetime('now','-5 minutes') LIMIT 1").first();
      const providers={
        local_node:!!localNode,
        gemini:!!env.GEMINI_API_KEY&&String(env.GEMINI_FREE_ONLY||'').toLowerCase()==='true',
        cloudflare_ai:!!env.AI&&typeof env.AI.run==='function'&&['chat','work'].some(tier=>modelForProvider(env,'cloudflare_ai',{tier},'team')==='@cf/google/gemma-4-26b-a4b-it'),
        gemma_hosted:!!env.GEMMA_API_URL&&!!env.GEMMA_API_KEY&&String(env.GEMMA_FREE_ONLY||'').toLowerCase()==='true',
        groq:!!env.GROQ_API_KEY&&String(env.GROQ_FREE_ONLY||'').toLowerCase()==='true',
        openrouter_free:!!env.OPENROUTER_API_KEY&&String(env.OPENROUTER_FREE_ONLY||'').toLowerCase()==='true'&&!!(modelForProvider(env,'openrouter_free',{tier:'work'},'team')||modelForProvider(env,'openrouter_free',{tier:'chat'},'team'))
      };
      const routing={strategy:'task-and-agent-aware-free-only',chat_priority:['gemini','groq','cloudflare_ai','gemma_hosted','openrouter_free'],work_priority:['gemini','groq','cloudflare_ai','gemma_hosted','openrouter_free'],models:Object.fromEntries(['gemini','cloudflare_ai','gemma_hosted','groq','openrouter_free'].map(id=>[id,{chat:modelForProvider(env,id,{tier:'chat'}),work:modelForProvider(env,id,{tier:'work'})}])),agent_models:Object.fromEntries(Object.keys(AI_ROOM_AGENTS).map(agentId=>{const choose=tier=>{const order=['gemini','groq','cloudflare_ai','gemma_hosted','openrouter_free'];const provider=order.find(id=>providers[id]&&modelForProvider(env,id,{tier},agentId));return provider?{provider,model:modelForProvider(env,provider,{tier},agentId)}:{provider:'none',model:'Tidak tersedia'};};return [agentId,{chat:choose('chat'),work:choose('work')}];}))};
      return json({messages:(rows.results||[]).reverse(),providers,agents:AI_ROOM_AGENTS,memory,provider_order:['local_node'],routing:{...routing,local_node:{online:!!localNode,mode:'local-only-chat'}}});
    }
    if (path === 'ai-room/daily-targets' && method === 'GET') {
      await ensureAiRoomTables(env);
      await ensureAiRoomDailyTargets(env,admin.id);
      const targets=await env.CMS_DB.prepare('SELECT agent_id,task,enabled,updated_at FROM cms_ai_room_daily_targets WHERE admin_id=? ORDER BY agent_id').bind(admin.id).all();
      const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
      const dateParts=Object.fromEntries(parts.map(part=>[part.type,part.value]));
      const dayKey=dateParts.year+'-'+dateParts.month+'-'+dateParts.day;
      const jobs=await env.CMS_DB.prepare("SELECT id,agent_id,status,stage,progress,result_summary,last_error,updated_at FROM cms_ai_room_jobs WHERE admin_id=? AND message LIKE ? ORDER BY created_at DESC").bind(admin.id,'[TARGET HARIAN '+dayKey+' WIB]%').all();
      return json({date:dayKey,targets:targets.results||[],jobs:jobs.results||[]});
    }
    if (path === 'ai-room/daily-targets' && method === 'PUT') {
      await ensureAiRoomTables(env);
      const data=await body(request),agentId=String(data.agentId||''),task=String(data.task||'').trim(),enabled=data.enabled===true;
      if(!AI_ROOM_AGENTS[agentId])return json({error:'Agen target harian tidak dikenal.'},400);
      if(task.length<10||task.length>1500)return json({error:'Instruksi target harian harus 10–1.500 karakter.'},400);
      await ensureAiRoomDailyTargets(env,admin.id);
      await env.CMS_DB.prepare("INSERT INTO cms_ai_room_daily_targets(admin_id,agent_id,task,enabled,updated_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(admin_id,agent_id) DO UPDATE SET task=excluded.task,enabled=excluded.enabled,updated_at=CURRENT_TIMESTAMP").bind(admin.id,agentId,task,enabled?1:0).run();
      await audit(env,admin,'ai.daily_target.updated','ai-room-daily-target',agentId,{enabled,task_length:task.length});
      return json({ok:true,agent_id:agentId,enabled,task});
    }
    if (path === 'ai-room/memory' && method === 'GET') {
      await ensureAiRoomTables(env);
      return json({memory:await getCentralAiMemory(env)});
    }
    if (path === 'ai-room/context' && method === 'GET') {
      await ensureAiRoomTables(env);
      return json({context:await getAiRoomCmsContext(env)});
    }
    if (path === 'ai-room/trends' && method === 'GET') {
      const trends=await fetchGoogleTrendsIndonesia();
      return json({
        ok:!trends.error,
        provider:trends.provider||'Google Trends RSS',
        country:'ID',
        checked_at:trends.checked_at||new Date().toISOString(),
        count:Number(trends.count||0),
        trends:Array.isArray(trends.trends)?trends.trends:[],
        error:trends.error||'',
        note:'Google Trends menunjukkan minat pencarian, bukan bukti kebenaran berita. approx_traffic adalah bucket perkiraan dari feed, bukan volume pasti.'
      });
    }
    if (path === 'ai-room/monitor' && method === 'GET') {
      await ensureAiRoomTables(env);
      const [jobs,activity]=await Promise.all([
        env.CMS_DB.prepare("SELECT id,agent_id,message,status,stage,progress,attempts,next_retry_at,last_error,result_summary,depends_on,created_at,updated_at,started_at,finished_at,heartbeat_at FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode='work' ORDER BY created_at DESC LIMIT 60").bind(admin.id).all(),
        env.CMS_DB.prepare("SELECT id,job_id,agent_id,event_type,stage,status,detail,created_at FROM cms_ai_room_activity WHERE admin_id=? AND job_id IN (SELECT id FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode='work') ORDER BY created_at DESC,rowid DESC LIMIT 80").bind(admin.id,admin.id).all()
      ]);
      const now=new Date().toISOString();
      return json({server_time:now,agents:AI_ROOM_AGENTS,jobs:jobs.results||[],activity:activity.results||[],refresh_interval_seconds:5,progress_semantics:'Milestone-based; not token-level model progress.'});
    }
    if (path === 'ai-room/analytics' && method === 'GET') {
      await ensureAiRoomTables(env);
      const days=Math.max(7,Math.min(90,Number(url.searchParams.get('days')||30)));
      const since=`-${days-1} days`;
      const [statusRows,dailyRows,agentRows,responseRows,totals]=await Promise.all([
        env.CMS_DB.prepare("SELECT status,COUNT(*) AS total FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode='work' AND created_at>=datetime('now',?) GROUP BY status").bind(admin.id,since).all(),
        env.CMS_DB.prepare("SELECT date(created_at) AS day,COUNT(*) AS total,SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,SUM(CASE WHEN status IN ('failed','paused') THEN 1 ELSE 0 END) AS failed,SUM(CASE WHEN status IN ('queued','processing','waiting') THEN 1 ELSE 0 END) AS pending FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode='work' AND created_at>=datetime('now',?) GROUP BY date(created_at) ORDER BY day").bind(admin.id,since).all(),
        env.CMS_DB.prepare("SELECT agent_id,COUNT(*) AS total,SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,SUM(CASE WHEN status IN ('failed','paused') THEN 1 ELSE 0 END) AS failed,SUM(CASE WHEN status IN ('queued','processing','waiting') THEN 1 ELSE 0 END) AS pending,MAX(updated_at) AS last_activity FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode='work' AND created_at>=datetime('now',?) GROUP BY agent_id ORDER BY total DESC,agent_id").bind(admin.id,since).all(),
        env.CMS_DB.prepare("SELECT agent_id,COUNT(*) AS responses,MAX(created_at) AS last_response FROM cms_ai_room_messages WHERE admin_id=? AND chat_mode='work' AND role='assistant' AND created_at>=datetime('now',?) GROUP BY agent_id ORDER BY responses DESC,agent_id").bind(admin.id,since).all(),
        env.CMS_DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed, SUM(CASE WHEN status IN ('failed','paused') THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN status IN ('queued','processing','waiting') THEN 1 ELSE 0 END) AS pending, MAX(updated_at) AS last_activity FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode='work' AND created_at>=datetime('now',?)").bind(admin.id,since).first()
      ]);
      const byStatus={queued:0,processing:0,waiting:0,completed:0,paused:0,failed:0};
      for(const row of statusRows.results||[]) byStatus[row.status]=Number(row.total||0);
      const daily=Array.from({length:days},(_,i)=>{
        const date=new Date();date.setUTCHours(0,0,0,0);date.setUTCDate(date.getUTCDate()-(days-1-i));
        const day=date.toISOString().slice(0,10);
        const row=(dailyRows.results||[]).find(x=>x.day===day);
        return {day,total:Number(row?.total||0),completed:Number(row?.completed||0),failed:Number(row?.failed||0),pending:Number(row?.pending||0)};
      });
      return json({period_days:days,generated_at:new Date().toISOString(),totals:{total:Number(totals?.total||0),completed:Number(totals?.completed||0),failed:Number(totals?.failed||0),pending:Number(totals?.pending||0),last_activity:totals?.last_activity||null},by_status:byStatus,daily,agents:(agentRows.results||[]).map(x=>({...x,total:Number(x.total||0),completed:Number(x.completed||0),failed:Number(x.failed||0),pending:Number(x.pending||0)})),agent_responses:(responseRows.results||[]).map(x=>({...x,responses:Number(x.responses||0)})),source:'D1 · cms_ai_room_jobs + cms_ai_room_messages'});
    }
    if (path === 'ai-room/jobs' && method === 'GET') {
      await ensureAiRoomTables(env);
      const chatMode=url.searchParams.get('mode')==='casual'?'casual':'work';
      if(url.searchParams.has('mode')){
        const accessRaw=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('vanndik_ai_room_session='))?.slice('vanndik_ai_room_session='.length)||'';
        let accessValue='';try{accessValue=decodeURIComponent(accessRaw);}catch{}
        const accessSession=accessValue?await env.CMS_DB.prepare('SELECT token_hash FROM cms_ai_room_access_sessions WHERE token_hash=? AND admin_id=? AND expires_at>?').bind(await sha(accessValue),admin.id,new Date().toISOString()).first():null;
        if(!accessSession)return json({error:'RoomChat terkunci. Tekan ON dan verifikasi PIN 6 digit terlebih dahulu.'},403);
      }
      const rows=await env.CMS_DB.prepare('SELECT id,agent_id,message,status,stage,progress,attempts,next_retry_at,last_error,result_summary,depends_on,created_at,updated_at,started_at,finished_at,heartbeat_at FROM cms_ai_room_jobs WHERE admin_id=? AND chat_mode=? ORDER BY created_at DESC LIMIT 50').bind(admin.id,chatMode).all();
      return json({jobs:rows.results||[],mode:chatMode});
    }
    if (path === 'ai-room/memory' && method === 'PUT') {
      await ensureAiRoomTables(env);
      const data=await body(request), allowed=new Set(['identity','goals','operating_rules','architecture']);
      const entries=Array.isArray(data.memory)?data.memory:[];
      if(!entries.length||entries.length>4)return json({error:'Kirim 1 sampai 4 bagian memori.'},400);
      for(const item of entries){
        const key=String(item.key||'');
        const value=String(item.value||'').trim();
        if(!allowed.has(key)||!value||value.length>5000)return json({error:'Kunci atau isi memori tidak valid.'},400);
        await env.CMS_DB.prepare('UPDATE cms_ai_memory SET memory_value=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE memory_key=?').bind(value,admin.id,key).run();
      }
      await audit(env,admin,'ai.memory.updated','ai-memory','',{keys:entries.map(x=>String(x.key))});
      return json({ok:true,memory:await getCentralAiMemory(env)});
    }
    if (path === 'ai-room/messages' && method === 'DELETE') {

      if(new URL(request.url).searchParams.has('mode')){
      const accessRaw=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('vanndik_ai_room_session='))?.slice('vanndik_ai_room_session='.length)||'';
      let accessValue='';try{accessValue=decodeURIComponent(accessRaw);}catch{}
      const accessSession=accessValue?await env.CMS_DB.prepare('SELECT token_hash FROM cms_ai_room_access_sessions WHERE token_hash=? AND admin_id=? AND expires_at>?').bind(await sha(accessValue),admin.id,new Date().toISOString()).first():null;
      if(!accessSession)return json({error:'RoomChat terkunci. Tekan ON dan verifikasi PIN 6 digit terlebih dahulu.'},403);
      }
      await ensureAiRoomTables(env);
      await ensureLocalAiNodeTables(env);
      await env.CMS_DB.batch([
        env.CMS_DB.prepare("UPDATE cms_local_node_jobs SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE admin_id=? AND status IN ('queued','leased')").bind(admin.id),
        env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='paused',stage='Dibatalkan saat riwayat chat dibersihkan',progress=0,finished_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE admin_id=? AND status='waiting'").bind(admin.id),
        env.CMS_DB.prepare('DELETE FROM cms_ai_room_messages WHERE admin_id=?').bind(admin.id)
      ]);
      await audit(env,admin,'ai.room.cleared','ai-room');
      return json({ok:true});
    }
    if (path === 'ai-room/messages' && method === 'POST') {

      if(new URL(request.url).searchParams.has('mode')){
      const accessRaw=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('vanndik_ai_room_session='))?.slice('vanndik_ai_room_session='.length)||'';
      let accessValue='';try{accessValue=decodeURIComponent(accessRaw);}catch{}
      const accessSession=accessValue?await env.CMS_DB.prepare('SELECT token_hash FROM cms_ai_room_access_sessions WHERE token_hash=? AND admin_id=? AND expires_at>?').bind(await sha(accessValue),admin.id,new Date().toISOString()).first():null;
      if(!accessSession)return json({error:'RoomChat terkunci. Tekan ON dan verifikasi PIN 6 digit terlebih dahulu.'},403);
      }
      await ensureAiRoomTables(env);
      await ensureLocalAiNodeTables(env);
      const data=await body(request), message=String(data.message||'').trim(), requestedAgentId=String(data.agentId||'team');
      const chatMode=String(data.mode||'work')==='casual'?'casual':'work';
      const agentId=chatMode==='casual'?'team':requestedAgentId;
      if(!message||message.length>3000)return json({error:'Pesan wajib diisi dan maksimal 3.000 karakter.'},400);
      const agent=AI_ROOM_AGENTS[agentId];if(!agent)return json({error:'Agen tidak dikenal.'},400);
      const history=await env.CMS_DB.prepare('SELECT role,agent_id,content FROM cms_ai_room_messages WHERE admin_id=? AND chat_mode=? ORDER BY created_at DESC,rowid DESC LIMIT 11').bind(admin.id,chatMode).all();
      const conversation=[...(history.results||[]).reverse(),{role:'user',agent_id:agentId,content:message}];
      let answer='',used='',model='',attempts=[],speakerId='team',resultTaskTier='chat',deterministicSuccess=true,waitingForDelegation=false;
      const jobId=uid();
      let executingAgentId=agentId;
      await env.CMS_DB.prepare("INSERT INTO cms_ai_room_jobs(id,admin_id,agent_id,message,status,attempts,next_retry_at,stage,progress,started_at,heartbeat_at,chat_mode) VALUES(?,?,?,?, 'waiting',0,CURRENT_TIMESTAMP,'Menunggu VANNDIK Local AI Node',10,NULL,CURRENT_TIMESTAMP,?)").bind(jobId,admin.id,agentId,message,chatMode).run();
      await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,agentId,'queued','Menunggu VANNDIK Local AI Node','waiting','Permintaan Direktur diterima; menunggu perangkat Ollama lokal.').run();
      const localAffiliateUrl=chatMode==='work'?extractAiRoomAffiliateImportUrl(message):'';
      const localPublishRequested=chatMode==='work'&&/(terbitkan|publikasikan|publish|tayangkan|naikkan\s+(?:ke\s+)?tayang)/i.test(message);
      if(!localAffiliateUrl&&!localPublishRequested){
        const localJobId=uid(),userMessageId=uid();
        const payload=JSON.stringify({message,agent_id:agentId,mode:chatMode,message_id:userMessageId});
        const taskTier=chatMode==='casual'?'chat':'work';
        const waitingText='Pesan diterima dan menunggu VANNDIK Local AI Node. Pastikan komputer yang menjalankan Ollama aktif dan perintah vanndik-node serve sedang berjalan. Tidak ada provider AI cloud yang dipanggil untuk percakapan ini.';
        await env.CMS_DB.batch([
          env.CMS_DB.prepare("INSERT INTO cms_local_node_jobs(id,cms_job_id,admin_id,payload_json,status) VALUES(?,?,?,?,'queued')").bind(localJobId,jobId,admin.id,payload),
          env.CMS_DB.prepare('INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider,chat_mode) VALUES(?,?,?,?,?,?,?)').bind(userMessageId,admin.id,'user',agentId,message,'',chatMode),
          env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='waiting',stage='Menghubungkan ke VANNDIK Local AI Node',progress=10,started_at=NULL,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(jobId)
        ]);
        await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,agentId,'queued','Menunggu VANNDIK Local AI Node','waiting','Job lokal '+localJobId+' dibuat; model hosted tidak digunakan.').run();
        await audit(env,admin,'ai.room.local_node_queued','ai-room',jobId,{local_job_id:localJobId,chat_mode:chatMode});
        return json({ok:true,accepted:true,provider:'ollama_local',jobId,localJobId,message:'Pesan diterima. VANNDIK AI sedang menyiapkan jawaban.'},202);
      }
      try{
        const affiliateImportUrl=chatMode==='work'?extractAiRoomAffiliateImportUrl(message):'';
        if(affiliateImportUrl){
          try{
            await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET stage='Memverifikasi dan menyimpan produk affiliate',progress=45,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(jobId).run();
            await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,'catalog','milestone','Memverifikasi halaman affiliate','processing','AI Room meneruskan link ke importer katalog produk terverifikasi.').run();
            const item=await analyzeAffiliateProduct(env,admin,affiliateImportUrl);
            answer=item.needsReview?'[RAFI · PRODUCT & CATALOG] Link affiliate berhasil dimasukkan ke workspace Produk VANNDIK sebagai draft pemeriksaan.\n\nNama sementara: '+item.title+'\nKategori: '+(item.category||'Belum ditentukan')+'\nHarga: '+(item.price||'Belum terbaca')+'\nStatus: PERLU MELENGKAPI DATA — TIDAK DIPUBLIKASIKAN\nID produk: '+item.id+'\n\nGoogle/Bing bukan syarat impor. Data yang tidak berhasil dibaca dari Shopee ditandai untuk pemeriksaan manual. Lengkapi nama, deskripsi, dan foto sebelum publikasi.':'[RAFI · PRODUCT & CATALOG] Produk berhasil dibaca dan disimpan ke workspace Produk VANNDIK.\n\nNama: '+item.title+'\nKategori: '+(item.category||'Belum ditentukan')+'\nHarga: '+(item.price||'Tidak tersedia dari sumber')+'\nStatus: DRAFT — MENUNGGU PERSETUJUAN DIREKTUR\nID produk: '+item.id+'\n\nProduk sudah masuk Admin CMS → Produk Affiliate. Produk belum ditampilkan ke publik. Periksa detail dan tekan “Tampilkan” setelah menyetujui.';
            model='affiliate-product-import';used='VANNDIK CMS';speakerId='catalog';resultTaskTier='work';executingAgentId='catalog';deterministicSuccess=true;
            await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,'catalog','milestone','Produk tersimpan sebagai draft','completed',('Produk '+item.title+' · ID '+item.id).slice(0,500)).run();
          }catch(importError){
            const reason=String(importError?.message||'Impor produk gagal.').slice(0,500);
            try{await audit(env,admin,'affiliate.product.failed','product','',{sourceUrl:affiliateImportUrl,reason});}catch{}
            answer='[RAFI · PRODUCT & CATALOG] Produk belum berhasil dimasukkan ke katalog.\n\nAlasan: '+reason+'\n\nTidak ada produk yang diterbitkan. Periksa kembali link atau kelengkapan metadata sumber, lalu coba impor ulang.';
            model='affiliate-product-import';used='VANNDIK CMS';speakerId='catalog';resultTaskTier='work';executingAgentId='catalog';deterministicSuccess=false;
          }
        } else {
        // A direct publish instruction from the authenticated Director is the approval.
        // Execute deterministically against D1 instead of asking the language model to mutate CMS state.
        const moveResult=null; // Chat is read-only; content changes happen in the CMS editor.
        const publishRequested=chatMode==='work'&&/(terbitkan|publikasikan|publish|tayangkan|naikkan\s+(?:ke\s+)?tayang)/i.test(message);
        // Publishing Assistant never publishes from chat; approval must happen in the CMS review UI.
        const publishResult=null;
        if(moveResult||publishRequested) {
          const outcomes=[];
          if(moveResult) outcomes.push(moveResult.message);
          if(publishRequested) outcomes.push('Publikasi tidak dilakukan dari ruang AI. Konten tetap aman sebagai draft. Buka workspace Berita, Artikel, atau Produk Affiliate, periksa preview, lalu gunakan tombol persetujuan dan publikasi di CMS.');
          answer=outcomes.join('\n\n');
          deterministicSuccess=(!moveResult||moveResult.moved);
          model='cms-approval-guard';used='VANNDIK CMS';speakerId='team';resultTaskTier='work';executingAgentId='team';
          if(deterministicSuccess) await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)")
            .bind(uid(),admin.id,jobId,'editor','milestone','Memverifikasi perubahan CMS','completed',answer.slice(0,500)).run();
        } else {
          const memory=chatMode==='casual'?[]:await getCentralAiMemory(env);
          const cmsContext=chatMode==='casual'?{}:await getAiRoomCmsContext(env, message);
          const result=await callAiRoomProvider(env,conversation,agentId,memory,message,cmsContext,chatMode);
          answer=result.answer;model=result.model;used=result.provider;attempts=result.attempts||[];speakerId=result.speakerId;resultTaskTier=result.task?.tier||'chat';
          executingAgentId=AI_ROOM_AGENTS[speakerId]?speakerId:(AI_ROOM_AGENTS[agentId]?agentId:'team');
          if(executingAgentId!==agentId){
            await env.CMS_DB.batch([
              env.CMS_DB.prepare('UPDATE cms_ai_room_jobs SET agent_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(executingAgentId,jobId),
              env.CMS_DB.prepare("UPDATE cms_ai_room_activity SET agent_id=? WHERE job_id=? AND event_type='started'").bind(executingAgentId,jobId)
            ]);
          }
          let delegationResult=null;
          if(false&&chatMode!=='casual'&&agentId==='team'&&isAiRoomContentCreationRequest(message)){
            delegationResult=await enqueueAiRoomDelegations(env,admin.id,jobId,result.action?.tasks||[],message);
            waitingForDelegation=delegationResult.created.length>0;
            if(!waitingForDelegation){
              deterministicSuccess=false;
              answer+='\n\n[PERLU TINDAKAN] Tidak ada job spesialis yang berhasil dikonfirmasi di antrean. Master Director tidak akan menandai tugas selesai.';
            }
          } else if(false&&chatMode!=='casual'&&result.action?.type==='delegate_tasks'&&agentId==='team'&&!message.startsWith('[TARGET HARIAN ')){
            delegationResult=await enqueueAiRoomDelegations(env,admin.id,jobId,result.action.tasks,message);
            if(delegationResult.created.length){
              const names=delegationResult.created.map(item=>item.name).join(', ');
              answer+='\n\nSaya sudah membagi pekerjaan kepada '+delegationResult.created.length+' spesialis: '+names+'. Tugas telah masuk antrean cloud; hasil akan muncul setelah masing-masing agen menyelesaikan pekerjaannya.';
            } else {
              answer+='\n\nBelum ada tugas spesialis yang berhasil dimasukkan ke antrean. Saya perlu memperjelas pembagian tugas.';
              deterministicSuccess=false;
            }
          }
          if(waitingForDelegation&&delegationResult?.created?.length){
            answer+='\n\nPekerjaan telah benar-benar dimasukkan ke antrean cloud: '+delegationResult.created.map(item=>item.name).join(', ')+'. Status job induk: MENUNGGU HASIL SPESIALIS; belum selesai sampai draft dan QA diverifikasi.';
          }
          if(false&&chatMode!=='casual'&&result.action?.type==='create_content'&&!(agentId==='team'&&isAiRoomContentCreationRequest(message))) {
            await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET stage='Menyimpan draft ke CMS',progress=80,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(jobId).run();
            await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,executingAgentId,'milestone','Menyimpan draft ke CMS','processing','Model mengembalikan aksi create_content; proses penyimpanan draft dimulai.').run();
            const actionResult=await createAiRoomDraft(env,admin,result.action.content,message);
            if(actionResult.type_mismatch) deterministicSuccess=false;
            answer+='\n\n'+aiRoomDraftOutcome(actionResult);
          }
          if(chatMode!=='casual'&&result.action?.type==='create_content') {
            deterministicSuccess=false;
            answer+='\\n\\n[WORKFLOW PUBLISHING ASSISTANT] AI tidak membuat konten dari nol. Masukkan naskah dan foto Anda melalui workspace Berita atau Artikel terlebih dahulu. AI Publishing Assistant hanya membantu menyempurnakan materi yang Anda sediakan; hasil akhir tetap menunggu persetujuan Anda.';
          }
          if(chatMode!=='casual'&&isAiRoomContentCreationRequest(message)&&result.action?.type!=='create_content'&&!(delegationResult?.created?.length)) {
            deterministicSuccess=false;
            answer+='\n\n[PERLU TINDAKAN] Model belum menghasilkan struktur draft yang dapat disimpan ke CMS. Tidak ada konten baru yang dibuat. Tugas ditandai gagal, bukan selesai.';
          }
        }
        }
      }catch(error){
        const detail=String(error?.message||'Semua provider AI tidak tersedia.');
        if(chatMode==='casual'){
          await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='failed',stage='Provider gratis tidak tersedia',progress=0,last_error=?,finished_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(detail.slice(0,500),jobId).run();
          return json({error:'Teman-teman sedang belum bisa membalas karena provider gratis tidak tersedia. Coba lagi nanti. Detail: '+detail.slice(0,300)},503);
        }
        const userId=uid();
        const statusId=uid();
        await env.CMS_DB.batch([
          env.CMS_DB.prepare("INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider) VALUES(?,?,?,?,?,?)").bind(userId,admin.id,'user',agentId,message,''),
          env.CMS_DB.prepare("INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider) VALUES(?,?,?,?,?,?)").bind(statusId,admin.id,'system',agentId,'Pesan Anda sudah diterima dan disimpan di antrean cloud. Saat ini seluruh provider AI yang dikonfigurasi belum berhasil menjawab. VANNDIK akan mencoba kembali otomatis; belum ada jawaban agen yang dibuat. Detail teknis: '+detail.slice(0,500),'queue')
        ]);
        const quotaExhausted=/4006|daily free allocation|10,000 neurons|kuota harian Cloudflare AI habis/i.test(detail);
        const retryMinutes=quotaExhausted?1440:5;
        const retryStage=quotaExhausted?'Menunggu reset kuota gratis':'Menunggu kuota/provider gratis';
        await env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status='queued',stage=?,progress=0,next_retry_at=datetime('now',?),last_error=?,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(retryStage,'+'+retryMinutes+' minutes',detail.slice(0,1000),jobId).run();
        await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,agentId,'blocked','Menunggu kuota/provider gratis','queued',detail.slice(0,1000)).run();
        await audit(env,admin,'ai.room.queued','ai-room',jobId,{reason:detail.slice(0,500)});
        return json({ok:true,queued:true,jobId,message:'Semua provider AI sedang tidak tersedia. Pesan disimpan di antrean cloud dan akan dicoba kembali otomatis.',reason:detail.slice(0,500)},202);
      }
      if(!answer)return json({error:'Tidak ada provider AI yang mengembalikan jawaban.'},503);
      const userId=uid(),assistantId=uid();
      const parentStatus=waitingForDelegation?'waiting':deterministicSuccess?'completed':'failed';
      const parentStage=waitingForDelegation?'Menunggu hasil spesialis':deterministicSuccess?'Selesai':'Perlu tindakan Direktur';
      await env.CMS_DB.batch([
        env.CMS_DB.prepare('INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider,chat_mode) VALUES(?,?,?,?,?,?,?)').bind(userId,admin.id,'user',agentId,message,'',chatMode),
        env.CMS_DB.prepare('INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider,model,task_tier,chat_mode) VALUES(?,?,?,?,?,?,?,?,?)').bind(assistantId,admin.id,'assistant',speakerId||agentId,answer,used,model,resultTaskTier,chatMode),
        env.CMS_DB.prepare("UPDATE cms_ai_room_jobs SET status=?,stage=?,progress=?,finished_at=?,heartbeat_at=CURRENT_TIMESTAMP,last_error=?,result_summary=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(parentStatus,parentStage,waitingForDelegation?35:deterministicSuccess?100:0,waitingForDelegation?null:new Date().toISOString(),deterministicSuccess||waitingForDelegation?'':answer.slice(0,500),answer.slice(0,2500),jobId)
      ]);
      await env.CMS_DB.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),admin.id,jobId,executingAgentId,waitingForDelegation?'delegated':deterministicSuccess?'completed':'blocked',parentStage,parentStatus,answer.slice(0,500)).run();
      await audit(env,admin,'ai.room.message','ai-room',assistantId,{requested_agent:agentId,executing_agent:executingAgentId,provider:used,model,jobId});
      return json({ok:true,jobId,user:{id:userId,role:'user',agent_id:agentId,content:message},reply:{id:assistantId,role:'assistant',agent_id:speakerId||agentId,content:answer,provider:used,created_at:new Date().toISOString()},provider:used,model,task_tier:resultTaskTier,attempts});
    }

    if (path === 'product/analyze' && method === 'POST') {
      const data=await body(request);
      if(!data.url||String(data.url).length>2000)return json({error:'Masukkan satu link affiliate yang valid (maksimal 2.000 karakter).'},400);
      try{const item=await analyzeAffiliateProduct(env,admin,String(data.url));return json({ok:true,item},201);}
      catch(error){
        let sourceUrl=String(data.url).slice(0,2000);
        try{const parsed=new URL(sourceUrl);if(!['http:','https:'].includes(parsed.protocol))sourceUrl='';}catch{sourceUrl='';}
        try{await audit(env,admin,'affiliate.product.failed','product','',{sourceUrl,reason:String(error?.message||'Verifikasi produk gagal.').slice(0,500)});}catch{}
        return json({error:error?.message||'Analisis produk gagal.'},422);
      }
    }
    if (path === 'product/image' && method === 'POST') {
      const data=await body(request),productId=String(data.id||''),imageUrl=String(data.imageUrl||'');
      if(!productId||productId.length>80)return json({error:'ID produk tidak valid.'},400);
      let parsed;try{parsed=new URL(imageUrl)}catch{return json({error:'URL gambar tidak valid.'},400);}
      if(parsed.protocol!=='https:'||parsed.hostname!=='drive.google.com'||parsed.pathname!=='/uc'||!parsed.searchParams.get('id'))return json({error:'Gambar harus berasal dari folder media Google Drive VANNDIK.'},400);
      const item=await env.CMS_DB.prepare("SELECT * FROM cms_content WHERE id=? AND type='product'").bind(productId).first();
      if(!item)return json({error:'Produk tidak ditemukan.'},404);
      let tags=[];try{tags=JSON.parse(item.tags||'[]')}catch{}
      if(item.status!=='draft')return json({error:'Foto hanya dapat diganti pada produk draft.'},409);
      if(!tags.includes('user-uploaded-image'))tags.push('user-uploaded-image');
      await env.CMS_DB.prepare('UPDATE cms_content SET image_url=?,tags=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(parsed.href,JSON.stringify(tags),productId).run();
      const seo=makeSeo({...item,image_url:parsed.href,og_image:parsed.href});
      await saveSeo(env,productId,seo);
      await audit(env,admin,'affiliate.product.image_attached','product',productId,{source:'google-drive'});
      return json({ok:true,image_url:parsed.href});
    }
    if (path === 'product/ai-process' && method === 'POST') {
      const data=await body(request), productId=String(data.id||'');
      if(!productId||productId.length>80)return json({error:'ID produk tidak valid.'},400);
      const product=await env.CMS_DB.prepare("SELECT * FROM cms_content WHERE id=? AND type='product'").bind(productId).first();
      if(!product)return json({error:'Produk tidak ditemukan.'},404);
      let tags=[];try{tags=JSON.parse(product.tags||'[]')}catch{}
      let affiliate,target;
      try{affiliate=validateProductUrl(product.affiliate_url);target=validateProductUrl(product.target_url)}catch{return json({error:'Produk belum terverifikasi. Agen AI hanya berjalan pada produk dengan tautan sumber yang valid.'},409);}
      if(!tags.includes('metadata-extracted')||!tags.includes('marketplace-page-read')||!product.title||!product.image_url||String(product.excerpt||'').trim().length<25)return json({error:'Produk belum lengkap. Judul, deskripsi, dan foto produk wajib terverifikasi sebelum Agen AI berjalan.'},409);
      if(product.status!=='draft')return json({error:'Agen AI hanya dapat mengubah produk draft. Produk yang sudah tayang harus melalui alur revisi dan persetujuan baru.'},409);
      if(!env.AI||typeof env.AI.run!=='function')return json({error:'Workers AI belum terhubung. Tambahkan binding Workers AI bernama AI pada Cloudflare Pages > Settings > Bindings, lalu deploy ulang. Tidak ada layanan berbayar yang digunakan sebagai pengganti.'},503);
      const existing=await env.CMS_DB.prepare('SELECT status,result_json FROM cms_product_ai_work WHERE product_id=?').bind(productId).first();
      if(existing?.status==='completed')return json({ok:true,alreadyCompleted:true,result:JSON.parse(existing.result_json||'{}')});
      const day=new Date().toISOString().slice(0,10);
      const quota=await env.CMS_DB.prepare("INSERT INTO cms_ai_daily_usage(day,jobs) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET jobs=jobs+1 WHERE jobs<4").bind(day).run();
      if(!quota.meta?.changes)return json({error:'Batas gratis harian VANNDIK tercapai (4 proses produk per hari). Kuota lokal reset pukul 00.00 UTC; kuota Cloudflare juga dapat membatasi penggunaan lebih awal.'},429);
      const model='@cf/google/gemma-4-26b-a4b-it';
      const sourceData={
        name:product.title,description:product.excerpt||'',details:product.body||'',
        category:product.category||'',observedPrice:product.price||'',
        brand:(String(product.body||'').match(/(?:^|\n\n)Merek:\s*([^\n]+)/i)||[])[1]||'',
        marketplace:new URL(target.href).hostname,affiliateUrl:affiliate.href,productPage:target.href
      };
      const prompt=[
        'Anda adalah orkestrator tim konten affiliate VANNDIK. Buat hasil dalam Bahasa Indonesia untuk audiens internasional; jangan mengarang spesifikasi, garansi, stok, rating, review, diskon, klaim kesehatan, atau data pasar.',
        'Gunakan hanya fakta pada DATA SUMBER. Jika data tidak ada, nyatakan tidak tersedia. Perkiraan audiens/positioning harus diberi label hipotesis, bukan fakta.',
        'Peran yang harus dihasilkan dalam satu eksekusi: Product Analyst, Affiliate Strategist, Copywriter, SEO Specialist, dan Quality Control.',
        'PENTING: tidak ada pencarian web atau data tren eksternal dalam proses ini. Isi market_validation dengan "Belum diverifikasi dari sumber pasar eksternal".',
        'Kembalikan JSON valid saja dengan field: product_positioning (string), audience_hypothesis (string), key_benefits (array 3 string berdasarkan sumber), marketing_angle (string), short_copy (string maks 240 karakter), long_description (string 2-4 paragraf), seo_title (string maks 60 karakter), seo_description (string 70-160 karakter), seo_keywords (array 5-8 string), quality_notes (array string), market_validation (string).',
        'Copy harus informatif, natural, tidak berlebihan, dan tidak menambahkan fakta di luar sumber. Jangan menyebut komisi atau menjanjikan hasil.',
        'DATA SUMBER: '+JSON.stringify(sourceData)
      ].join('\n\n');
      try{
        const generated=await env.AI.run(model,{prompt,max_tokens:1400,temperature:0.25,top_p:0.85});
        const raw=String(generated?.response||generated?.result?.response||'').trim();
        const jsonMatch=raw.match(/\{[\s\S]*\}/);
        if(!jsonMatch)throw new Error('Model tidak mengembalikan JSON yang dapat dibaca.');
        const parsed=JSON.parse(jsonMatch[0]);
        const shortCopy=String(parsed.short_copy||'').trim().slice(0,240);
        const longDescription=String(parsed.long_description||'').trim().slice(0,5000);
        const seoTitle=String(parsed.seo_title||product.title).trim().slice(0,60);
        const seoDescription=String(parsed.seo_description||product.excerpt||'').trim().slice(0,160);
        if(shortCopy.length<20||longDescription.length<50||seoDescription.length<40)throw new Error('Hasil AI tidak lengkap. Silakan coba lagi.');
        const result={
          product_positioning:String(parsed.product_positioning||'').slice(0,500),
          audience_hypothesis:String(parsed.audience_hypothesis||'').slice(0,500),
          key_benefits:Array.isArray(parsed.key_benefits)?parsed.key_benefits.slice(0,5).map(x=>String(x).slice(0,240)):[],
          marketing_angle:String(parsed.marketing_angle||'').slice(0,500),
          short_copy:shortCopy,long_description:longDescription,seo_title:seoTitle,seo_description:seoDescription,
          seo_keywords:Array.isArray(parsed.seo_keywords)?parsed.seo_keywords.slice(0,8).map(x=>String(x).slice(0,60)):[],
          quality_notes:Array.isArray(parsed.quality_notes)?parsed.quality_notes.slice(0,8).map(x=>String(x).slice(0,240)):[],
          market_validation:String(parsed.market_validation||'Belum diverifikasi dari sumber pasar eksternal').slice(0,240)
        };
        const bodyText=[product.body||'', 'Deskripsi produk untuk publikasi:',longDescription,result.marketing_angle?'Sudut pemasaran: '+result.marketing_angle:''].filter(Boolean).join('\n\n').slice(0,100000);
        const keywords=result.seo_keywords.join(', ');
        // Keep the original marketplace description in excerpt for the public product card; AI copy stays in the detail body/result.
        await env.CMS_DB.prepare('UPDATE cms_content SET body=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(bodyText,productId).run();
        const seo=makeSeo({...product,excerpt:shortCopy,body:bodyText,seo_title:seoTitle,seo_description:seoDescription,seo_keywords:keywords,canonical_url:new URL('/produk/'+encodeURIComponent(product.slug)+'/','https://vanndik.pages.dev').href,og_image:product.image_url});
        await saveSeo(env,productId,seo);
        await env.CMS_DB.prepare("INSERT INTO cms_product_ai_work(product_id,status,result_json,model,updated_at) VALUES(?,'completed',?,?,CURRENT_TIMESTAMP) ON CONFLICT(product_id) DO UPDATE SET status='completed',result_json=excluded.result_json,model=excluded.model,updated_at=CURRENT_TIMESTAMP").bind(productId,JSON.stringify(result),model).run();
        await audit(env,admin,'affiliate.product.ai_completed','product',productId,{model,marketValidation:'not_external'});
        return json({ok:true,result,model,usage:generated?.usage||null});
      }catch(error){
        await env.CMS_DB.prepare("INSERT INTO cms_product_ai_work(product_id,status,result_json,model,updated_at) VALUES(?,'failed',?,?,CURRENT_TIMESTAMP) ON CONFLICT(product_id) DO UPDATE SET status='failed',result_json=excluded.result_json,model=excluded.model,updated_at=CURRENT_TIMESTAMP").bind(productId,JSON.stringify({error:String(error?.message||'AI gagal').slice(0,400)}),model).run();
        await audit(env,admin,'affiliate.product.ai_failed','product',productId,{model,reason:String(error?.message||'AI gagal').slice(0,400)});
        return json({error:'Proses AI gagal: '+String(error?.message||'Coba lagi nanti.').slice(0,350)},502);
      }
    }
    if (path.startsWith('product/attempts/') && method === 'DELETE') {
      const attemptId=decodeURIComponent(path.slice('product/attempts/'.length));
      if(!attemptId||attemptId.length>100)return json({error:'ID catatan tidak valid.'},400);
      const removed=await env.CMS_DB.prepare("DELETE FROM cms_audit_logs WHERE id=? AND action='affiliate.product.failed'").bind(attemptId).run();
      if(!removed.meta?.changes)return json({error:'Catatan gagal tidak ditemukan.'},404);
      await audit(env,admin,'affiliate.product.failure_deleted','product',attemptId);
      return json({ok:true});
    }
    if (path === 'product/attempts' && method === 'GET') {
      const rows=await env.CMS_DB.prepare("SELECT id,details,created_at FROM cms_audit_logs WHERE action='affiliate.product.failed' ORDER BY created_at DESC LIMIT 100").all();
      const items=(rows.results||[]).map(row=>{let details={};try{details=JSON.parse(row.details||'{}')}catch{}return {id:row.id,sourceUrl:details.sourceUrl||'',reason:details.reason||'Perlu pemeriksaan',created_at:row.created_at};});
      return json({items});
    }
    if (path === 'backup/export' && method === 'GET') {
      const [content, settings, activity, digitalCatalog] = await Promise.all([
        env.CMS_DB.prepare('SELECT * FROM cms_content ORDER BY created_at').all(),
        env.CMS_DB.prepare('SELECT key,value,updated_at FROM cms_site_settings ORDER BY key').all(),
        env.CMS_DB.prepare('SELECT action,target_type,target_id,details,created_at FROM cms_audit_logs ORDER BY created_at DESC LIMIT 5000').all(),
        env.CMS_DB.prepare('SELECT * FROM cms_digital_catalog_meta ORDER BY content_id').all()
      ]);
      const backup = {
        product: 'VANNDIK CMS Backup',
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        note: 'Konten, metadata Game & Aplikasi, pengaturan situs, dan log aktivitas. Kredensial admin, sesi, passkey, serta token Google Drive sengaja tidak disertakan.',
        data: {
          content: content.results || [],
          digitalCatalog: digitalCatalog.results || [],
          settings: settings.results || [],
          activity: activity.results || []
        }
      };
      await audit(env, admin, 'backup.exported', 'backup', '', {
        contentCount: backup.data.content.length,
        settingsCount: backup.data.settings.length
      });
      return json(backup, 200, { 'content-disposition': 'attachment; filename="vanndik-cms-backup.json"' });
    }

    if(path==='digital-repo/analyze'&&method==='POST'){
      const data=await body(request),repositoryUrl=String(data.github_repo_url||'').trim(),type=data.type==='game'?'game':data.type==='app'?'app':'';
      if(!type||!repositoryUrl)return json({error:'Pilih jenis Game atau Aplikasi dan tempel URL GitHub.'},400);
      try{
        await ensureDigitalCatalogTable(env);await ensureSeoTable(env);
        const parsed=new URL(repositoryUrl),parts=parsed.pathname.split('/').filter(Boolean);
        if(parsed.protocol!=='https:'||parsed.hostname!=='github.com'||parts.length!==2)return json({error:'Gunakan link repository GitHub publik, misalnya https://github.com/pemilik/nama-repo.'},400);
        const canonical='https://github.com/'+parts[0]+'/'+parts[1].replace(/\.git$/i,'');
        const duplicate=await env.CMS_DB.prepare("SELECT c.id,c.title FROM cms_digital_catalog_meta dm JOIN cms_content c ON c.id=dm.content_id WHERE dm.repository_url=? AND c.type IN ('game','app') LIMIT 1").bind(canonical).first();
        if(duplicate)return json({error:'Repository ini sudah ada di katalog sebagai "'+duplicate.title+'". Buka item tersebut untuk memperbarui.'},409);
        const research=await collectDigitalRepositoryResearch(canonical,type);
        const generated=await generateDigitalProductResearch(env,research,type);
        let deployment={deployment_url:'',project_name:'',warning:'Cloudflare Pages belum terhubung otomatis.'};
        if(env.CLOUDFLARE_API_TOKEN&&env.CLOUDFLARE_ACCOUNT_ID){
          try{
            const result=await createCloudflarePagesProject(env,{repository:canonical,type,slug:generated.item.slug,buildCommand:generated.report.build_command,outputDirectory:generated.report.output_directory});
            deployment={...result,warning:''};
          }catch(error){deployment.warning=String(error.message||'Cloudflare Pages belum dapat dibuat.').slice(0,300);}
        }
        const existingSlug=await env.CMS_DB.prepare('SELECT id FROM cms_content WHERE slug=? LIMIT 1').bind(generated.item.slug).first();
        if(existingSlug)generated.item.slug=(generated.item.slug+'-'+research.info.full_name.split('/')[1].toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(-12)).slice(0,90);
        const id=uid(),targetUrl=deployment.deployment_url||'';
        const item={type,title:generated.item.title,slug:generated.item.slug,excerpt:generated.item.excerpt,body:generated.item.body,image_url:generated.item.image_url,category:generated.item.category,tags:JSON.stringify(generated.item.tags),status:'draft',affiliate_url:'',target_url:targetUrl,price:'',featured:0,sort_order:0,published_at:null};
        const seo=makeSeo({...item,...generated.seo,canonical_url:'https://vanndik.pages.dev/'+(type==='game'?'game':'aplikasi')+'/'+encodeURIComponent(item.slug)+'/',og_image:item.image_url});
        await env.CMS_DB.prepare('INSERT INTO cms_content(id,type,title,slug,excerpt,body,image_url,category,tags,status,affiliate_url,target_url,price,featured,sort_order,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,item.type,item.title,item.slug,item.excerpt,item.body,item.image_url,item.category,item.tags,item.status,item.affiliate_url,item.target_url,item.price,item.featured,item.sort_order,item.published_at).run();
        await saveDigitalMeta(env,id,{source_mode:'own',repository_url:canonical,deployment_url:targetUrl,developer_name:generated.item.developer_name,permission_status:'owned',permission_url:'',commission_model:'none',display_mode:'external',cta_label:generated.item.cta_label});
        await saveSeo(env,id,seo);
        await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_digital_ai_analysis (content_id TEXT PRIMARY KEY, analysis_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
        await env.CMS_DB.prepare("INSERT INTO cms_digital_ai_analysis(content_id,analysis_json,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(content_id) DO UPDATE SET analysis_json=excluded.analysis_json,updated_at=CURRENT_TIMESTAMP").bind(id,JSON.stringify(generated.report)).run();
        await audit(env,admin,'digital.ai_repository_analyzed',type,id,{title:item.title,repository:canonical,provider:generated.report.provider,model:generated.report.model,seoScore:seo.seo_score,pagesConnected:!!targetUrl});
        return json({ok:true,id,title:item.title,slug:item.slug,seo_score:seo.seo_score,seo_title:seo.seo_title,seo_description:seo.seo_description,category:item.category,repository:research.info.full_name,project_name:deployment.project_name||'',deployment_url:targetUrl,cloudflare_warning:deployment.warning,report:generated.report,status:'draft'});
      }catch(error){return json({error:String(error.message||'Analisis repository gagal.').slice(0,500)},400);}
    }

    if(path==='digital-repo/verify'&&method==='POST'){
      const data=await body(request),repositoryUrl=String(data.github_repo_url||'').trim();
      const type=data.type==='game'?'game':data.type==='app'?'app':'';
      if(!type||!repositoryUrl)return json({error:'Jenis produk dan URL repository wajib diisi.'},400);
      try{
        const parsed=new URL(repositoryUrl),parts=parsed.pathname.split('/').filter(Boolean);
        if(parsed.protocol!=='https:'||parsed.hostname!=='github.com'||parts.length!==2)return json({error:'Masukkan URL repository GitHub dengan format https://github.com/owner/repository.'},400);
        const canonical='https://github.com/'+parts[0]+'/'+parts[1].replace(/\.git$/i,'');
        const duplicate=await env.CMS_DB.prepare("SELECT c.title FROM cms_digital_catalog_meta dm JOIN cms_content c ON c.id=dm.content_id WHERE dm.repository_url=? AND c.id<>? AND c.type IN ('game','app') LIMIT 1").bind(canonical,String(data.content_id||'')).first();
        if(duplicate)return json({error:'Repository sudah digunakan oleh produk "'+duplicate.title+'". Aturan VANNDIK: satu game/aplikasi untuk satu repository.'},409);
        const result=await verifyDigitalGitHubRepositoryCached(env,canonical,type);
        await audit(env,admin,'digital.repository_verified',type,canonical,{repository:result.repository,defaultBranch:result.default_branch,levels:result.levels});
        return json({ok:true,repository:result});
      }catch(error){return json({error:error.message||'Repository gagal diverifikasi.'},400);}
    }
    if(path==='digital-repo/connect-pages'&&method==='POST'){
      const data=await body(request),repositoryUrl=String(data.github_repo_url||'').trim(),type=data.type==='game'?'game':data.type==='app'?'app':'';
      if(!type||!repositoryUrl)return json({error:'Jenis produk dan repository GitHub wajib diisi.'},400);
      try{
        const result=await createCloudflarePagesProject(env,{repository:repositoryUrl,type,slug:data.slug,buildCommand:data.build_command,outputDirectory:data.output_directory});
        const contentId=String(data.content_id||'');
        if(contentId){
          const item=await env.CMS_DB.prepare("SELECT id,type FROM cms_content WHERE id=?").bind(contentId).first();
          if(item&&item.type===type){
            await env.CMS_DB.prepare("UPDATE cms_digital_catalog_meta SET deployment_url=?,updated_at=CURRENT_TIMESTAMP WHERE content_id=? AND repository_url=?").bind(result.deployment_url,contentId,result.repository_url).run();
            await env.CMS_DB.prepare("UPDATE cms_content SET target_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(result.deployment_url,contentId).run();
          }
        }
        await audit(env,admin,'digital.pages_project_connected',type,contentId||result.project_name,{repository:result.repository,project:result.project_name,deploymentUrl:result.deployment_url});
        return json({ok:true,...result});
      }catch(error){return json({error:error.message||'Cloudflare Pages gagal dihubungkan.'},409);}
    }
    if (path === 'stats' && method === 'GET') {
      const rows = await env.CMS_DB.prepare('SELECT type,status,COUNT(*) total FROM cms_content GROUP BY type,status').all();
      const activity = await env.CMS_DB.prepare('SELECT action,created_at FROM cms_audit_logs ORDER BY created_at DESC LIMIT 8').all();
      const stats = {article:0,news:0,product:0,game:0,app:0,published:0,draft:0};
      for (const row of rows.results||[]) { stats[row.type]+=Number(row.total); stats[row.status]=(stats[row.status]||0)+Number(row.total); }
      return json({stats,activity:activity.results||[]});
    }
function automatedPolicyScreen(item) {
  const plain = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[#*_>~]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = plain(item.body).split(/\s+/).filter(Boolean);
  const urls = [...new Set((String(item.body || '').match(/https?:\/\/[^\s"'<>\])}]+/gi) || []).map(url => url.replace(/[.,;!?]+$/, '')))];
  const sources = urls.filter(url => { try { return new URL(url).hostname !== 'vanndik.pages.dev'; } catch { return false; } });
  const image = String(item.image_url || '').trim(), credit = String(item.image_credit || '').trim(), license = String(item.image_license_url || '').trim();
  const host = (() => { try { return new URL(image).hostname.toLowerCase(); } catch { return ''; } })();
  const checks = {
    manuscript: {status: words.length >= (item.type === 'article' ? 300 : 240) && String(item.title||'').trim().length >= 12 && String(item.excerpt||'').trim().length >= 80 ? 'pass':'hold', detail: words.length+' kata terdeteksi; ini pemeriksaan kelengkapan, bukan kualitas.'},
    source_links: {status:sources.length?'evidence':'hold', detail:sources.length+' tautan eksternal ditemukan; kecocokan klaim dengan sumber belum diverifikasi.'},
    image_origin: {status:image?'evidence':'hold', detail:image?'URL gambar tersedia ('+(host||'path lokal')+'); visual dan asal-usul file belum diperiksa.':'Gambar utama tidak tersedia.'},
    image_license: {status:credit&&license?'evidence':'hold', detail:credit&&license?'Kredit dan URL lisensi tercatat; batas penggunaan, atribusi, dan hak komersial belum dipastikan.':'Kredit atau URL bukti lisensi belum lengkap.'},
    ai_provenance: {status:/chatgpt|openai|ai-generated|dall.?e|prompt/i.test(credit)&&license?'evidence':'hold', detail:'Prompt asli dan unsur pihak ketiga tidak dapat dibuktikan dari metadata yang tersedia.'},
    editorial_policy: {status:/(?:SEO VANNDIK Media|BUATKAN BERITA VERSI VANNDIK MEDIA|Berikut versi final|Saran redaksi|Keyword pendukung|Target pembaca\s*:)/i.test(String(item.body||''))?'hold':'screened', detail:'Pola instruksi internal dipindai; akurasi, orisinalitas substantif, dan kebijakan tetap perlu bukti.'}
  };
  const issues=Object.entries(checks).filter(([,v])=>v.status==='hold').map(([k])=>k);
  return {status:issues.length?'needs_evidence':'screened_not_verified',checks,issues,word_count:words.length,source_urls:sources};
}

    if(path==='policy-review'&&method==='GET'){
      await ensureEditorialReviewTable(env);
      const rows=await env.CMS_DB.prepare("SELECT c.id,c.type,c.title,c.slug,c.excerpt,c.body,c.category,c.status,c.image_url,c.image_rights_confirmed,c.policy_review_confirmed,c.image_credit,c.image_license_url,c.published_at,c.updated_at,LENGTH(COALESCE(c.body,'')) AS body_chars,COALESCE(s.seo_score,0) AS seo_score,COALESCE(s.seo_title,'') AS seo_title,COALESCE(s.seo_description,'') AS seo_description,COALESCE(s.seo_checks,'{}') AS seo_checks,COALESCE(er.checks_json,'{}') AS editorial_checks_json,COALESCE(er.review_note,'') AS editorial_review_note,er.reviewed_at AS editorial_reviewed_at FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id LEFT JOIN cms_editorial_reviews er ON er.content_id=c.id WHERE c.type IN ('article','news') AND c.status IN ('published','draft','scheduled') ORDER BY CASE WHEN c.status='published' THEN 0 ELSE 1 END,c.updated_at DESC LIMIT 500").all();
      const items=(rows.results||[]).map(item=>({...item,auto_review:automatedPolicyScreen(item)}));
      const published=items.filter(item=>item.status==='published');
      const unverified=published.filter(item=>Number(item.image_rights_confirmed)!==1||Number(item.policy_review_confirmed)!==1||!String(item.image_credit||'').trim());
      const autoScreened=items.filter(item=>item.auto_review.status==='screened_not_verified').length;
      return json({items,total:items.length,published:published.length,verified:published.length-unverified.length,remaining:unverified.length,auto_screened:autoScreened,automation:'screening_only_no_attestation'});
    }
    if(path==='policy-review'&&method==='POST'){
      return json({error:'Pencatatan checklist manual dinonaktifkan. Gunakan hasil penyaringan otomatis; status verifikasi tidak dapat dinaikkan tanpa bukti yang dapat diverifikasi.'},405);
    }
    if (path === 'content' && method === 'GET') {
      await ensureDigitalCatalogTable(env);
      const type=url.searchParams.get('type')||'', q='%'+(url.searchParams.get('q')||'')+'%';
      const rows=await env.CMS_DB.prepare("SELECT c.*,s.seo_title,s.seo_description,s.seo_keywords,s.canonical_url,s.og_image,s.seo_score,s.seo_checks,ai.status AS ai_status,ai.result_json AS ai_result_json,dm.source_mode,dm.repository_url AS github_repo_url,dm.deployment_url,dm.developer_name,dm.permission_status,dm.permission_url,dm.commission_model,dm.display_mode,dm.cta_label,da.analysis_json AS ai_analysis_json FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id LEFT JOIN cms_product_ai_work ai ON ai.product_id=c.id LEFT JOIN cms_digital_catalog_meta dm ON dm.content_id=c.id LEFT JOIN cms_digital_ai_analysis da ON da.content_id=c.id WHERE (?='' OR c.type=?) AND (c.title LIKE ? OR c.category LIKE ?) ORDER BY c.featured DESC,c.sort_order ASC,c.updated_at DESC LIMIT 300").bind(type,type,q,q).all();
      return json({items:rows.results||[]});
    }
    if (path === 'content' && method === 'POST') {
      const raw=await body(request), item=clean(raw);
      if(['news','article'].includes(item.type)) item.tags=JSON.stringify(editorialDiscovery({...item,...raw}).tags);
      item.status='draft'; item.published_at=null; // New submissions always enter review; publication requires the explicit approval endpoint.
      if(!types.includes(item.type)||!item.title||!item.slug) return json({error:'Jenis dan judul wajib diisi.'},400);
      if(!safeUrl(item.image_url)||!safeUrl(item.affiliate_url)||!safeUrl(item.target_url)) return json({error:'URL harus menggunakan http atau https.'},400);
      if(item.type==='product'&&item.status==='published'&&!verifiedAffiliateProduct(item))return json({error:'Produk affiliate belum terverifikasi lengkap. Lengkapi sumber, deskripsi, dan foto sebelum publikasi.'},409);
      let digitalMeta=null;
      try{if(['game','app'].includes(item.type)){digitalMeta=cleanDigitalMeta(raw,item);await assertDigitalRepositoryAvailable(env,'__new__',digitalMeta);}}
      catch(error){return json({error:error.message||'Metadata katalog digital tidak valid.'},409);}
      const id=uid(), seo=makeSeo({...item,...raw});
      if(['news','article'].includes(item.type)&&item.image_rights_confirmed&&!item.image_credit)return json({error:"Cantumkan nama pemilik/kreator gambar atau tulis 'Karya sendiri — VANNDIK' agar sumber aset dapat ditelusuri."},409);
      if(item.image_license_url&&!/^https:\/\//i.test(item.image_license_url))return json({error:'URL lisensi/kredit gambar harus menggunakan HTTPS.'},400);
      try { await env.CMS_DB.prepare('INSERT INTO cms_content(id,type,title,slug,excerpt,body,image_url,category,tags,status,affiliate_url,target_url,price,featured,sort_order,published_at,image_rights_confirmed,policy_review_confirmed,image_credit,image_license_url) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,item.type,item.title,item.slug,item.excerpt,item.body,item.image_url,item.category,item.tags,item.status,item.affiliate_url,item.target_url,item.price,item.featured,item.sort_order,item.published_at,item.image_rights_confirmed,item.policy_review_confirmed,item.image_credit,item.image_license_url).run(); }
      catch { return json({error:'Slug sudah digunakan atau data tidak valid.'},409); }
      if(digitalMeta)await saveDigitalMeta(env,id,digitalMeta);
      await saveSeo(env,id,seo);
      await audit(env,admin,'content.created',item.type,id,{title:item.title,status:item.status,seoScore:seo.seo_score}); return json({ok:true,id,seo},201);
    }
    if (path.startsWith('content/') && path.endsWith('/enhance') && method === 'POST') {
      const id=path.split('/')[1];
      const item=await env.CMS_DB.prepare('SELECT c.*,s.seo_title,s.seo_description,s.seo_keywords FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.id=?').bind(id).first();
      if(!item)return json({error:'Konten tidak ditemukan.'},404);
      if(item.status!=='draft')return json({error:'AI hanya dapat menyempurnakan draft. Konten tayang harus melalui alur revisi terpisah.'},409);
      if(!['news','article'].includes(item.type))return json({error:'Enhancement editorial saat ini hanya tersedia untuk Berita dan Artikel. Produk menggunakan AI katalog.'},409);
      const submitted=await body(request);
      const sourceItem={...item};
      for(const field of ['title','excerpt','body','category']){
        if(typeof submitted[field]==='string')sourceItem[field]=submitted[field].trim();
      }
      if(typeof submitted.tags==='string'){
        sourceItem.tags=JSON.stringify(submitted.tags.split(',').map(tag=>tag.trim()).filter(Boolean).slice(0,20));
      }else if(Array.isArray(submitted.tags)){
        sourceItem.tags=JSON.stringify(submitted.tags.slice(0,20).map(tag=>String(tag).trim()).filter(Boolean));
      }
      if(String(sourceItem.body||'').trim().length<100)return json({error:'Lengkapi naskah minimal 100 karakter sebelum meminta AI menyempurnakan.'},400);
      const enhanced=await callPublishingEnhancer(env,sourceItem);
      const seo=makeSeo({...sourceItem,...enhanced,canonical_url:'https://vanndik.pages.dev/konten/?slug='+encodeURIComponent(enhanced.slug),og_image:item.image_url});
      const tags=JSON.stringify(editorialDiscovery({...sourceItem,...enhanced}).tags);
      const update=await env.CMS_DB.prepare("UPDATE cms_content SET title=?,slug=?,excerpt=?,body=?,category=?,tags=?,status='draft',published_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='draft'").bind(enhanced.title,enhanced.slug,enhanced.excerpt,enhanced.body,enhanced.category,tags,id).run();
      if(!Number(update.meta?.changes||0))return json({error:'Draft berubah selama proses AI. Muat ulang sebelum mencoba lagi.'},409);
      await saveSeo(env,id,seo);
      const verified=await env.CMS_DB.prepare('SELECT c.*,s.seo_title,s.seo_description,s.seo_keywords,s.seo_score FROM cms_content c LEFT JOIN cms_content_seo s ON s.content_id=c.id WHERE c.id=?').bind(id).first();
      await audit(env,admin,'content.ai_enhanced',item.type,id,{title:verified.title,provider:enhanced.provider,model:enhanced.model,status:'draft'});
      return json({ok:true,item:verified,provider:enhanced.provider,model:enhanced.model,attempts:enhanced.attempts});
    }
    if(path.startsWith('content/')&&path.endsWith('/unpublish')&&method==='POST'){
      const id=path.split('/')[1];
      const item=await env.CMS_DB.prepare("SELECT id,type,title,status FROM cms_content WHERE id=?").bind(id).first();
      if(!item)return json({error:'Konten tidak ditemukan.'},404);
      if(!['game','app'].includes(item.type))return json({error:'Aksi ini hanya untuk Game dan Aplikasi.'},409);
      if(item.status!=='published')return json({error:'Produk ini tidak sedang tayang.'},409);
      const result=await env.CMS_DB.prepare("UPDATE cms_content SET status='draft',published_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='published'").bind(id).run();
      if(!Number(result.meta?.changes||0))return json({error:'Status produk berubah. Muat ulang daftar.'},409);
      await audit(env,admin,'digital.unpublished',item.type,id,{title:item.title});
      return json({ok:true,status:'draft'});
    }
    if (path.startsWith('content/') && path.endsWith('/approve') && method === 'POST') {
      const id=path.split('/')[1];
      if(!id||id==='approve')return json({error:'ID konten tidak valid.'},400);
      const item=await env.CMS_DB.prepare('SELECT * FROM cms_content WHERE id=?').bind(id).first();
      if(!item)return json({error:'Konten tidak ditemukan.'},404);
      if(['game','app'].includes(item.type)){
        const digitalMeta=await env.CMS_DB.prepare('SELECT source_mode,repository_url,deployment_url,permission_status FROM cms_digital_catalog_meta WHERE content_id=?').bind(id).first();
        if(!digitalMeta)return json({error:'Lengkapi sumber produk dan tautannya sebelum publikasi.'},409);
        if(digitalMeta.permission_status==='pending')return json({error:'Produk belum dapat dipublikasikan karena izin atau persetujuan program masih menunggu.'},409);
        if(digitalMeta.source_mode==='own'){
          if(!digitalMeta.repository_url||!digitalMeta.deployment_url)return json({error:'Repository GitHub dan Live Deployment / Releases URL wajib tersedia.'},409);
          try{await verifyDigitalGitHubRepository(digitalMeta.repository_url,item.type);}catch(error){return json({error:'Verifikasi GitHub gagal: '+error.message},409);}
        }
        if(digitalMeta.source_mode==='affiliate'&&(!item.affiliate_url||!item.target_url))return json({error:'Affiliate Tracking URL dan link tujuan asli wajib tersedia.'},409);
        if(digitalMeta.source_mode==='external'&&!item.target_url)return json({error:'URL game/aplikasi eksternal wajib tersedia.'},409);
      }
      if(item.status!=='draft')return json({error:'Hanya draft yang dapat disetujui. Status saat ini: '+item.status+'.'},409);
      if(!types.includes(item.type))return json({error:'Jenis konten tidak didukung untuk publikasi.'},409);
      const plainBody=seoClean(item.body);
      const minimumBodyLength=['news','article'].includes(item.type)?800:['app','game'].includes(item.type)?300:item.type==='product'?250:30;
      if(!item.title||plainBody.length<minimumBodyLength)return json({error:'Konten belum memenuhi pemeriksaan minimum: judul wajib dan isi minimal '+minimumBodyLength+' karakter.'},409);
      if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(item.slug||''))||String(item.slug||'').length>120)return json({error:'Slug URL harus menggunakan huruf kecil, angka, dan tanda hubung tanpa spasi atau simbol lain.'},409);
      const duplicateTitle=await env.CMS_DB.prepare("SELECT id FROM cms_content WHERE lower(title)=lower(?) AND id<>? AND status='published' LIMIT 1").bind(item.title,id).first();
      if(duplicateTitle)return json({error:'Judul ini sudah digunakan oleh konten terbit. Buat sudut pandang dan judul yang benar-benar berbeda.'},409);
      const duplicateBody=await env.CMS_DB.prepare("SELECT id FROM cms_content WHERE lower(trim(body))=lower(trim(?)) AND id<>? AND status='published' LIMIT 1").bind(item.body,id).first();
      if(duplicateBody)return json({error:'Isi naskah identik dengan konten yang sudah terbit. Tambahkan pelaporan, penjelasan, data, atau sudut pandang editorial yang benar-benar baru.'},409);
      const editorialError=editorialPublishError(item,plainBody);
      if(editorialError)return json({error:editorialError},409);
      if(['news','article'].includes(item.type)){
        if(Number(item.image_rights_confirmed)!==1)return json({error:'Verifikasi hak penggunaan gambar belum dicentang. Pastikan gambar merupakan karya sendiri, berlisensi, atau telah mendapat izin sebelum publikasi.'},409);
        if(!String(item.image_credit||'').trim())return json({error:"Isi kredit gambar: nama kreator/pemilik, atau 'Karya sendiri — VANNDIK' bila dibuat sendiri."},409);
        if(Number(item.policy_review_confirmed)!==1)return json({error:'Tandai bahwa redaksi sudah meninjau kebijakan konten, akurasi, orisinalitas, hak cipta, dan sumber sebelum publikasi.'},409);
        if(item.image_license_url&&!/^https:\/\//i.test(String(item.image_license_url)))return json({error:'URL lisensi gambar harus menggunakan HTTPS.'},409);
        const seoError=await publicationSeoError(env,item);
        if(seoError)return json({error:seoError},409);
      }
      if(item.type==='product'&&!verifiedAffiliateProduct(item))return json({error:'Produk affiliate belum terverifikasi lengkap. Lengkapi sumber, deskripsi, dan foto sebelum persetujuan.'},409);
      const publishedAt=new Date().toISOString();
      const result=await env.CMS_DB.prepare("UPDATE cms_content SET status='published',published_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='draft'").bind(publishedAt,id).run();
      if(!Number(result.meta?.changes||0))return json({error:'Draft berubah sebelum persetujuan. Muat ulang daftar konten.'},409);
      const verified=await env.CMS_DB.prepare('SELECT id,type,title,slug,status,published_at FROM cms_content WHERE id=?').bind(id).first();
      if(!verified||verified.status!=='published')throw new Error('Status publikasi belum dapat diverifikasi.');
      await audit(env,admin,'content.approved_and_published',item.type,id,{title:item.title,slug:item.slug,approval:'explicit_admin_action'});
      let distribution=null;
      let indexNow={submitted:false,reason:'NOT_APPLICABLE'};
      const canonicalUrl='https://vanndik.pages.dev/konten/'+encodeURIComponent(item.slug)+'/';
      if(['news','article'].includes(item.type)){
        try{distribution=await dispatchContentPush(env,{...verified,excerpt:item.excerpt||''});}
        catch(error){console.error('VANNDIK post-publish push dispatch failed',String(error?.message||error).slice(0,180));distribution={sent:0,failed:0,skipped:true,reason:'DISPATCH_ERROR'};}
        try{indexNow=await submitEditorialIndexNow(item.slug);}
        catch(error){console.error('VANNDIK post-publish IndexNow submission failed',String(error?.message||error).slice(0,180));indexNow={submitted:false,reason:'INDEXNOW_ERROR'};}
      }
      return json({
        ok:true,item:verified,url:canonicalUrl,distribution,
        discoverability:{
          canonical:canonicalUrl,
          sitemap:'included_automatically',
          newsSitemap:item.type==='news'?'included_automatically':'not_applicable',
          indexNow
        }
      });
    }
    if (path.startsWith('content/') && method === 'PUT') {
      const id=path.split('/')[1], raw=await body(request), item=clean(raw);
      if(['news','article'].includes(item.type)) item.tags=JSON.stringify(editorialDiscovery({...item,...raw}).tags);
      const seo=makeSeo({...item,...raw});
      const existingContent=await env.CMS_DB.prepare('SELECT status,type,affiliate_url,target_url FROM cms_content WHERE id=?').bind(id).first();
      if(!existingContent)return json({error:'Konten tidak ditemukan.'},404);
      if(existingContent.status!==item.status&&['published','scheduled'].includes(item.status))return json({error:'Perubahan status menjadi Published atau Scheduled wajib melalui alur persetujuan eksplisit di workspace CMS.'},409);
      if(!types.includes(item.type)||!item.title||!item.slug) return json({error:'Jenis dan judul wajib diisi.'},400);
      if(!safeUrl(item.image_url)||!safeUrl(item.affiliate_url)||!safeUrl(item.target_url)) return json({error:'URL harus menggunakan http atau https.'},400);
      if(item.type==='product'&&item.status==='published'&&!verifiedAffiliateProduct(item))return json({error:'Produk affiliate belum terverifikasi lengkap. Produk tidak dapat dipublikasikan.'},409);
      let digitalMeta=null;
      try{if(['game','app'].includes(item.type)){digitalMeta=cleanDigitalMeta(raw,item);await assertDigitalRepositoryAvailable(env,id,digitalMeta);}}
      catch(error){return json({error:error.message||'Metadata katalog digital tidak valid.'},409);}
      if(existingContent.status==='published'&&['game','app'].includes(item.type)){
        const currentMeta=await env.CMS_DB.prepare('SELECT source_mode,repository_url,deployment_url,permission_status FROM cms_digital_catalog_meta WHERE content_id=?').bind(id).first();
        const sourceChanged=!currentMeta||currentMeta.source_mode!==digitalMeta.source_mode||currentMeta.repository_url!==digitalMeta.repository_url||currentMeta.deployment_url!==digitalMeta.deployment_url||currentMeta.permission_status!==digitalMeta.permission_status||existingContent.affiliate_url!==item.affiliate_url||existingContent.target_url!==item.target_url;
        if(sourceChanged)return json({error:'Tautan atau sumber produk yang sudah tayang tidak dapat diganti langsung. Jadikan Draft terlebih dahulu, lalu ubah tautan dan publikasikan ulang.'},409);
      }
      if(['news','article'].includes(item.type)&&item.image_rights_confirmed&&!item.image_credit)return json({error:"Cantumkan nama pemilik/kreator gambar atau tulis 'Karya sendiri — VANNDIK' agar sumber aset dapat ditelusuri."},409);
      if(item.image_license_url&&!/^https:\/\//i.test(item.image_license_url))return json({error:'URL lisensi/kredit gambar harus menggunakan HTTPS.'},400);
      try { const result=await env.CMS_DB.prepare('UPDATE cms_content SET type=?,title=?,slug=?,excerpt=?,body=?,image_url=?,category=?,tags=?,status=?,affiliate_url=?,target_url=?,price=?,featured=?,sort_order=?,published_at=?,image_rights_confirmed=?,policy_review_confirmed=?,image_credit=?,image_license_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(item.type,item.title,item.slug,item.excerpt,item.body,item.image_url,item.category,item.tags,item.status,item.affiliate_url,item.target_url,item.price,item.featured,item.sort_order,item.published_at,item.image_rights_confirmed,item.policy_review_confirmed,item.image_credit,item.image_license_url,id).run(); if(!result.meta.changes)return json({error:'Konten tidak ditemukan.'},404); }
      catch { return json({error:'Slug sudah digunakan atau data tidak valid.'},409); }
      if(digitalMeta)await saveDigitalMeta(env,id,digitalMeta);
      await saveSeo(env,id,seo);
      await audit(env,admin,'content.updated',item.type,id,{title:item.title,status:item.status,seoScore:seo.seo_score}); return json({ok:true,seo});
    }
    if (path.startsWith('content/') && method === 'DELETE') {
      const id=path.split('/')[1]; await env.CMS_DB.batch([env.CMS_DB.prepare('DELETE FROM cms_content WHERE id=?').bind(id),env.CMS_DB.prepare('DELETE FROM cms_content_seo WHERE content_id=?').bind(id),env.CMS_DB.prepare('DELETE FROM cms_digital_catalog_meta WHERE content_id=?').bind(id)]); await audit(env,admin,'content.deleted','content',id); return json({ok:true});
    }
    if (path === 'settings' && method === 'GET') {
      const rows=await env.CMS_DB.prepare('SELECT key,value FROM cms_site_settings ORDER BY key').all();
      return json({settings:Object.fromEntries((rows.results||[]).map(x=>[x.key,x.value]))});
    }
    if (path === 'settings' && method === 'PUT') {
      const data=await body(request);
      for(const [key,value] of Object.entries(data.settings||{}).slice(0,100)){
        if(!/^(theme\.|site\.)[a-z0-9._-]{1,80}$/i.test(key))continue;
        const val=typeof value==='string'?value:JSON.stringify(value);
        await env.CMS_DB.prepare('INSERT INTO cms_site_settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP').bind(key,String(val).slice(0,20000)).run();
      }
      await audit(env,admin,'settings.updated','settings','',{keys:Object.keys(data.settings||{})}); return json({ok:true});
    }
    if (path === 'security/password' && method === 'POST') {
      const data = await body(request);
      const currentPassword = String(data.currentPassword || '');
      const newPassword = String(data.newPassword || '');
      const confirmPassword = String(data.confirmPassword || '');
      if (currentPassword.length < 1 || currentPassword.length > 128) return json({error:'Password saat ini tidak valid.'},400);
      if (newPassword.length < 14 || newPassword.length > 128) return json({error:'Password baru harus terdiri dari 14–128 karakter.'},400);
      if (newPassword !== confirmPassword) return json({error:'Konfirmasi password baru tidak cocok.'},400);
      if (newPassword === currentPassword) return json({error:'Gunakan password baru yang berbeda.'},400);
      const row = await env.CMS_DB.prepare('SELECT password_hash,password_salt FROM cms_admins WHERE id=? AND active=1').bind(admin.id).first();
      if (!row || !equal(await pbkdf(currentPassword,row.password_salt),row.password_hash)) return json({error:'Password saat ini tidak cocok.'},401);
      const salt = to64(crypto.getRandomValues(new Uint8Array(16)));
      const passwordHash = await pbkdf(newPassword,salt);
      await env.CMS_DB.prepare('UPDATE cms_admins SET password_hash=?,password_salt=? WHERE id=? AND active=1').bind(passwordHash,salt,admin.id).run();
      const rawToken = cookie(request);
      let sessionToken; try { sessionToken = decodeURIComponent(rawToken); } catch { return json({error:'Sesi admin tidak valid. Login kembali.'},401); }
      const tokenHash = await sha(sessionToken);
      const revoked = await env.CMS_DB.prepare('DELETE FROM cms_sessions WHERE admin_id=? AND token_hash<>?').bind(admin.id,tokenHash).run();
      await audit(env,admin,'auth.password_changed','admin',admin.id,{other_sessions_revoked:Number(revoked.meta?.changes||0)});
      return json({ok:true,otherSessionsRevoked:Number(revoked.meta?.changes||0)});
    }
    if (path === 'security/sessions/revoke' && method === 'POST') {
      const data = await body(request);
      const currentPassword = String(data.currentPassword || '');
      if (!currentPassword || currentPassword.length > 128) return json({error:'Password saat ini wajib diisi.'},400);
      const row = await env.CMS_DB.prepare('SELECT password_hash,password_salt FROM cms_admins WHERE id=? AND active=1').bind(admin.id).first();
      if (!row || !equal(await pbkdf(currentPassword,row.password_salt),row.password_hash)) return json({error:'Password saat ini tidak cocok.'},401);
      const rawToken = cookie(request);
      let sessionToken; try { sessionToken = decodeURIComponent(rawToken); } catch { return json({error:'Sesi admin tidak valid. Login kembali.'},401); }
      const tokenHash = await sha(sessionToken);
      const revoked = await env.CMS_DB.prepare('DELETE FROM cms_sessions WHERE admin_id=? AND token_hash<>?').bind(admin.id,tokenHash).run();
      await audit(env,admin,'auth.other_sessions_revoked','admin',admin.id,{other_sessions_revoked:Number(revoked.meta?.changes||0)});
      return json({ok:true,otherSessionsRevoked:Number(revoked.meta?.changes||0)});
    }
    if (path === 'passkey/register/options' && method === 'POST') {
      const data = await body(request), currentPassword = String(data.currentPassword || '');
      if (!currentPassword || currentPassword.length > 128) return json({error:'Password admin saat ini wajib diisi.'},400);
      const passwordRow = await env.CMS_DB.prepare('SELECT password_hash,password_salt FROM cms_admins WHERE id=? AND active=1').bind(admin.id).first();
      if (!passwordRow || !equal(await pbkdf(currentPassword,passwordRow.password_salt),passwordRow.password_hash)) return json({error:'Password admin tidak cocok.'},401);
      const rows=await env.CMS_DB.prepare('SELECT credential_id,transports FROM cms_passkeys WHERE admin_id=?').bind(admin.id).all();
      const options=await generateRegistrationOptions({rpName:'VANNDIK CMS',rpID:url.hostname,userID:new TextEncoder().encode(admin.id),userName:admin.email,userDisplayName:admin.display_name,attestationType:'none',excludeCredentials:(rows.results||[]).map(x=>({id:x.credential_id,transports:JSON.parse(x.transports||'[]')})),authenticatorSelection:{residentKey:'required',userVerification:'required',authenticatorAttachment:'platform'},supportedAlgorithmIDs:[-7,-257]});
      await saveChallenge(env,options.challenge,admin.email,'passkey-register'); return json(options);
    }
    if (path === 'passkey/register/verify' && method === 'POST') {
      const data=await body(request), challenge=await getChallenge(env,admin.email,'passkey-register');
      if(!challenge)return json({error:'Sesi pendaftaran kedaluwarsa.'},400);
      const result=await verifyRegistrationResponse({response:data.response,expectedChallenge:challenge.challenge,expectedOrigin:url.origin,expectedRPID:url.hostname});
      await env.CMS_DB.prepare('DELETE FROM cms_challenges WHERE id=?').bind(challenge.id).run();
      if(!result.verified||!result.registrationInfo)return json({error:'Pendaftaran passkey gagal.'},400);
      const credential=result.registrationInfo.credential;
      await env.CMS_DB.prepare('INSERT INTO cms_passkeys(id,admin_id,credential_id,public_key,counter,transports,device_name) VALUES(?,?,?,?,?,?,?)').bind(uid(),admin.id,credential.id,to64(credential.publicKey),credential.counter,JSON.stringify(credential.transports||[]),String(data.deviceName||'Perangkat saya').slice(0,80)).run();
      await audit(env,admin,'passkey.registered'); return json({ok:true});
    }
    if (path === 'passkeys' && method === 'GET') {
      const rows=await env.CMS_DB.prepare('SELECT id,device_name,created_at,last_used_at FROM cms_passkeys WHERE admin_id=? ORDER BY created_at DESC').bind(admin.id).all(); return json({items:rows.results||[]});
    }
    if (path.startsWith('passkeys/') && method === 'DELETE') {
      const data = await body(request), currentPassword = String(data.currentPassword || '');
      if (!currentPassword || currentPassword.length > 128) return json({error:'Password admin saat ini wajib diisi.'},400);
      const passwordRow = await env.CMS_DB.prepare('SELECT password_hash,password_salt FROM cms_admins WHERE id=? AND active=1').bind(admin.id).first();
      if (!passwordRow || !equal(await pbkdf(currentPassword,passwordRow.password_salt),passwordRow.password_hash)) return json({error:'Password admin tidak cocok.'},401);
      const id=path.split('/')[1], count=await env.CMS_DB.prepare('SELECT COUNT(*) total FROM cms_passkeys WHERE admin_id=?').bind(admin.id).first();
      if(Number(count.total)<=1)return json({error:'Simpan minimal satu passkey agar tidak terkunci.'},400);
      await env.CMS_DB.prepare('DELETE FROM cms_passkeys WHERE id=? AND admin_id=?').bind(id,admin.id).run(); await audit(env,admin,'passkey.deleted','passkey',id); return json({ok:true});
    }
    return json({error:'Endpoint tidak ditemukan.'},404);
  } catch (error) {
    console.error('VANNDIK CMS API',error);
    try {
      const activeRun=await env.CMS_DB.prepare("SELECT id FROM cms_ai_scheduler_runs WHERE endpoint='jobs/process' AND status IN ('started','schema_ready','before_reconcile','after_reconcile','due_loaded') ORDER BY created_at DESC LIMIT 1").first();
      if(activeRun)await env.CMS_DB.prepare("UPDATE cms_ai_scheduler_runs SET status='failed',detail=? WHERE id=?").bind(String(error?.stack||error?.message||'Unknown scheduler error').slice(0,10000),activeRun.id).run();
    } catch {}
    return json({error:error?.message||'Terjadi kesalahan server.'},500);
  }
}
