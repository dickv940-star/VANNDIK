self.addEventListener('push', event => {
  let data={};
  try { data=event.data ? event.data.json() : {}; } catch {}
  const title=data.title || 'VANNDIK';
  const options={
    body:data.body || 'Ada informasi terbaru dari VANNDIK.',
    icon:data.icon || '/logo-192.png',
    badge:data.badge || '/favicon.svg',
    tag:data.tag || 'vanndik-news',
    renotify:false,
    data:{url:data.url || '/berita/'}
  };
  event.waitUntil(self.registration.showNotification(title,options));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target=new URL(event.notification.data?.url || '/berita/',self.location.origin).href;
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of clients){
      if(client.url===target && 'focus' in client) return client.focus();
    }
    if(self.clients.openWindow) return self.clients.openWindow(target);
  })());
});
