import {response,getAdmin,ensureTables,youtubeConfig,redirectUri,encryptSecret,uidValue} from '../../../_lib/youtube.js';
export async function onRequest({request,env}){
 const url=new URL(request.url);if(request.method!=='GET')return response({error:'Method tidak diizinkan.'},405);
 if(!env.CMS_DB)return response({error:'Database CMS belum tersedia.'},503);
 const state=url.searchParams.get('state')||'',code=url.searchParams.get('code')||'',cookie=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('vanndik_youtube_state='))?.slice('vanndik_youtube_state='.length)||'';
 const clear='vanndik_youtube_state=; HttpOnly; Secure; SameSite=Lax; Path=/api/cms/youtube/callback; Max-Age=0';
 const fail=message=>new Response(null,{status:302,headers:{location:new URL('/admin/music-studio/?youtube_error='+encodeURIComponent(message),url.origin).href,'set-cookie':clear,'cache-control':'no-store'}});
 if(url.searchParams.has('error'))return fail('consent_denied');
 let cookieState='';try{cookieState=decodeURIComponent(cookie)}catch{return fail('state_invalid')}
 if(!state||state!==cookieState||!code)return fail('state_invalid');
 await ensureTables(env);
 const saved=await env.CMS_DB.prepare('SELECT admin_id FROM cms_youtube_oauth_states WHERE state=? AND expires_at>?').bind(state,new Date().toISOString()).first();
 await env.CMS_DB.prepare('DELETE FROM cms_youtube_oauth_states WHERE state=?').bind(state).run();
 if(!saved)return fail('state_expired');
 const sessionAdmin=await getAdmin(request,env);
 if(!sessionAdmin||sessionAdmin.id!==saved.admin_id)return fail('admin_session_expired');
 if(!youtubeConfig(env))return fail('oauth_not_configured');
 const form=new URLSearchParams({code,client_id:env.YOUTUBE_CLIENT_ID,client_secret:env.YOUTUBE_CLIENT_SECRET,redirect_uri:redirectUri(request,env),grant_type:'authorization_code'});
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:form});
 const data=await r.json();if(!r.ok||!data.access_token)return fail('token_exchange_failed');
 const old=await env.CMS_DB.prepare('SELECT token_cipher FROM cms_youtube_tokens WHERE admin_id=?').bind(saved.admin_id).first();
 let previous={};if(old){try{const {decryptSecret}=await import('../../../_lib/youtube.js');previous=JSON.parse(await decryptSecret(env,old.token_cipher))}catch{}}
 const tokens={...previous,...data,refresh_token:data.refresh_token||previous.refresh_token||'',expires_at:Date.now()+Number(data.expires_in||3600)*1000};
 if(!tokens.refresh_token)return fail('refresh_token_missing');
 const encrypted=await encryptSecret(env,JSON.stringify(tokens));
 await env.CMS_DB.prepare('INSERT INTO cms_youtube_tokens(admin_id,token_cipher,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(admin_id) DO UPDATE SET token_cipher=excluded.token_cipher,updated_at=CURRENT_TIMESTAMP').bind(saved.admin_id,encrypted).run();
 return new Response(null,{status:302,headers:{location:new URL('/admin/music-studio/?youtube=connected',url.origin).href,'set-cookie':clear,'cache-control':'no-store'}});
}