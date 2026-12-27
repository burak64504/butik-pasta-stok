const CACHE='butik-pasta-v30';
const ASSETS=['./','./index.html','./app.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./logo.png'];
function openInbox(){return new Promise((res,rej)=>{const r=indexedDB.open('butik-inbox',1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('orders'))r.result.createObjectStore('orders',{keyPath:'id'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function inboxPut(id,order){try{const db=await openInbox();await new Promise((res,rej)=>{const tx=db.transaction('orders','readwrite');tx.objectStore('orders').put({id:String(id),order});tx.oncomplete=res;tx.onerror=()=>rej(tx.error)});db.close()}catch(e){}}
const params=new URL(self.location.href).searchParams;
if(params.has('cfg')){
  try{
    importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js','https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
    const config=JSON.parse(atob(params.get('cfg')));
    firebase.initializeApp(config);
    const messaging=firebase.messaging();
    // Sunucu yalnızca "data" mesajı gönderir; bildirimi burada tek sefer gösteririz (çift bildirim olmaz).
    messaging.onBackgroundMessage(payload=>{
      const d=payload.data||{};
      const saveInbox=d.order?(()=>{try{return inboxPut(d.orderId,JSON.parse(d.order))}catch(e){return Promise.resolve()}})():Promise.resolve();
      const title=d.title||(payload.notification&&payload.notification.title)||'🎂 Pandispanya günü!';
      const body=d.body||(payload.notification&&payload.notification.body)||'Bugün pandispanyanı hazırlamayı unutma.';
      return saveInbox.then(()=>self.registration.showNotification(title,{body,icon:'./icon-192.png',badge:'./icon-192.png',tag:d.tag||(d.orderId?'cake-'+d.orderId:'cake-prep'),data:{url:d.url||'./?tab=orders'}}));
    });
  }catch(error){console.error('Firebase Messaging service worker setup failed',error);}
}
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(Promise.all([caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('butik-pasta-')&&key!==CACHE).map(key=>caches.delete(key)))),self.clients.claim()])));
// HTML/JS/CSS: önce ağ (güncelleme hemen görünür), ağ yavaş/yoksa önbellek. Görseller: önce önbellek.
function networkFirst(req){
  return new Promise(resolve=>{
    let settled=false;
    const fromCache=()=>caches.match(req,{ignoreSearch:true}).then(c=>{if(c&&!settled){settled=true;resolve(c);return true}return false});
    const timer=setTimeout(fromCache,1200);
    fetch(new Request(req.url,{cache:'no-cache'})).then(res=>{
      clearTimeout(timer);
      if(res&&res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy));}
      if(!settled){settled=true;resolve(res);}
    }).catch(()=>{clearTimeout(timer);fromCache().then(ok=>{if(!ok&&!settled){settled=true;resolve(Response.error());}});});
  });
}
// Uygulama kabuğu (ana sayfa ve ana JS) varsa önce önbellekten anında açılır.
function cacheFirstRefresh(req){
  return caches.match(req,{ignoreSearch:true}).then(cached=>{
    const refresh=fetch(new Request(req.url,{cache:'no-cache'})).then(res=>{
      if(res&&res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy));}
      return res;
    }).catch(()=>null);
    if(cached){refresh.catch(()=>{});return cached;}
    return refresh.then(res=>res||Response.error());
  });
}
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET')return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin)return;
  if(req.mode==='navigate'){
    event.respondWith(cacheFirstRefresh(req));
    return;
  }
  // Ana JavaScript dosyası daima önce ağdan alınır; eski bozuk JS önbelleği uygulamayı kilitlemesin.
  if(url.pathname.endsWith('/app.js')){
    event.respondWith(networkFirst(req));
    return;
  }
  if(/\.(png|webp|jpe?g|svg|ico|woff2?)$/i.test(url.pathname)){
    event.respondWith(caches.match(req).then(cached=>cached||fetch(req).then(res=>{if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy));}return res;})));
    return;
  }
  event.respondWith(networkFirst(req));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=new URL((event.notification.data&&event.notification.data.url)||'./',self.registration.scope).href;
  event.waitUntil((async()=>{
    try{await self.registration.clearAppBadge()}catch(e){}
    const list=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of list){
      client.postMessage({type:'CLEAR_APP_BADGE'});
      if('focus' in client)return client.navigate(target).then(()=>client.focus()).catch(()=>client.focus());
    }
    return self.clients.openWindow(target);
  })());
});
