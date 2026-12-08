const CACHE='butik-pasta-v13';
const ASSETS=['./','./index.html','./app.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./logo.png'];
const params=new URL(self.location.href).searchParams;
if(params.has('cfg')){
  try{
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js','https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
    const config=JSON.parse(atob(params.get('cfg')));
    firebase.initializeApp(config);
    const messaging=firebase.messaging();
    messaging.onBackgroundMessage(payload=>{
      const title=payload.notification?.title||'Pandispanya hazırlık zamanı!';
      const options={body:payload.notification?.body||'Bugün pandispanyanı hazırlamayı unutma.',icon:'./icon-192.png',badge:'./icon-192.png',tag:payload.data?.orderId?'cake-'+payload.data.orderId:'cake-prep',data:{url:payload.data?.url||'./'}};
      self.registration.showNotification(title,options);
    });
  }catch(error){console.error('Firebase Messaging service worker setup failed',error);}
}
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(Promise.all([caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('butik-pasta-')&&key!==CACHE).map(key=>caches.delete(key)))),self.clients.claim()])));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin)return;
  event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy));}
    return response;
  })));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=new URL(event.notification.data?.url||'./',self.location.origin).href;
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const client of list){if('focus'in client)return client.navigate(target).then(()=>client.focus());}
    return self.clients.openWindow(target);
  }));
});
