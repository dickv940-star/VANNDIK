import {response,getAdmin,ensureTables,youtubeConfig,getAccessToken,encryptSecret,uidValue,originAllowed} from '../../../../_lib/youtube.js';
export async function onRequest({request,env}){
 if(request.method!=='POST')return response({error:'Method tidak diizinkan.'},405);
 if(!originAllowed(request))return response({error:'Origin tidak diizinkan.'},403);
 if(!env.CMS_DB)return response({error:'Database CMS belum tersedia.'},503);
 const admin=await getAdmin(request,env);if(!admin)return response({error:'Login admin diperlukan.'},401);
 if(!youtubeConfig(env))return response({error:'Konfigurasi YouTube OAuth belum lengkap.'},503);
 let data;try{data=await request.json()}catch{return response({error:'JSON tidak valid.'},400)}
 const size=Number(data.size),mime=String(data.mimeType||'');
 if(!Number.isSafeInteger(size)||size<1||size>64*1024*1024*1024)return response({error:'Ukuran file tidak valid atau melebihi batas YouTube.'},400);
 if(mime!=='video/mp4')return response({error:'Hanya MP4 yang dapat diunggah ke YouTube melalui studio.'},400);
 const title=String(data.title||'').trim().slice(0,100),description=String(data.description||'').trim().slice(0,5000),visibility=['private','unlisted','public'].includes(data.visibility)?data.visibility:'private',categoryId=['10','22','24','26','27','28'].includes(String(data.categoryId))?String(data.categoryId):'10',tags=(()=>{const values=Array.isArray(data.tags)?data.tags.map(x=>String(x||'').trim()).filter(Boolean).slice(0,30):[];let used=0;return values.filter(tag=>{const cost=tag.length+(used?2:0);if(used+cost>500)return false;used+=cost;return true})})();
 const rights=data.rights||{};
 if(data.adSuitabilityConfirmed!==true)return response({error:'Tinjauan kelayakan konten ramah pengiklan harus dikonfirmasi sebelum upload.'},400);
 if(data.preflightGateConfirmed!==true)return response({error:'Pemeriksaan pra-upload VANNDIK wajib diselesaikan sebelum upload.'},400);
 if(data.rightsConfirmed!==true||data.rightsScopeConfirmed!==true||!['original','licensed'].includes(rights.music)||!['owned','licensed'].includes(rights.lyrics)||!['owned','licensed'].includes(rights.visual))return response({error:'Konfirmasi hak musik, lirik, dan visual wajib lengkap sebelum upload.'},400);
 if((rights.music==='licensed'||rights.lyrics==='licensed'||rights.visual==='licensed')&&!String(rights.proof||'').trim())return response({error:'Sertakan URL/catatan bukti lisensi untuk materi berlisensi.'},400);
 if(!title)return response({error:'Judul video wajib diisi.'},400);
 await ensureTables(env);
 try{
  const token=await getAccessToken(env,admin.id);
  const endpoint='https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
  const r=await fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json; charset=UTF-8','x-upload-content-type':mime,'x-upload-content-length':String(size)},body:JSON.stringify({snippet:{title,description,categoryId,tags},status:{privacyStatus:visibility,selfDeclaredMadeForKids:false}})});
  const location=r.headers.get('location');if(!r.ok||!location)return response({error:'YouTube gagal membuat sesi upload: '+(await r.text()).slice(0,500)},502);
  const id=uidValue(),expires=new Date(Date.now()+23*60*60*1000).toISOString();
  await env.CMS_DB.prepare('INSERT INTO cms_youtube_uploads(id,admin_id,upload_url_cipher,file_size,uploaded_bytes,expires_at) VALUES(?,?,?,?,0,?)').bind(id,admin.id,await encryptSecret(env,location),size,expires).run();
  return response({ok:true,uploadId:id,chunkSize:8*1024*1024,totalBytes:size});
 }catch(e){return response({error:e.message||'Tidak dapat memulai upload YouTube.'},502)}
}