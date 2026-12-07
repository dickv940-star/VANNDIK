const COOKIE='vanndik_cms_session';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const uid=()=>crypto.randomUUID();
const hex=(n=32)=>[...crypto.getRandomValues(new Uint8Array(n))].map(x=>x.toString(16).padStart(2,'0')).join('');
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const sha=async value=>b64(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
async function body(req,max=40000){const raw=await req.text();if(new TextEncoder().encode(raw).byteLength>max)throw new Error('Permintaan terlalu besar.');try{const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}catch{throw new Error('Format JSON tidak valid.');}}
let schemaPromise=null;
async function ensure(db){
 if(!schemaPromise){
  schemaPromise=(async()=>{

 await db.prepare("CREATE TABLE IF NOT EXISTS cms_local_nodes(id TEXT PRIMARY KEY,label TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,owner_admin_id TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),capabilities_json TEXT NOT NULL DEFAULT '{}',last_seen_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,revoked_at TEXT)").run();
 const nodeCols=await db.prepare('PRAGMA table_info(cms_local_nodes)').all();
 if(!(nodeCols.results||[]).some(x=>x.name==='owner_admin_id'))await db.prepare("ALTER TABLE cms_local_nodes ADD COLUMN owner_admin_id TEXT NOT NULL DEFAULT ''").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS cms_local_node_enrollment_codes(id TEXT PRIMARY KEY,code_hash TEXT NOT NULL UNIQUE,created_by TEXT NOT NULL,expires_at TEXT NOT NULL,used_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS cms_local_node_jobs(id TEXT PRIMARY KEY,cms_job_id TEXT NOT NULL,admin_id TEXT NOT NULL,node_id TEXT,payload_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','succeeded','failed','cancelled')),lease_token_hash TEXT,lease_expires_at TEXT,attempts INTEGER NOT NULL DEFAULT 0,result_text TEXT NOT NULL DEFAULT '',error_code TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_local_node_jobs_queue ON cms_local_node_jobs(status,created_at)").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_local_node_jobs_node ON cms_local_node_jobs(node_id,status)").run();
 await db.prepare("CREATE INDEX IF NOT EXISTS idx_local_node_codes_expiry ON cms_local_node_enrollment_codes(expires_at,used_at)").run();
  })();
 }
 try{await schemaPromise;}catch(error){schemaPromise=null;throw error;}
}

function cookie(req){const part=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='));if(!part)return '';try{return decodeURIComponent(part.slice(COOKIE.length+1));}catch{return '';}}
async function adminFor(req,db){const token=cookie(req);if(!token)return null;return db.prepare("SELECT a.id,a.email,a.display_name,a.role FROM cms_sessions s JOIN cms_admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>? AND a.active=1").bind(await sha(token),new Date().toISOString()).first();}
async function deviceFor(req,db){const header=req.headers.get('authorization')||'',token=header.startsWith('Bearer ')?header.slice(7):'';if(token.length<32||token.length>256)return null;return db.prepare("SELECT id,label FROM cms_local_nodes WHERE token_hash=? AND status='active'").bind(await sha(token)).first();}
function sameOrigin(req,required=false){const origin=req.headers.get('origin');return origin?origin===new URL(req.url).origin:!required;}
async function audit(db,admin,action,target='',details={}){try{await db.prepare('INSERT INTO cms_audit_logs(id,admin_id,action,target_type,target_id,details) VALUES(?,?,?,?,?,?)').bind(uid(),admin.id,action,'local-ai-node',target,JSON.stringify(details)).run();}catch{}}
export async function onRequest({request,env}){
 if(!env.CMS_DB)return json({error:'Database CMS belum terhubung.'},503);
 const url=new URL(request.url),path=url.pathname.replace(/^\/api\/cms\/local-node\/?/,'').replace(/\/$/,''),method=request.method.toUpperCase(),db=env.CMS_DB;
 try{
  if(method==='GET'&&(path===''||path==='status'||path==='devices')){
   if(!sameOrigin(request))return json({error:'Origin tidak diizinkan.'},403);
   const admin=await adminFor(request,db);if(!admin)return json({error:'Sesi admin tidak valid.'},401);
   await ensure(db);
   const rows=await db.prepare('SELECT id,label,status,capabilities_json,last_seen_at,created_at,revoked_at FROM cms_local_nodes ORDER BY created_at DESC LIMIT 20').all();
   const devices=(rows.results||[]).map(n=>({...n,online:n.status==='active'&&!!n.last_seen_at&&Date.now()-Date.parse(n.last_seen_at.replace(' ','T')+'Z')<300000}));
   return json({ok:true,devices,policy:{paid_fallback:false,arbitrary_commands:false,public_local_ports:false}});
  }
  if(method==='POST'&&path==='enrollment-codes'){
   if(!sameOrigin(request,true))return json({error:'Origin tidak diizinkan.'},403);
   const admin=await adminFor(request,db);if(!admin)return json({error:'Sesi admin tidak valid.'},401);
   if(admin.role!=='owner')return json({error:'Hanya owner yang dapat mendaftarkan perangkat AI lokal.'},403);
   await ensure(db);
   const data=await body(request,4000),label=String(data.label||'VANNDIK Windows Node').trim().slice(0,80)||'VANNDIK Local Node',code=hex(24),expires=new Date(Date.now()+600000).toISOString();
   await db.prepare("DELETE FROM cms_local_node_enrollment_codes WHERE used_at IS NOT NULL OR expires_at<?").bind(new Date().toISOString()).run();
   await db.prepare('INSERT INTO cms_local_node_enrollment_codes(id,code_hash,created_by,expires_at) VALUES(?,?,?,?)').bind(uid(),await sha(code),admin.id,expires).run();
   await audit(db,admin,'local_node.enrollment_code_created','',{label,expires_at:expires});
   return json({ok:true,code,label,expires_at:expires,expires_in_seconds:600,one_time:true},201);
  }
  if(method==='POST'&&path==='claim'){
   const data=await body(request,4000),code=String(data.code||'').trim().toLowerCase(),label=String(data.label||'VANNDIK Local Node').trim().slice(0,80)||'VANNDIK Local Node';
   if(!/^[a-f0-9]{48}$/.test(code))return json({error:'Kode enrollment tidak valid.'},400);
   const row=await db.prepare('UPDATE cms_local_node_enrollment_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL AND expires_at>? RETURNING id,created_by').bind(new Date().toISOString(),await sha(code),new Date().toISOString()).first();
   if(!row)return json({error:'Kode salah, sudah digunakan, atau kedaluwarsa. Buat kode baru di Admin CMS.'},401);
   const id=uid(),token=hex(32);
   await db.prepare("INSERT INTO cms_local_nodes(id,label,token_hash,owner_admin_id,status,capabilities_json) VALUES(?,?,?,?,'active','{}')").bind(id,label,await sha(token),row.created_by).run();
   await audit(db,{id:row.created_by},'local_node.enrolled',id,{label});
   return json({ok:true,device_id:id,device_token:token,hub_url:url.origin},201);
  }
  if(method==='POST'&&path==='heartbeat'){
   const node=await deviceFor(request,db);if(!node)return json({error:'Perangkat tidak terdaftar atau token dicabut.'},401);
   const data=await body(request,8000),caps=JSON.stringify({model:String(data.model||'').slice(0,100),ollama:String(data.ollama||'').slice(0,60),memory_db:data.memory_db===true,platform:String(data.platform||'').slice(0,60),version:String(data.version||'').slice(0,40)});
   await db.prepare("UPDATE cms_local_nodes SET last_seen_at=CURRENT_TIMESTAMP,capabilities_json=? WHERE id=? AND status='active'").bind(caps,node.id).run();
   return json({ok:true,server_time:new Date().toISOString()});
  }
  if(method==='POST'&&path==='jobs/claim'){
   const node=await deviceFor(request,db);if(!node)return json({error:'Perangkat tidak terdaftar atau token dicabut.'},401);
   const candidate=await db.prepare("SELECT id FROM cms_local_node_jobs WHERE admin_id=(SELECT owner_admin_id FROM cms_local_nodes WHERE id=?) AND (status='queued' OR (status='leased' AND datetime(lease_expires_at)<CURRENT_TIMESTAMP)) ORDER BY created_at,rowid LIMIT 1").bind(node.id).first();
   if(!candidate)return json({ok:true,job:null});
   const lease=hex(32),expiry=new Date(Date.now()+300000).toISOString();
   const updated=await db.prepare("UPDATE cms_local_node_jobs SET status='leased',node_id=?,lease_token_hash=?,lease_expires_at=?,attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND (status='queued' OR (status='leased' AND datetime(lease_expires_at)<CURRENT_TIMESTAMP))").bind(node.id,await sha(lease),expiry,candidate.id).run();
   if(!Number(updated.meta?.changes||0))return json({ok:true,job:null});
   const job=await db.prepare('SELECT id,cms_job_id,admin_id,payload_json FROM cms_local_node_jobs WHERE id=? AND node_id=?').bind(candidate.id,node.id).first();if(!job)return json({ok:true,job:null});
   let payload={};try{payload=JSON.parse(job.payload_json||'{}');}catch{}
   const activeAgent=String(payload.agent_id||'team');
   await db.prepare("UPDATE cms_ai_room_jobs SET status='waiting',stage='Ollama lokal sedang menyiapkan jawaban',progress=35,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(job.cms_job_id).run();
   await db.prepare("INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)").bind(uid(),job.admin_id,job.cms_job_id,activeAgent,'started','Ollama lokal sedang menyiapkan jawaban','waiting','Perangkat lokal mengambil pekerjaan melalui lease yang terautentikasi.').run();
   const currentMessage=await db.prepare('SELECT rowid FROM cms_ai_room_messages WHERE id=? AND admin_id=?').bind(String(payload.message_id||''),job.admin_id).first();
   const history=await db.prepare('SELECT role,agent_id,content FROM cms_ai_room_messages WHERE admin_id=? AND chat_mode=? AND rowid<=? ORDER BY created_at DESC,rowid DESC LIMIT 14').bind(job.admin_id,payload.mode==='casual'?'casual':'work',Number(currentMessage?.rowid||0)).all();
   const memory=await db.prepare('SELECT memory_key,memory_value FROM cms_ai_memory ORDER BY memory_key').all();
   return json({ok:true,job:{id:job.id,cms_job_id:job.cms_job_id,lease_token:lease,lease_expires_at:expiry,message:String(payload.message||'').slice(0,3000),agent_id:String(payload.agent_id||'team'),mode:payload.mode==='casual'?'casual':'work',conversation:(history.results||[]).reverse().map(x=>({role:x.role,content:x.content,agent_id:x.agent_id})),central_memory:(memory.results||[]).map(x=>({key:x.memory_key,value:x.memory_value}))}});
  }
  if(method==='POST'&&path.startsWith('jobs/')&&path.endsWith('/result')){
   const node=await deviceFor(request,db);if(!node)return json({error:'Perangkat tidak terdaftar atau token dicabut.'},401);
   const id=path.split('/')[1];if(!/^[0-9a-f-]{36}$/i.test(id))return json({error:'ID pekerjaan tidak valid.'},400);
   const data=await body(request,150000),lease=String(data.lease_token||''),answer=String(data.answer||'').trim(),errorCode=String(data.error_code||'').slice(0,80);
   if(!/^[a-f0-9]{64}$/.test(lease)||(!answer&&!errorCode)||answer.length>30000)return json({error:'Token lease atau jawaban tidak valid.'},400);
   const job=await db.prepare("UPDATE cms_local_node_jobs SET status=?,result_text=?,error_code=?,completed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND node_id=? AND lease_token_hash=? AND status='leased' AND datetime(lease_expires_at)>CURRENT_TIMESTAMP RETURNING cms_job_id,admin_id,payload_json").bind(errorCode?'failed':'succeeded',answer,errorCode,id,node.id,await sha(lease)).first();
   if(!job)return json({error:'Lease kedaluwarsa atau token tidak cocok.'},409);
   let payload={};try{payload=JSON.parse(job.payload_json||'{}');}catch{}
   const agent=String(payload.agent_id||'team'),mode=payload.mode==='casual'?'casual':'work',taskTier=mode==='casual'?'chat':'work';
   if(errorCode){
    const note='VANNDIK AI lokal belum berhasil memproses pesan ('+errorCode+'). Periksa Ollama dan jalankan ulang node.';
    await db.batch([
     db.prepare("INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider,model,task_tier,chat_mode) VALUES(?,?,?,?,?,'ollama_local','',?,?)").bind(uid(),job.admin_id,'system',agent,note,taskTier,mode),
     db.prepare("UPDATE cms_ai_room_jobs SET status='failed',stage='Local AI gagal',progress=0,last_error=?,finished_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(errorCode,job.cms_job_id)
    ]);
   }else{
    await db.batch([
     db.prepare("INSERT INTO cms_ai_room_messages(id,admin_id,role,agent_id,content,provider,model,task_tier,chat_mode) VALUES(?,?,?,?,?,'ollama_local',?,?,?)").bind(uid(),job.admin_id,'assistant',agent,answer,String(data.model||'gemma3:1b').slice(0,100),taskTier,mode),
     db.prepare("UPDATE cms_ai_room_jobs SET status='completed',stage='Dijawab oleh Ollama lokal',progress=100,result_summary=?,finished_at=CURRENT_TIMESTAMP,heartbeat_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(answer.slice(0,2500),job.cms_job_id)
    ]);
   }
   await db.prepare('INSERT INTO cms_ai_room_activity(id,admin_id,job_id,agent_id,event_type,stage,status,detail) VALUES(?,?,?,?,?,?,?,?)').bind(uid(),job.admin_id,job.cms_job_id,agent,errorCode?'failed':'completed',errorCode?'Local AI gagal':'Dijawab oleh Ollama lokal',errorCode?'failed':'completed',(errorCode||answer).slice(0,700)).run();
   return json({ok:true,status:errorCode?'failed':'completed'});
  }
  if(method==='POST'&&path==='revoke'){
   if(!sameOrigin(request,true))return json({error:'Origin tidak diizinkan.'},403);
   const admin=await adminFor(request,db);if(!admin)return json({error:'Sesi admin tidak valid.'},401);
   if(admin.role!=='owner')return json({error:'Hanya owner yang dapat mencabut perangkat AI lokal.'},403);
   const data=await body(request,4000),id=String(data.device_id||'');
   const result=await db.prepare("UPDATE cms_local_nodes SET status='revoked',revoked_at=CURRENT_TIMESTAMP WHERE id=? AND status='active'").bind(id).run();
   if(!Number(result.meta?.changes||0))return json({error:'Perangkat tidak ditemukan atau sudah dicabut.'},404);
   await audit(db,admin,'local_node.revoked',id);return json({ok:true});
  }
  return json({error:'Endpoint Local AI Node tidak ditemukan.'},404);
 }catch(error){console.error('VANNDIK Local Node API',String(error?.message||error).slice(0,300));return json({error:error?.message||'Kesalahan server Local AI Node.'},500);}
}
