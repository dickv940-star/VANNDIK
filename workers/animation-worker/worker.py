#!/usr/bin/env python3
"""VANNDIK external ComfyUI worker. Pulls jobs from VANNDIK; no paid inference API."""
import json, os, time, uuid, mimetypes, random
from pathlib import Path
import requests

API_BASE=os.environ["VANNDIK_API_BASE"].rstrip("/")
TOKEN=os.environ["ANIMATION_WORKER_TOKEN"]
COMFY=os.environ.get("COMFYUI_URL","http://127.0.0.1:8188").rstrip("/")
WORKFLOW=Path(os.environ.get("COMFYUI_WORKFLOW_FILE","workflow_api.json"))
WORKER_ID=os.environ.get("VANNDIK_WORKER_ID","vanndik-worker-"+str(uuid.uuid4())[:8])
POLL=max(3,int(os.environ.get("POLL_SECONDS","8")))
TIMEOUT=max(300,int(os.environ.get("JOB_TIMEOUT_SECONDS","3600")))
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

def upload_to_drive(video_bytes,content_type,filename):
    auth=S.post(API_BASE+"/api/cms/animation-studio/worker/drive-token",json={},timeout=60)
    auth.raise_for_status()
    drive=auth.json()
    headers={"Authorization":"Bearer "+drive["access_token"],"Content-Type":"application/json","X-Upload-Content-Type":content_type,"X-Upload-Content-Length":str(len(video_bytes))}
    metadata={"name":filename,"parents":[drive["folder_id"]],"mimeType":content_type}
    start=requests.post("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size",
                       headers=headers,json=metadata,timeout=60)
    start.raise_for_status()
    location=start.headers.get("Location")
    if not location: raise RuntimeError("Google Drive tidak memberikan URL upload resumable.")
    uploaded=requests.put(location,data=video_bytes,headers={"Content-Type":content_type,"Content-Length":str(len(video_bytes))},timeout=600)
    uploaded.raise_for_status()
    result=uploaded.json()
    if not result.get("id"): raise RuntimeError("Google Drive tidak mengembalikan file ID.")
    return result["id"]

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
    r=requests.get(COMFY+"/view",params={"filename":file["filename"],"subfolder":file.get("subfolder",""),"type":file.get("type","output")},timeout=180);r.raise_for_status()
    ctype=r.headers.get("content-type") or mimetypes.guess_type(file["filename"])[0] or "video/mp4"
    if not ctype.startswith("video/"): raise RuntimeError("Output bukan video: "+ctype)
    filename="vanndik-"+jid[:8]+(".webm" if "webm" in ctype else ".mp4")
    drive_file_id=upload_to_drive(r.content,ctype,filename)
    complete(jid,status="completed",output_key=drive_file_id,output_name=filename,metadata={"comfy_prompt_id":pid,"content_type":ctype,"storage":"Google Drive"})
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
