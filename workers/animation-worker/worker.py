#!/usr/bin/env python3
"""VANNDIK external ComfyUI worker. Pulls jobs from VANNDIK; no paid inference API."""
import json, os, time, uuid, mimetypes, random, tempfile, re
from pathlib import Path
import requests

API_BASE=os.environ["VANNDIK_API_BASE"].rstrip("/")
TOKEN=os.environ["ANIMATION_WORKER_TOKEN"]
COMFY=os.environ.get("COMFYUI_URL","http://127.0.0.1:8188").rstrip("/")
WORKFLOW=Path(os.environ.get("COMFYUI_WORKFLOW_FILE","workflow_api.json"))
WORKER_ID=os.environ.get("VANNDIK_WORKER_ID","vanndik-worker-"+str(uuid.uuid4())[:8])
POLL=max(3,int(os.environ.get("POLL_SECONDS","8")))
TIMEOUT=max(300,int(os.environ.get("JOB_TIMEOUT_SECONDS","3600")))
UPLOAD_CHUNK_SIZE=8*1024*1024  # Google Drive requires multiples of 256 KiB.
MAX_VIDEO_BYTES=max(1, int(os.environ.get("MAX_VIDEO_BYTES", str(2*1024*1024*1024))))
S=requests.Session()
S.headers.update({"Authorization":"Bearer "+TOKEN,"X-VANNDIK-Worker":WORKER_ID})

def replace_tokens(x,job):
    if isinstance(x,dict): return {k:replace_tokens(v,job) for k,v in x.items()}
    if isinstance(x,list): return [replace_tokens(v,job) for v in x]
    if isinstance(x,str):
        return x.replace("__VANNDIK_PROMPT__",job["prompt"]).replace("__VANNDIK_NEGATIVE_PROMPT__",job.get("negative_prompt","")).replace("__VANNDIK_SEED__",str(job.get("metadata",{}).get("seed",-1)))
    return x

def output_file(history):
    outputs=list(history.get("outputs",{}).values())
    for kind in ("videos","gifs"):
        for node in outputs:
            files=node.get(kind) or []
            if files: return files[0]
    for node in outputs:
        files=node.get("images") or []
        if files: return files[0]
    raise RuntimeError("ComfyUI tidak menghasilkan file. Pastikan workflow memiliki node SaveVideo/VideoCombine.")

def complete(job_id,**data):
    r=S.post(API_BASE+"/api/cms/animation-studio/worker/complete",json={"job_id":job_id,**data},timeout=45)
    r.raise_for_status()

def _drive_upload_offset(response):
    """Return the next byte Google Drive expects after a 308 response."""
    match=re.search(r"bytes=0-(\\d+)",response.headers.get("Range",""),re.I)
    return int(match.group(1))+1 if match else 0

def _query_drive_upload_offset(session_url,total_size):
    """Ask Drive which bytes it has persisted; also detects a completed upload."""
    response=requests.put(session_url,data=b"",headers={
        "Content-Length":"0",
        "Content-Range":f"bytes */{total_size}",
    },timeout=(30,60))
    if response.status_code in (200,201):
        result=response.json()
        if result.get("id"): return total_size,result
        raise RuntimeError("Google Drive menyelesaikan sesi tanpa mengembalikan file ID.")
    if response.status_code!=308:
        response.raise_for_status()
        raise RuntimeError(f"Status sesi upload Google Drive tidak terduga: HTTP {response.status_code}.")
    return _drive_upload_offset(response),None

