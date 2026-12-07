import {response,getAdmin,ensureTables,youtubeConfig,redirectUri,uidValue,youtubeClientId,youtubeClientSecret} from '../../../_lib/youtube.js';
export async function onRequest({request,env}){
 if(request.method!=='GET')return response({error:'Method tidak diizinkan.'},405);
 if(!env.CMS_DB)return response({error:'Database CMS belum tersedia.'},503);
 const admin=await getAdmin(request,env);if(!admin)return response({error:'Login admin diperlukan.'},401);
 if(!youtubeConfig(env))return response({error:'Konfigurasi YouTube OAuth belum lengkap. Atur YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REDIRECT_URI, dan YOUTUBE_TOKEN_ENCRYPTION_KEY di Cloudflare Pages.'},503);
 await ensureTables(env);
 const state=uidValue()+uidValue();
 await env.CMS_DB.prepare('DELETE FROM cms_youtube_oauth_states WHERE expires_at<?').bind(new Date().toISOString()).run();
 await env.CMS_DB.prepare('INSERT INTO cms_youtube_oauth_states(state,admin_id,expires_at) VALUES(?,?,?)').bind(state,admin.id,new Date(Date.now()+10*60*1000).toISOString()).run();
 const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 for(const [k,v] of Object.entries({client_id:youtubeClientId(env),redirect_uri:redirectUri(request,env),response_type:'code',scope:'https://www.googleapis.com/auth/youtube.upload',access_type:'offline',prompt:'consent',include_granted_scopes:'true',state}))url.searchParams.set(k,v);
 return new Response(null,{status:302,headers:{location:url.href,'set-cookie':'vanndik_youtube_state='+encodeURIComponent(state)+'; HttpOnly; Secure; SameSite=Lax; Path=/api/cms/youtube/callback; Max-Age=600','cache-control':'no-store'}});
}