const V="hs-v146",SHELL=["./","index.html","app.js","manifest.webmanifest","icon-180.png","icon-upnote.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:"reload"})))).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);
 if(e.request.method!=="GET")return;
 if(u.origin===location.origin||u.hostname==="cdnjs.cloudflare.com"){
  /* 保存済みのコピーで先に起動し、新しい版は裏で取って次回に回す（電波が弱くても起動が遅れない） */
  e.respondWith(caches.match(e.request).then(hit=>{
   const net=fetch(e.request,{cache:"no-cache"}).then(async r=>{if(r.ok){const cp=r.clone();caches.open(V).then(c=>c.put(e.request,cp));if(hit&&/app\.js$/.test(u.pathname)){try{const a=await hit.clone().text(),b=await r.clone().text();if(a!==b)(await self.clients.matchAll()).forEach(c=>c.postMessage("newver"))}catch(x){}}}return r});
   if(hit){e.waitUntil(net.catch(()=>{}));return hit}
   return net}))}});