def upload_to_drive(video_path,content_type,filename,total_size):
    """Upload a local video in resumable 8 MiB chunks and reconcile offsets after drops."""
    auth=S.post(API_BASE+"/api/cms/animation-studio/worker/drive-token",json={},timeout=60)
    auth.raise_for_status()
    drive=auth.json()
    metadata={"name":filename,"parents":[drive["folder_id"]],"mimeType":content_type}
    headers={
        "Authorization":"Bearer "+drive["access_token"],
        "Content-Type":"application/json",
        "X-Upload-Content-Type":content_type,
        "X-Upload-Content-Length":str(total_size),
    }
    start=requests.post(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size",
        headers=headers,json=metadata,timeout=(30,60),
    )
    start.raise_for_status()
    session_url=start.headers.get("Location")
    if not session_url: raise RuntimeError("Google Drive tidak memberikan URL upload resumable.")

    offset=0
    with open(video_path,"rb") as source:
        while offset<total_size:
            source.seek(offset)
            chunk=source.read(min(UPLOAD_CHUNK_SIZE,total_size-offset))
            if not chunk: raise RuntimeError("File video berakhir sebelum seluruh byte terbaca.")
            chunk_end=offset+len(chunk)-1
            chunk_headers={
                "Content-Type":content_type,
                "Content-Length":str(len(chunk)),
                "Content-Range":f"bytes {offset}-{chunk_end}/{total_size}",
            }
            for attempt in range(5):
                try:
                    response=requests.put(session_url,data=chunk,headers=chunk_headers,timeout=(30,180))
                    if response.status_code in (200,201):
                        result=response.json()
                        if not result.get("id"): raise RuntimeError("Google Drive tidak mengembalikan file ID.")
                        if offset+len(chunk)!=total_size:
                            raise RuntimeError("Google Drive menyelesaikan upload sebelum semua byte dikirim.")
                        return result["id"]
                    if response.status_code==308:
                        acknowledged=_drive_upload_offset(response)
                        if acknowledged>total_size or acknowledged<offset:
                            raise RuntimeError("Posisi byte upload Google Drive tidak valid.")
                        if acknowledged>offset:
                            offset=acknowledged
                            break
                        raise requests.ConnectionError("Google Drive belum mengonfirmasi kemajuan chunk.")
                    if response.status_code==429 or response.status_code>=500:
                        response.raise_for_status()
                    response.raise_for_status()
                    raise RuntimeError(f"Status upload Google Drive tidak terduga: HTTP {response.status_code}.")
                except (requests.RequestException,ValueError) as error:
                    # The PUT may have reached Drive even when its response was lost.
                    # Reconcile the server offset before sending any bytes again.
                    try:
                        acknowledged,result=_query_drive_upload_offset(session_url,total_size)
                        if result:
                            if not result.get("id"): raise RuntimeError("Google Drive tidak mengembalikan file ID.")
                            return result["id"]
                        if acknowledged>total_size or acknowledged<offset:
                            raise RuntimeError("Posisi byte upload Google Drive tidak valid.")
                        if acknowledged>offset:
                            offset=acknowledged
                            break
                    except Exception as status_error:
                        if attempt==4:
                            raise RuntimeError("Upload Google Drive terputus dan posisi resumable tidak dapat dipastikan: "+str(status_error)) from error
                    if attempt==4:
                        raise RuntimeError("Upload Google Drive gagal setelah lima percobaan: "+str(error)) from error
                    time.sleep(min(2**attempt,10))
            # The next iteration seeks to Drive's acknowledged offset, not the
            # end of the chunk we attempted to send.
    raise RuntimeError("Upload Google Drive berakhir tanpa konfirmasi file selesai.")

def download_comfy_output(file_info):
    """Stream ComfyUI output to disk so large videos are never held fully in RAM."""
    response=requests.get(
        COMFY+"/view",
        params={"filename":file_info["filename"],"subfolder":file_info.get("subfolder",""),"type":file_info.get("type","output")},
        timeout=(30,180),stream=True,
    )
    temp_path=None
    try:
        response.raise_for_status()
        content_type=response.headers.get("content-type") or mimetypes.guess_type(file_info["filename"])[0] or "video/mp4"
        if not content_type.startswith("video/"):
            raise RuntimeError("Output bukan video: "+content_type)
        declared_size=int(response.headers.get("content-length") or 0)
        if declared_size>MAX_VIDEO_BYTES:
            raise RuntimeError(f"Video melebihi batas MAX_VIDEO_BYTES ({MAX_VIDEO_BYTES} byte).")
        with tempfile.NamedTemporaryFile(prefix="vanndik-video-",suffix=Path(file_info["filename"]).suffix,delete=False) as target:
            temp_path=target.name
            total=0
            for part in response.iter_content(chunk_size=1024*1024):
                if not part: continue
                total+=len(part)
                if total>MAX_VIDEO_BYTES:
                    raise RuntimeError(f"Video melebihi batas MAX_VIDEO_BYTES ({MAX_VIDEO_BYTES} byte).")
                target.write(part)
        if total<1: raise RuntimeError("File video hasil ComfyUI kosong.")
        if declared_size and total!=declared_size:
            raise RuntimeError("Unduhan video dari ComfyUI tidak lengkap.")
        return temp_path,content_type,total
    except Exception:
        if temp_path:
            try: os.unlink(temp_path)
            except OSError: pass
        raise
    finally:
        response.close()

