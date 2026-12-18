(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const state = { image:null, file:null, crop:null, unit:"px", resultBlob:null, resultName:"photo-resize", pointer:null, displayScale:1, sourceUrl:null };
  const canvas = $("cropCanvas"), ctx = canvas.getContext("2d");
  const clamp = (v,min,max)=>Math.max(min,Math.min(max,v));
  const fmt = n => Number(n).toLocaleString("id-ID",{maximumFractionDigits:2});
  const bytes = n => n >= 1048576 ? (n/1048576).toFixed(2)+" MB" : (n/1024).toFixed(1)+" KB";
  function setStatus(msg,error=false){$("status").textContent=msg;$("status").classList.toggle("error",error)}
  function dimsInPx(){
    const w=Number($("widthInput").value),h=Number($("heightInput").value),dpi=Number($("dpiInput").value);
    if(!(w>0&&h>0&&dpi>0)) throw Error("Lebar, tinggi, dan DPI harus lebih besar dari nol.");
    const factor=state.unit==="px"?1:state.unit==="cm"?dpi/2.54:dpi/25.4;
    const pw=Math.round(w*factor),ph=Math.round(h*factor);
    if(!Number.isFinite(pw)||!Number.isFinite(ph)||pw<1||ph<1) throw Error("Dimensi output tidak valid.");
    if(pw>16000||ph>16000||pw*ph>100000000) throw Error("Dimensi terlalu besar untuk diproses dengan aman di browser (maksimum 100 megapiksel dan 16.000 px per sisi).");
    return {width:pw,height:ph,dpi};
  }
  function sourceCrop(){return state.crop||{x:0,y:0,w:state.image.naturalWidth,h:state.image.naturalHeight}}
  function fitCanvas(){
    const maxW=Math.max(280,canvas.parentElement.clientWidth-24),maxH=560;
    const scale=Math.min(maxW/state.image.naturalWidth,maxH/state.image.naturalHeight,1);
    state.displayScale=scale;
    canvas.width=Math.max(1,Math.round(state.image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(state.image.naturalHeight*scale));
    canvas.style.width=canvas.width+"px";canvas.style.height=canvas.height+"px";
    drawCrop();
  }
  function drawCrop(){
    if(!state.image)return;
    const s=state.displayScale,c=sourceCrop();
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(state.image,0,0,canvas.width,canvas.height);
    const x=c.x*s,y=c.y*s,w=c.w*s,h=c.h*s;
    ctx.save();ctx.fillStyle="rgba(3,10,20,.62)";
    ctx.fillRect(0,0,canvas.width,y);ctx.fillRect(0,y+h,canvas.width,canvas.height-y-h);
    ctx.fillRect(0,y,x,h);ctx.fillRect(x+w,y,canvas.width-x-w,h);
    ctx.strokeStyle="#8fc0ff";ctx.lineWidth=1.5;ctx.setLineDash([7,4]);ctx.strokeRect(x+.5,y+.5,w,h);ctx.setLineDash([]);
    ctx.fillStyle="#e8f3ff";const hs=7;
    [[x,y],[x+w/2,y],[x+w,y],[x,y+h/2],[x+w,y+h/2],[x,y+h],[x+w/2,y+h],[x+w,y+h]].forEach(([a,b])=>{ctx.fillRect(a-hs/2,b-hs/2,hs,hs);ctx.strokeStyle="#275da6";ctx.lineWidth=1;ctx.strokeRect(a-hs/2,b-hs/2,hs,hs)});
    ctx.restore();
  }
  function pointerPos(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height}}
  function hitTest(p){
    const c=sourceCrop(),s=state.displayScale,x=c.x*s,y=c.y*s,w=c.w*s,h=c.h*s,t=13;
    const near=(a,b)=>Math.abs(p.x-a)<t&&Math.abs(p.y-b)<t;
    if(near(x,y))return"nw";if(near(x+w,y))return"ne";if(near(x,y+h))return"sw";if(near(x+w,y+h))return"se";
    if(near(x+w/2,y))return"n";if(near(x+w/2,y+h))return"s";if(near(x,y+h/2))return"w";if(near(x+w,y+h/2))return"e";
    if(p.x>=x&&p.x<=x+w&&p.y>=y&&p.y<=y+h)return"move";
    return null;
  }
  canvas.addEventListener("pointerdown",e=>{
    if(!state.image)return;const p=pointerPos(e),mode=hitTest(p);if(!mode)return;
    state.pointer={id:e.pointerId,mode,start:p,crop:{...sourceCrop()}};canvas.setPointerCapture(e.pointerId);e.preventDefault();
  });
  canvas.addEventListener("pointermove",e=>{
    if(!state.pointer){if(state.image){const m=hitTest(pointerPos(e));canvas.style.cursor=m==="move"?"move":m?((m==="e"||m==="w")?"ew-resize":(m==="n"||m==="s")?"ns-resize":(m==="nw"||m==="se"?"nwse-resize":"nesw-resize")):"crosshair"}return}
    const p=pointerPos(e),st=state.pointer,dx=(p.x-st.start.x)/state.displayScale,dy=(p.y-st.start.y)/state.displayScale,c={...st.crop},min=8;
    if(st.mode==="move"){c.x=clamp(st.crop.x+dx,0,state.image.naturalWidth-st.crop.w);c.y=clamp(st.crop.y+dy,0,state.image.naturalHeight-st.crop.h)}
    else{
      if(st.mode.includes("w")){const right=st.crop.x+st.crop.w;c.x=clamp(st.crop.x+dx,0,right-min);c.w=right-c.x}
      if(st.mode.includes("e"))c.w=clamp(st.crop.w+dx,min,state.image.naturalWidth-st.crop.x);
      if(st.mode.includes("n")){const bottom=st.crop.y+st.crop.h;c.y=clamp(st.crop.y+dy,0,bottom-min);c.h=bottom-c.y}
      if(st.mode.includes("s"))c.h=clamp(st.crop.h+dy,min,state.image.naturalHeight-st.crop.y);
    }
    state.crop=c;drawCrop();
  });
  function endPointer(e){if(state.pointer){state.pointer=null;try{canvas.releasePointerCapture(e.pointerId)}catch(_){}}}
  canvas.addEventListener("pointerup",endPointer);canvas.addEventListener("pointercancel",endPointer);
  function setImage(file){
    if(!file)return;
    if(!/^image\/(png|jpeg|webp)$/.test(file.type)){setStatus("Format foto belum didukung. Pilih JPG, PNG, atau WEBP.",true);return}
    if(state.sourceUrl)URL.revokeObjectURL(state.sourceUrl);
    const url=URL.createObjectURL(file),img=new Image();
    img.onload=()=>{
      state.image=img;state.file=file;state.crop={x:0,y:0,w:img.naturalWidth,h:img.naturalHeight};
      $("dropZone").hidden=true;$("canvasWrap").hidden=false;$("replaceBtn").hidden=false;$("fileMeta").hidden=false;$("resetCrop").disabled=false;$("generateBtn").disabled=false;
      $("fileMeta").innerHTML="";
      [file.name,fmt(img.naturalWidth)+" × "+fmt(img.naturalHeight)+" px",bytes(file.size)].forEach(t=>{const s=document.createElement("span");s.textContent=t;$("fileMeta").append(s)});
      const ratio=img.naturalWidth/img.naturalHeight;
      if(state.unit==="px"){$("widthInput").value=img.naturalWidth;$("heightInput").value=img.naturalHeight}
      else{$("widthInput").value=(img.naturalWidth*25.4/Number($("dpiInput").value)/(state.unit==="cm"?10:1)).toFixed(2);$("heightInput").value=(img.naturalHeight*25.4/Number($("dpiInput").value)/(state.unit==="cm"?10:1)).toFixed(2)}
      fitCanvas();setStatus("Foto siap. Atur area crop dan spesifikasi output.");
      $("resultEmpty").hidden=false;$("resultView").hidden=true;$("downloadBtn").disabled=true;
    };
    img.onerror=()=>setStatus("Foto tidak dapat dibuka.",true);
    img.src=url;state.sourceUrl=url;
  }
  $("browseBtn").addEventListener("click",()=>$("fileInput").click());
  $("replaceBtn").addEventListener("click",()=>$("fileInput").click());
  $("dropZone").addEventListener("click",e=>{if(e.target.id!=="browseBtn")$("fileInput").click()});
  $("fileInput").addEventListener("change",e=>setImage(e.target.files[0]));
  ["dragenter","dragover"].forEach(n=>$("dropZone").addEventListener(n,e=>{e.preventDefault();$("dropZone").classList.add("drag")}));
  ["dragleave","drop"].forEach(n=>$("dropZone").addEventListener(n,e=>{e.preventDefault();$("dropZone").classList.remove("drag")}));
  $("dropZone").addEventListener("drop",e=>setImage(e.dataTransfer.files[0]));
  $("resetCrop").addEventListener("click",()=>{if(!state.image)return;state.crop={x:0,y:0,w:state.image.naturalWidth,h:state.image.naturalHeight};drawCrop()});
  $("unitGroup").addEventListener("click",e=>{
    const b=e.target.closest("button[data-unit]");if(!b)return;state.unit=b.dataset.unit;
    $("unitGroup").querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===b));
    $("unitLabel").textContent=state.unit;$("unitLabel2").textContent=state.unit;
    if(state.image){const dpi=Number($("dpiInput").value),c=sourceCrop(),v=state.unit==="px"?1:state.unit==="cm"?2.54/dpi:25.4/dpi;$("widthInput").value=fmt(c.w*v);$("heightInput").value=fmt(c.h*v)}
  });
  $("dpiInput").addEventListener("change",()=>{if(state.image&&state.unit!=="px"){$("unitGroup").querySelector('[data-unit="'+state.unit+'"]').click()}});
  $("qualityInput").addEventListener("input",()=>{$("qualityValue").textContent=$("qualityInput").value+"%"});
  $("formatSelect").addEventListener("change",()=>{$("qualityGroup").style.opacity=$("formatSelect").value==="image/jpeg"?"1":".45"});
  window.addEventListener("resize",()=>{if(state.image)fitCanvas()});

  function makeCanvas(width,height){
    const out=document.createElement("canvas");out.width=width;out.height=height;
    const c=out.getContext("2d",{alpha:true});c.imageSmoothingEnabled=true;c.imageSmoothingQuality="high";
    const cr=sourceCrop();c.drawImage(state.image,cr.x,cr.y,cr.w,cr.h,0,0,width,height);return out;
  }
  function toBlob(canvas,type,quality){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Browser gagal membuat file output.")),type,quality))}
  function crc32(data){let crc=-1;for(let i=0;i<data.length;i++){crc^=data[i];for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^-1)>>>0}
  function u32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]}
  function updateExifResolution(buf,pos,len,dpi){
    const start=pos+4,end=pos+2+len;
    if(len<14||String.fromCharCode(...buf.slice(start,start+6))!=="Exif\0\0")return;
    const t=start+6,le=buf[t]===73&&buf[t+1]===73;
    if(!le&&!(buf[t]===77&&buf[t+1]===77))return;
    const u16=o=>le?(buf[o]|buf[o+1]<<8):(buf[o]<<8|buf[o+1]);
    const u32=o=>le?(buf[o]|buf[o+1]<<8|buf[o+2]<<16|buf[o+3]<<24)>>>0:((buf[o]<<24)|(buf[o+1]<<16)|(buf[o+2]<<8)|buf[o+3])>>>0;
    const w16=(o,v)=>{if(le){buf[o]=v&255;buf[o+1]=v>>8}else{buf[o]=v>>8;buf[o+1]=v&255}};
    const w32=(o,v)=>{if(le){buf[o]=v&255;buf[o+1]=(v>>>8)&255;buf[o+2]=(v>>>16)&255;buf[o+3]=(v>>>24)&255}else{buf[o]=(v>>>24)&255;buf[o+1]=(v>>>16)&255;buf[o+2]=(v>>>8)&255;buf[o+3]=v&255}};
    const ifd=t+u32(t+4);
    if(ifd+2>end)return;
    const count=u16(ifd),d=clamp(Math.round(dpi),1,65535);
    for(let i=0;i<count;i++){
      const e=ifd+2+i*12;if(e+12>end)break;
      const tag=u16(e),type=u16(e+2),n=u32(e+4);
      if((tag===0x011a||tag===0x011b)&&type===5&&n>=1){
        const off=t+u32(e+8);if(off+8<=end){w32(off,d);w32(off+4,1)}
      }else if(tag===0x0128&&type===3){w16(e+8,2)}
    }
  }
  async function embedDpi(blob,type,dpi){
    const ppm=Math.round(dpi/0.0254),buf=new Uint8Array(await blob.arrayBuffer());
    if(type==="image/png"){
      const sig=[137,80,78,71,13,10,26,10];if(!sig.every((v,i)=>buf[i]===v))return blob;
      const chunkType=[112,72,89,115],payload=new Uint8Array([...u32(ppm),...u32(ppm),1]),crc=crc32(new Uint8Array([...chunkType,...payload]));
      const chunk=new Uint8Array([0,0,0,9,...chunkType,...payload,...u32(crc)]);
      return new Blob([buf.slice(0,33),chunk,buf.slice(33)],{type});
    }
    if(type==="image/jpeg"&&buf[0]===255&&buf[1]===216){
      let pos=2,insertAt=2,foundJfif=false;
      while(pos+4<buf.length&&buf[pos]===255){
        const marker=buf[pos+1],len=(buf[pos+2]<<8)|buf[pos+3];
        if(marker===218||marker===217)break;
        if(marker===224&&len>=16&&String.fromCharCode(...buf.slice(pos+4,pos+9))==="JFIF\0"){
          const d=clamp(Math.round(dpi),1,65535);
          buf[pos+11]=1;buf[pos+12]=(d>>8)&255;buf[pos+13]=d&255;buf[pos+14]=(d>>8)&255;buf[pos+15]=d&255;
          foundJfif=true;
        }else if(marker===225){updateExifResolution(buf,pos,len,dpi)}
        if(len<2||pos+2+len>buf.length)break;
        pos+=2+len;insertAt=pos;
      }
      if(!foundJfif){
        const d=clamp(Math.round(dpi),1,65535),seg=new Uint8Array([255,224,0,16,74,70,73,70,0,1,1,1,(d>>8)&255,d&255,(d>>8)&255,d&255,0,0]);
        return new Blob([buf.slice(0,2),seg,buf.slice(2)],{type});
      }
      return new Blob([buf],{type});
    }
    return blob;
  }
  async function padJpegToTarget(blob,targetBytes){
    if(!targetBytes||blob.size>=targetBytes)return {blob,padded:false};
    const source=new Uint8Array(await blob.arrayBuffer());
    if(source[0]!==255||source[1]!==216)return {blob,padded:false};
    let pos=2,insertAt=-1;
    while(pos+4<=source.length){
      if(source[pos]!==255)break;
      while(pos<source.length&&source[pos]===255)pos++;
      const marker=source[pos++];
      if(marker===218){insertAt=pos-2;break}
      if(marker===217)break;
      if(pos+2>source.length)break;
      const length=(source[pos]<<8)|source[pos+1];
      if(length<2||pos+length>source.length)break;
      pos+=length;
    }
    if(insertAt<0)return {blob,padded:false};
    let remaining=targetBytes-source.length;
    const segments=[];
    while(remaining>=4){
      const total=Math.min(remaining,65537);
      const payloadLength=total-4;
      const segment=new Uint8Array(total);
      segment[0]=255;segment[1]=254;segment[2]=((payloadLength+2)>>8)&255;segment[3]=(payloadLength+2)&255;
      segment.fill(32,4);
      segments.push(segment);
      remaining-=total;
    }
    if(remaining!==0)return {blob,padded:false};
    return {blob:new Blob([source.slice(0,insertAt),...segments,source.slice(insertAt)],{type:"image/jpeg"}),padded:true};
  }
  async function encodeJpeg(canvas,targetBytes,quality){
    let blob=await toBlob(canvas,"image/jpeg",quality);
    if(!targetBytes||blob.size<=targetBytes)return {blob,quality};
    let low=.4,high=quality,best=blob,bestQ=quality;
    const minimum=await toBlob(canvas,"image/jpeg",low);
    if(minimum.size>targetBytes)return {blob:minimum,quality:low,over:true};
    for(let i=0;i<7;i++){const mid=(low+high)/2,b=await toBlob(canvas,"image/jpeg",mid);if(b.size>targetBytes)high=mid;else{low=mid;best=b;bestQ=mid}}
    return {blob:best,quality:bestQ,over:false};
  }
  async function generate(){
    try{
      if(!state.image)throw Error("Unggah foto terlebih dahulu.");
      $("generateBtn").disabled=true;$("downloadBtn").disabled=true;setStatus("Sedang membuat foto…");
      const d=dimsInPx(),format=$("formatSelect").value,target=Number($("targetSize").value),unit=$("sizeUnit").value;
      const targetBytes=target>0?target*(unit==="MB"?1048576:1024):null;
      const cr=sourceCrop();
      const fullCrop=Math.abs(cr.x)<0.01&&Math.abs(cr.y)<0.01&&Math.abs(cr.w-state.image.naturalWidth)<0.01&&Math.abs(cr.h-state.image.naturalHeight)<0.01;
      const samePixels=d.width===state.image.naturalWidth&&d.height===state.image.naturalHeight&&fullCrop;
      const out=makeCanvas(d.width,d.height);
      let blob,extra="";
      if(format==="image/jpeg"){
        if(samePixels&&state.file.type==="image/jpeg"){
          blob=state.file;
          extra=" · data gambar asli dipertahankan tanpa encode ulang";
          if(targetBytes&&blob.size>targetBytes)extra+=" · target KB tidak diterapkan agar foto asli tidak dikompres";
          else if(targetBytes&&blob.size<targetBytes){
            const padded=await padJpegToTarget(blob,targetBytes);
            if(padded.padded){blob=padded.blob;extra+=" · ukuran file disesuaikan tanpa mengubah data gambar"}
          }
        }else{
          const enc=await encodeJpeg(out,targetBytes,Number($("qualityInput").value)/100);
          const padded=await padJpegToTarget(enc.blob,targetBytes);
          blob=padded.blob;
          extra=" · kualitas "+Math.round(enc.quality*100)+"%";
          if(padded.padded)extra+=" · ukuran file disesuaikan ke target tanpa menurunkan kualitas gambar";
          if(enc.over)extra+=" · target tidak tercapai tanpa menurunkan kualitas lebih jauh";
        }
        blob=await embedDpi(blob,"image/jpeg",d.dpi);
      }else if(format==="image/png"){
        if(samePixels&&state.file.type==="image/png"){
          blob=state.file;
          extra=" · data gambar PNG asli dipertahankan tanpa encode ulang";
        }else{
          blob=await toBlob(out,"image/png");
          extra=" · PNG diekspor lossless";
        }
        blob=await embedDpi(blob,"image/png",d.dpi);
        if(targetBytes&&blob.size>targetBytes)extra+=" · target ukuran tidak dapat dipaksakan tanpa mengubah format/kualitas";
      }else{
        if(!window.jspdf?.jsPDF)throw Error("Modul PDF belum termuat. Periksa koneksi internet lalu coba lagi.");
        const png=await toBlob(out,"image/png"),data=await blobToDataURL(png);
        const mmW=d.width/d.dpi*25.4,mmH=d.height/d.dpi*25.4;
        const pdf=new window.jspdf.jsPDF({orientation:mmW>=mmH?"landscape":"portrait",unit:"mm",format:[mmW,mmH],compress:true});
        pdf.addImage(data,"PNG",0,0,mmW,mmH,undefined,"NONE");
        blob=pdf.output("blob");extra=" · halaman PDF "+fmt(mmW)+" × "+fmt(mmH)+" mm · gambar dimasukkan tanpa kompresi JPEG tambahan";
      }
      state.resultBlob=blob;
      const ext=format==="image/png"?"png":format==="application/pdf"?"pdf":$("formatSelect").selectedOptions[0].text.toLowerCase();
      state.resultName="photo-resize-"+d.width+"x"+d.height+"."+ext;
      $("resultImage").src=URL.createObjectURL(blob);$("resultEmpty").hidden=true;$("resultView").hidden=false;
      $("resultImage").style.display=format==="application/pdf"?"none":"block";
      $("resultStats").innerHTML="";
      [d.width+" × "+d.height+" px",d.dpi+" DPI (dimensi fisik PDF mengikuti DPI)",bytes(blob.size),ext.toUpperCase()+extra].forEach(t=>{const el=document.createElement("span");el.textContent=t;$("resultStats").append(el)});
      $("downloadBtn").disabled=false;setStatus("Foto berhasil dibuat. Periksa preview dan ukuran file sebelum download.");
    }catch(err){setStatus(err.message||"Terjadi kesalahan saat membuat foto.",true)}
    finally{$("generateBtn").disabled=!state.image}
  }
  function blobToDataURL(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob)})}
  $("generateBtn").addEventListener("click",generate);
  $("downloadBtn").addEventListener("click",()=>{
    if(!state.resultBlob)return;const url=URL.createObjectURL(state.resultBlob),a=document.createElement("a");a.href=url;a.download=state.resultName;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  });
})();