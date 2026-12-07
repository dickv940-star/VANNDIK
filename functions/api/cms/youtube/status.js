import {response,getAdmin,ensureTables,youtubeConfig} from '../../../../_lib/youtube.js';
export async function onRequest({request,env}){
 if(request.method!=='GET')return response({error:'Method tidak diizinkan.'},405);
 if(!env.CMS_DB)return response({error:'Database CMS belum tersedia.'},503);
 const admin=await getAdmin(request,env);if(!admin)return response({error:'Login admin diperlukan.'},401);
 await ensureTables(env);
 const row=await env.CMS_DB.prepare('SELECT updated_at FROM cms_youtube_tokens WHERE admin_id=?').bind(admin.id).first();
 return response({configured:youtubeConfig(env),connected:!!row,updatedAt:row?.updated_at||null,redirectUri:new URL('/api/cms/youtube/callback',request.url).href});
}