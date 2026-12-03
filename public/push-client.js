(() => {
  const button=document.getElementById('vanndikPushButton');
  if(!button || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const b64ToBytes=value=>{
    const padding='='.repeat((4-value.length%4)%4);
    const raw=atob((value+padding).replace(/-/g,'+').replace(/_/g,'/'));
    return Uint8Array.from(raw,c=>c.charCodeAt(0));
  };
  const set=(label,disabled=false)=>{button.textContent=label;button.disabled=disabled;};
  button.addEventListener('click',async()=>{
    set('Mengaktifkan…',true);
    try{
      const config=await fetch('/api/push/config',{cache:'no-store'}).then(r=>r.json());
      if(!config.publicKey) throw new Error('Notifikasi belum dikonfigurasi oleh admin.');
      const permission=await Notification.requestPermission();
      if(permission!=='granted') throw new Error('Izin notifikasi belum diberikan.');
      const registration=await navigator.serviceWorker.register('/push-sw.js',{scope:'/'});
      let subscription=await registration.pushManager.getSubscription();
      if(!subscription) subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64ToBytes(config.publicKey)});
      const response=await fetch('/api/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({subscription:subscription.toJSON(),categories:['all']})});
      if(!response.ok) throw new Error((await response.json()).error||'Gagal berlangganan.');
      set('✓ Notifikasi aktif');
      button.classList.add('is-active');
    }catch(error){
      set('Aktifkan Notifikasi');
      button.title=error.message||'Notifikasi belum dapat diaktifkan';
      alert(error.message||'Notifikasi belum dapat diaktifkan.');
    }finally{button.disabled=false;}
  });
  navigator.serviceWorker.register('/push-sw.js',{scope:'/'}).catch(()=>{});
})();
