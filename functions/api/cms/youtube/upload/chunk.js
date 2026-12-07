import {response,getAdmin,ensureTables,decryptSecret,originAllowed} from '../../../../_lib/youtube.js';
export async function onRequest({request,env}){
 if(request.method!=='PUT')return response({error:'Method tidak diizinkan.'},405);
 if(!originAllowed(request))return response({error:'Origin tidak diizinkan.'},403);
 if(!env.CMS_DB)return response({error:'Database CMS belum tersedia.'},503);
 const admin=await getAdmin(request,env);if(!admin)return response({error:'Login admin diperlukan.'},401);
 await ensureTables(env);
 const id=new URL(request.url).searchParams.get('id')||'';
 const row=await env.CMS_DB.prepare('SELECT id,upload_url_cipher,file_size,uploaded_bytes,expires_at FROM cms_youtube_uploads WHERE id=? AND admin_id=?').bind(id,admin.id).first();
 if(!row)return response({error:'Sesi upload tidak ditemukan.'},404);
 if(row.expires_at<new Date().toISOString()){await env.CMS_DB.prepare('DELETE FROM cms_youtube_uploads WHERE id=?').bind(id).run();return response({error:'Sesi upload kedaluwarsa. Mulai upload baru.'},410)}
 const range=request.headers.get('content-range')||'',match=range.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
 if(!match)return response({error:'Header Content-Range tidak valid.'},400);
 const start=Number(match[1]),end=Number(match[2]),total=Number(match[3]),length=end-start+1;
 if(total!==Number(row.file_size)||start!==Number(row.uploaded_bytes)||length<1||length>8*1024*1024||end>=total)return response({error:'Rentang chunk tidak sesuai urutan atau ukuran file.'},409);
 if(end+1<total&&length%(256*1024)!==0)return response({error:'Ukuran chunk harus kelipatan 256 KiB.'},400);
 const bytes=await request.arrayBuffer();if(bytes.byteLength!==length)return response({error:'Panjang chunk tidak sesuai Content-Range.'},400);
 try{
  const location=await decryptSecret(env,row.upload_url_cipher);
  const r=await fetch(location,{method:'PUT',headers:{'content-type':'video/mp4','content-length':String(length),'content-range':range},body:bytes});
  if(r.status===308){
   const received=r.headers.get('range')||'',m=received.match(/bytes=0-(\d+)/),uploaded=m?Number(m[1])+1:0;
   await env.CMS_DB.prepare('UPDATE cms_youtube_uploads SET uploaded_bytes=? WHERE id=?').bind(uploaded,id).run();
   return response({ok:true,complete:false,uploadedBytes:uploaded,totalBytes:total,nextOffset:uploaded});
  }
  if(r.status===200||r.status===201){
   const data=await r.json();await env.CMS_DB.prepare('DELETE FROM cms_youtube_uploads WHERE id=?').bind(id).run();
   return response({ok:true,complete:true,videoId:data.id,videoUrl:data.id?'https://www.youtube.com/watch?v='+data.id:null,uploadedBytes:total,totalBytes:total});
  }
  const detail=(await r.text()).slice(0,600);return response({error:'YouTube upload gagal (HTTP '+r.status+'): '+detail},502);
 }catch(e){return response({error:e.message||'Chunk upload gagal.'},502)}
}