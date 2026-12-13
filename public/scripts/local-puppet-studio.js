(() => {
'use strict';
const $=id=>document.getElementById(id);
const S={images:[null,null],url:'',busy:false,stop:false};
function status(t,ok=false){const e=$('puppetStatus');if(e){e.className='status'+(ok?' good':'');e.textContent=t}}
function mount(){
 if($('localPuppetStudio'))return;
 const anchor=document.querySelector('.flow-studio');if(!anchor)return;
 const p=document.createElement('section');p.className='panel wide';p.id='localPuppetStudio';
 p.innerHTML=[
 '<h2>Flow Studio 2D · Local Character Puppet</h2>',
 '<p class="muted">Mode lokal tanpa API dan tanpa kuota cloud. Unggah dua gambar karakter PNG/WebP transparan, masukkan dialog bergantian, lalu render animasi cutout: karakter bergerak, condong, dan mulut membuka saat mendapat giliran bicara.</p>',
 '<div class="status warn">Batasan: ini animasi puppet 2D dari gambar karakter, bukan AI yang menggambar ulang gerakan atau mengubah pose secara fotorealistis. Untuk gerakan tangan/kaki terpisah, karakter perlu aset berlapis yang akan ditambahkan pada tahap lanjutan.</div>',
 '<div class="scene-grid">',
 '<div class="scene"><b>Karakter A · kiri</b><label class="field">Gambar PNG/WebP transparan<input id="puppetImageA" type="file" accept="image/png,image/webp"></label><div class="scene-preview" id="puppetPreviewA">Belum ada gambar A</div><label class="field">Posisi mulut horizontal<input id="puppetMouthAX" type="range" min="10" max="90" value="50"></label><label class="field">Posisi mulut vertikal<input id="puppetMouthAY" type="range" min="10" max="90" value="48"></label></div>',
 '<div class="scene"><b>Karakter B · kanan</b><label class="field">Gambar PNG/WebP transparan<input id="puppetImageB" type="file" accept="image/png,image/webp"></label><div class="scene-preview" id="puppetPreviewB">Belum ada gambar B</div><label class="field">Posisi mulut horizontal<input id="puppetMouthBX" type="range" min="10" max="90" value="50"></label><label class="field">Posisi mulut vertikal<input id="puppetMouthBY" type="range" min="10" max="90" value="48"></label></div>',
 '</div>',
 '<label class="field">Dialog · satu kalimat per baris, bergantian A lalu B<textarea id="puppetDialogue" style="min-height:125px" placeholder="Rusa: Halo, Monyet! Apa kabar?&#10;Monyet: Aku baik! Aku membawa hadiah.&#10;Rusa: Wah, terima kasih!"></textarea></label>',
 '<div class="flow-controls"><label class="field">Durasi<select id="puppetDuration"><option value="8">8 detik</option><option value="15" selected>15 detik</option><option value="30">30 detik</option></select></label><label class="field">Rasio<select id="puppetRatio"><option value="9:16">Vertikal 9:16</option><option value="16:9">Horizontal 16:9</option><option value="1:1">Kotak 1:1</option></select></label><label class="field">Resolusi<select id="puppetResolution"><option value="720">720p · ringan</option><option value="1080">1080p</option></select></label><label class="field">Latar<select id="puppetBackground"><option value="forest">Hutan ceria</option><option value="sunset">Senja hangat</option><option value="studio">Studio polos</option></select></label></div>',
 '<label class="field">Musik / audio latar opsional<input id="puppetAudio" type="file" accept="audio/*"></label>',
 '<div class="actions"><button class="btn primary" id="puppetGenerate">▶ Buat animasi percakapan</button><button class="btn" id="puppetStop" disabled>Hentikan</button></div>',
 '<div class="status" id="puppetStatus">Unggah dua gambar karakter dan isi dialog.</div><div class="flow-progress"><i id="puppetProgress"></i></div>',
 '<div class="flow-output hidden" id="puppetOutput"><b>Preview animasi karakter</b><video id="puppetVideo" class="flow-video" controls playsinline></video><div class="actions"><button class="btn primary" id="puppetDownload">↓ Unduh WebM</button></div></div>'
 ].join('');
 anchor.insertAdjacentElement('afterend',p);
 ['A','B'].forEach((k,i)=>$('puppetImage'+k).addEventListener('change',e=>loadImage(i,e.target.files&&e.target.files[0])));
 $('puppetGenerate').onclick=generate;$('puppetStop').onclick=()=>S.stop=true;$('puppetDownload').onclick=download;
}
function loadImage(i,file){
 if(!file)return;if(!['image/png','image/webp'].includes(file.type)){status('Gunakan PNG/WebP. Transparansi disarankan.');return}
 const url=URL.createObjectURL(file),im=new Image();
 im.onload=()=>{if(S.images[i])URL.revokeObjectURL(S.images[i].url);S.images[i]={im,url};const box=$('puppetPreview'+(i?'B':'A'));box.innerHTML='';const el=document.createElement('img');el.src=url;el.style.maxWidth='100%';el.style.maxHeight='180px';el.style.objectFit='contain';box.append(el);status('Karakter '+(i?'B':'A')+' siap.')};
 im.onerror=()=>{URL.revokeObjectURL(url);status('Gambar gagal dibaca.')};im.src=url;
}
function background(ctx,w,h,kind){
 const colors=kind==='sunset'?['#f7b267','#f4845f','#6d597a']:kind==='studio'?['#dbeafe','#94a3b8','#64748b']:['#8bd3a8','#4f9d69','#174c4f'];
 const g=ctx.createLinearGradient(0,0,0,h);g.addColorStop(0,colors[0]);g.addColorStop(.6,colors[1]);g.addColorStop(1,colors[2]);ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
 if(kind==='forest'){ctx.fillStyle='rgba(10,55,43,.25)';for(let i=0;i<9;i++){ctx.beginPath();ctx.arc(i*w/8,h*.28,w*.07,0,Math.PI*2);ctx.fill()}}
 if(kind==='sunset'){ctx.fillStyle='rgba(255,244,200,.55)';ctx.beginPath();ctx.arc(w*.78,h*.2,w*.09,0,Math.PI*2);ctx.fill()}
}
function character(ctx,n,w,h,t,speaking,ratio){
 const c=S.images[n],im=c.im,vertical=ratio==='9:16',targetH=h*(vertical?.43:.64),targetW=w*.36,scale=Math.min(targetH/im.height,targetW/im.width),dw=im.width*scale,dh=im.height*scale;
 const x=n===0?w*(vertical?.29:.31):w*(vertical?.71:.69),y=h*.79,phase=t*2.2+(n?Math.PI:0),bob=Math.sin(phase)*(speaking?h*.009:h*.004),lean=Math.sin(phase*.65)*(speaking?.055:.018);
 ctx.save();ctx.translate(x,y+bob);ctx.rotate(lean*(n?-1:1));ctx.drawImage(im,-dw/2,-dh,dw,dh);
 if(speaking){const suffix=n?'B':'A',mx=+$('puppetMouth'+suffix+'X').value/100,my=+$('puppetMouth'+suffix+'Y').value/100;ctx.fillStyle='#35131c';ctx.beginPath();ctx.ellipse(-dw/2+dw*mx,-dh+dh*my,Math.max(7,dw*.055),Math.max(4,dh*(.012+.012*(.5+.5*Math.sin(t*22)))),0,0,Math.PI*2);ctx.fill()}
 ctx.restore();return {x,y:y-dh*.78};
}
function bubble(ctx,text,who,w,h,ratio){
 const maxW=w*.58;ctx.save();ctx.font='600 '+Math.max(18,Math.round(w*.027))+'px system-ui';const words=text.split(/\s+/),lines=[];let line='';
 for(const word of words){const test=line?line+' '+word:word;if(ctx.measureText(test).width>maxW*.88&&line){lines.push(line);line=word}else line=test}if(line)lines.push(line);
 const shown=lines.slice(0,3),lh=Math.max(24,w*.034),bw=Math.min(maxW,Math.max(...shown.map(x=>ctx.measureText(x).width))+w*.06),bh=shown.length*lh+w*.045,x=who===0?w*.04:w-bw-w*.04,y=h*.045;
 ctx.fillStyle='rgba(255,255,255,.96)';ctx.beginPath();ctx.roundRect(x,y,bw,bh,Math.max(12,w*.018));ctx.fill();ctx.fillStyle='#172033';ctx.textAlign='center';ctx.textBaseline='middle';shown.forEach((s,i)=>ctx.fillText(s,x+bw/2,y+w*.022+lh*(i+.5),bw*.9));ctx.restore();
}
async function generate(){
 if(S.busy)return;if(!S.images[0]||!S.images[1]){status('Unggah gambar karakter A dan B terlebih dahulu.');return}
 const lines=$('puppetDialogue').value.split(/\n+/).map(x=>x.trim()).filter(Boolean);if(!lines.length){status('Isi minimal satu baris dialog. Baris bergantian A lalu B.');return}
 if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream){status('Gunakan Chrome/Edge terbaru.');return}
 const dur=+$('puppetDuration').value,ratio=$('puppetRatio').value,res=+$('puppetResolution').value,[rw,rh]=ratio.split(':').map(Number);let w,h;
 if(rw>rh){w=res===1080?1920:1280;h=Math.round(w*rh/rw)}else if(rw===rh){w=res===1080?1080:720;h=w}else{h=res===1080?1920:1280;w=Math.round(h*rw/rh)}
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d');let stream=canvas.captureStream(24),audio=null,audioUrl='';
 const mime=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));if(!mime){stream.getTracks().forEach(t=>t.stop());status('WebM tidak didukung browser.');return}
 const chunks=[],rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:res===1080?5000000:2800000});rec.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data)};const done=new Promise(resolve=>rec.onstop=()=>resolve(new Blob(chunks,{type:mime})));
 const af=$('puppetAudio').files&&$('puppetAudio').files[0];if(af){audioUrl=URL.createObjectURL(af);audio=new Audio(audioUrl);audio.loop=true;const as=audio.captureStream&&audio.captureStream();if(as)as.getAudioTracks().forEach(t=>stream.addTrack(t))}
 S.busy=true;S.stop=false;$('puppetGenerate').disabled=true;$('puppetStop').disabled=false;$('puppetOutput').classList.add('hidden');$('puppetProgress').style.width='0%';const fps=24,total=dur*fps,kind=$('puppetBackground').value;
 try{rec.start(500);if(audio)try{await audio.play()}catch{};status('Membuat animasi lokal… jangan tutup tab.');for(let f=0;f<total;f++){if(S.stop)break;const t=f/fps,turn=Math.min(lines.length-1,Math.floor(t/(dur/lines.length))),speaker=turn%2;background(ctx,w,h,kind);character(ctx,0,w,h,t,speaker===0,ratio);character(ctx,1,w,h,t,speaker===1,ratio);bubble(ctx,lines[turn],speaker,w,h,ratio);ctx.fillStyle='rgba(255,255,255,.9)';ctx.font='700 '+Math.max(16,Math.round(w*.022))+'px system-ui';ctx.textAlign='center';ctx.fillText(speaker===0?'KARAKTER A':'KARAKTER B',speaker===0?w*.29:w*.71,h*.92);await new Promise(r=>setTimeout(r,1000/fps));if(f%12===0){$('puppetProgress').style.width=Math.round((f+1)/total*100)+'%';status('Render '+Math.round((f+1)/total*100)+'% · dialog '+(turn+1)+'/'+lines.length)}}
 if(rec.state==='recording')rec.stop();const blob=await done;if(S.stop)throw Error('Render dihentikan.');if(!blob.size)throw Error('Hasil video kosong.');if(S.url)URL.revokeObjectURL(S.url);S.url=URL.createObjectURL(blob);$('puppetVideo').src=S.url;$('puppetOutput').classList.remove('hidden');$('puppetProgress').style.width='100%';status('Selesai · '+dur+' detik · '+(blob.size/1048576).toFixed(1)+' MB. Preview dan download siap.',true)
 }catch(e){if(rec.state==='recording')rec.stop();status('Render gagal: '+e.message)}finally{stream.getTracks().forEach(t=>t.stop());if(audio){audio.pause();URL.revokeObjectURL(audioUrl)}S.busy=false;$('puppetGenerate').disabled=false;$('puppetStop').disabled=true}
}
function download(){if(!S.url)return;const a=document.createElement('a');a.href=S.url;a.download='vanndik-local-character-animation.webm';document.body.append(a);a.click();a.remove()}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
window.addEventListener('beforeunload',()=>{S.images.forEach(x=>{if(x)URL.revokeObjectURL(x.url)});if(S.url)URL.revokeObjectURL(S.url)});
})();