def process(job):
    jid=job["id"]
    workflow_path=WORKFLOW.with_name("workflow_"+str(job.get("workflow","wan"))+"_api.json")
    if not workflow_path.exists(): workflow_path=WORKFLOW
    flow=replace_tokens(json.loads(workflow_path.read_text(encoding="utf-8")),job)
    # Apply CMS job settings to the native Wan 2.1 text-to-video graph.
    if job.get("workflow","wan")=="wan" and all(k in flow for k in ("3","40","49","50")):
        meta=job.get("metadata",{}) or {}
        ratio=meta.get("aspect_ratio","9:16")
        width,height={"16:9":(832,480),"9:16":(480,832),"1:1":(640,640)}.get(ratio,(480,832))
        seconds=max(2,min(5,float(meta.get("duration_seconds",3) or 3)))
        frames=max(9,min(81,int(round((seconds*16-1)/4))*4+1))
        seed=int(meta.get("seed",-1) or -1)
        flow["40"]["inputs"].update({"width":width,"height":height,"length":frames})
        flow["3"]["inputs"]["seed"]=seed if seed>=0 else random.randint(0,2**63-1)
        flow["49"]["inputs"]["fps"]=16
        flow["50"]["inputs"]["filename_prefix"]="vanndik/"+jid[:8]
    r=requests.post(COMFY+"/prompt",json={"prompt":flow,"client_id":WORKER_ID},timeout=60);r.raise_for_status()
    pid=r.json().get("prompt_id")
    if not pid: raise RuntimeError("ComfyUI tidak mengembalikan prompt_id.")
    end=time.time()+TIMEOUT; file=None
    last_heartbeat=0
    while time.time()<end:
        time.sleep(4)
        if time.time()-last_heartbeat>=30:
            beat=S.post(API_BASE+"/api/cms/animation-studio/worker/heartbeat",json={"job_id":jid,"progress":min(95,1+int((TIMEOUT-(end-time.time()))/TIMEOUT*90))},timeout=20)
            beat.raise_for_status();last_heartbeat=time.time()
        h=requests.get(COMFY+"/history/"+pid,timeout=30);h.raise_for_status()
        item=h.json().get(pid)
        if item and item.get("outputs"): file=output_file(item);break
    if not file: raise TimeoutError("Waktu proses ComfyUI habis.")
    local_video,ctype,total_size=download_comfy_output(file)
    try:
        filename="vanndik-"+jid[:8]+(".webm" if "webm" in ctype else ".mp4")
        drive_file_id=upload_to_drive(local_video,ctype,filename,total_size)
    finally:
        try: os.unlink(local_video)
        except OSError: pass
    complete(jid,status="completed",output_key=drive_file_id,output_name=filename,metadata={"comfy_prompt_id":pid,"content_type":ctype,"storage":"Google Drive","upload_bytes":total_size,"upload_chunk_bytes":UPLOAD_CHUNK_SIZE})
    print("Selesai:",jid)

def main():
    print("VANNDIK worker aktif:",WORKER_ID)
    while True:
        try:
            r=S.post(API_BASE+"/api/cms/animation-studio/worker/claim",json={},timeout=30)
            if r.status_code==204: time.sleep(POLL);continue
            r.raise_for_status();job=r.json().get("job")
            if not job: time.sleep(POLL);continue
            try: process(job)
            except Exception as e:
                print("Job gagal:",job["id"],e)
                try:
                    retry=S.post(API_BASE+"/api/cms/animation-studio/worker/retry",json={"job_id":job["id"],"error":str(e)[:1400]},timeout=45)
                    retry.raise_for_status()
                    result=retry.json()
                    print("Retry job:",job["id"],"status:",result.get("status"),"attempt:",result.get("attempt_count"))
                except Exception as report_error: print("Gagal menjadwalkan retry:",report_error)
        except KeyboardInterrupt: return
        except Exception as e: print("Koneksi worker:",e);time.sleep(POLL)

if __name__=="__main__": main()
