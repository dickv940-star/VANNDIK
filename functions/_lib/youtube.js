const COOKIE='vanndik_cms_session';
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const un64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const sha=async value=>b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
const uid=()=>crypto.randomUUID();
export const response=json;
export async function getAdmin(request,env){
 const raw=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||'';
 if(!raw)return null;let token;try{token=decodeURIComponent(raw)}catch{return null}
 return await env.CMS_DB.prepare('SELECT a.id,a.email,a.display_name,a.role FROM cms_sessions s JOIN cms_admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.active=1').bind(await sha(token),new Date().toISOString()).first();
}
export async function ensureTables(env){
 await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_youtube_tokens (admin_id TEXT PRIMARY KEY, token_cipher TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
 await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_youtube_oauth_states (state TEXT PRIMARY KEY, admin_id TEXT NOT NULL, expires_at TEXT NOT NULL)").run();
 await env.CMS_DB.prepare("CREATE TABLE IF NOT EXISTS cms_youtube_uploads (id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, upload_url_cipher TEXT NOT NULL, file_size INTEGER NOT NULL, uploaded_bytes INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL)").run();
}
const keyFor=async env=>{
 const secret=String(env.YOUTUBE_TOKEN_ENCRYPTION_KEY||env.GOOGLE_DRIVE_TOKEN_KEY||'');
 if(secret.length<32)throw new Error('YOUTUBE_TOKEN_ENCRYPTION_KEY atau GOOGLE_DRIVE_TOKEN_KEY belum tersedia (minimal 32 karakter).');
 const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('VANNDIK:YOUTUBE:TOKEN-ENCRYPTION:v1:'+secret));
 return crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);
};
export async function encryptSecret(env,value){
 const iv=crypto.getRandomValues(new Uint8Array(12)),key=await keyFor(env);
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(value));
 return b64(iv)+'.'+b64(cipher);
}
export async function decryptSecret(env,value){
 const [iv,cipher]=String(value||'').split('.');if(!iv||!cipher)throw new Error('Token terenkripsi tidak valid.');
 const key=await keyFor(env),plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(iv)},key,un64(cipher));
 return new TextDecoder().decode(plain);
}
export const youtubeClientId=env=>env.YOUTUBE_CLIENT_ID||env.GOOGLE_DRIVE_CLIENT_ID;
export const youtubeClientSecret=env=>env.YOUTUBE_CLIENT_SECRET||env.GOOGLE_DRIVE_CLIENT_SECRET;
export function youtubeConfig(env){return !!(youtubeClientId(env)&&youtubeClientSecret(env)&&(env.YOUTUBE_TOKEN_ENCRYPTION_KEY||env.GOOGLE_DRIVE_TOKEN_KEY)&&String(env.YOUTUBE_TOKEN_ENCRYPTION_KEY||env.GOOGLE_DRIVE_TOKEN_KEY).length>=32)}
export function redirectUri(request,env){return String(env.YOUTUBE_REDIRECT_URI||new URL('/api/cms/youtube/callback',request.url).href)}
export async function getAccessToken(env,adminId){
 const row=await env.CMS_DB.prepare('SELECT token_cipher FROM cms_youtube_tokens WHERE admin_id=?').bind(adminId).first();
 if(!row)throw new Error('Akun YouTube belum terhubung.');
 const tokens=JSON.parse(await decryptSecret(env,row.token_cipher));
 if(tokens.access_token&&Number(tokens.expires_at)>Date.now()+60000)return tokens.access_token;
 if(!tokens.refresh_token)throw new Error('Refresh token YouTube tidak tersedia. Hubungkan ulang akun YouTube.');
 const form=new URLSearchParams({client_id:youtubeClientId(env),client_secret:youtubeClientSecret(env),refresh_token:tokens.refresh_token,grant_type:'refresh_token'});
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:form});
 const data=await r.json();if(!r.ok||!data.access_token)throw new Error('Refresh token Google gagal: '+(data.error_description||data.error||r.status));
 const next={...tokens,...data,refresh_token:tokens.refresh_token,expires_at:Date.now()+Number(data.expires_in||3600)*1000};
 await env.CMS_DB.prepare('UPDATE cms_youtube_tokens SET token_cipher=?,updated_at=CURRENT_TIMESTAMP WHERE admin_id=?').bind(await encryptSecret(env,JSON.stringify(next)),adminId).run();
 return next.access_token;
}
export const originAllowed=request=>request.headers.get('origin')===new URL(request.url).origin;
export const uidValue=uid;
