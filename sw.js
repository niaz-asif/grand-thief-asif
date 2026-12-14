// Grand Thief Asif: keeps the game on the phone so it opens offline. Playing with friends still needs the internet.
const VER='202612140201',CACHE='gta-'+VER;
const CORE=['./','index.html','three-bundle.js?v='+VER,'p2p.js?v='+VER,'manifest.webmanifest','thumb.png','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('gta-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
  const same=u.origin===location.origin,fonts=/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);if(!same&&!fonts)return;
  // the page itself and the voice list: newest from the internet first, the saved copy when offline
  if(r.mode==='navigate'||(same&&/\/voices\//.test(u.pathname))){e.respondWith(fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(CACHE).then(c=>c.put(r.mode==='navigate'?'index.html':r,cp))}return res}).catch(()=>caches.match(r.mode==='navigate'?'index.html':r,{ignoreSearch:r.mode==='navigate'}).then(m=>m||caches.match('./'))));return}
  // versioned game files and fonts: the saved copy first, so it starts fast and offline
  e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{if(res.ok||res.type==='opaque'){const cp=res.clone();caches.open(CACHE).then(c=>c.put(r,cp))}return res})))});
