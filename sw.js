const V='mon-annee-2027-v207';
const CORE=['./','index.html','manifest.json','icons/icon-192.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:'reload'})))));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))));self.clients.claim()});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;if(u.pathname.endsWith('.mp4')||e.request.headers.has('range'))return;
 if(e.request.mode==='navigate'||u.pathname.endsWith('.html')){const net=fetch(new Request(e.request.url,{cache:'no-cache',credentials:'same-origin'})).then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(x=>x.put(e.request,c))}return r});const cached=()=>caches.match(e.request).then(r=>r||caches.match('index.html'));
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('index.html')).then(hit=>{if(hit){e.waitUntil(net.catch(()=>{}));return hit}return new Promise(res=>{let done=false;const t=setTimeout(()=>cached().then(r=>{if(r&&!done){done=true;res(r)}}),3500);net.then(r=>{if(!done){done=true;clearTimeout(t);res(r)}}).catch(()=>cached().then(r=>{if(!done){done=true;clearTimeout(t);res(r||Response.error())}}))})}));return}
 e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(x=>x.put(e.request,c))}return res})))});
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(x){d={t:'Lumiii',b:e.data?e.data.text():''}}
 e.waitUntil(self.registration.showNotification(d.t||'Lumiii',{body:d.b||'',icon:'icons/icon-192.png',badge:'icons/icon-192.png',tag:d.tag||undefined,data:{u:d.u||'./'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=new URL((e.notification.data&&e.notification.data.u)||'./',self.registration.scope).href;
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{const c=cs[0];if(c){return c.focus().then(w=>{try{return(w||c).navigate(u)}catch(x){}})}return self.clients.openWindow(u)}))});
