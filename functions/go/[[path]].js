const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
export async function onRequest({request,env,params}){
  if(request.method!=='GET')return json({error:'Method not allowed'},405);
  if(!env.CMS_DB)return json({error:'Application catalog unavailable'},503);
  const raw=params?.path;
  const slug=(Array.isArray(raw)?raw.join('/'):String(raw||new URL(request.url).pathname.replace(/^\/go\/?/,''))).trim();
  if(!slug||slug.includes('/')||!/^[a-z0-9][a-z0-9-]{0,119}$/i.test(slug))return json({error:'Application not found'},404);
  try{
    const item=await env.CMS_DB.prepare("SELECT c.type,c.status,dm.deployment_url FROM cms_content c LEFT JOIN cms_digital_catalog_meta dm ON dm.content_id=c.id WHERE LOWER(c.slug)=LOWER(?) AND (c.status='published' OR (c.status='scheduled' AND c.published_at IS NOT NULL AND datetime(c.published_at)<=CURRENT_TIMESTAMP)) LIMIT 1").bind(slug).first();
    if(!item||!['app','game'].includes(item.type))return json({error:'Application not found'},404);
    const destination=String(item.deployment_url||'').trim();
    if(!destination)return json({error:'Application destination is not configured'},503);
    let target;
    try{target=new URL(destination);}catch{return json({error:'Invalid application destination'},503);}
    if(target.protocol!=='https:')return json({error:'Application destination must use HTTPS'},503);
    return Response.redirect(target.toString(),302);
  }catch(error){
    console.error('VANNDIK application launch:',error);
    return json({error:'Unable to open application'},500);
  }
}
