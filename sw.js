/* Service worker dos Gabaritos: guarda o app para funcionar sem internet.
   A versão muda a cada atualização (atualizar.sh), e o cache antigo é descartado. */
const VERSAO="gabaritos-20261208-152108";
const ESSENCIAIS=["./","./index.html","./estilo.css","./manifest.webmanifest","./icone.svg","./icone-180.png","./icone-192.png",
  "./icone-512.png","./icone-mascara-512.png","./js/layout.js","./js/omr.js","./js/pdf.js","./js/fila.js","./js/folhas.js","./js/app.js"];

self.addEventListener("install",e=>{
  e.waitUntil(caches.open(VERSAO).then(c=>c.addAll(ESSENCIAIS)).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VERSAO).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",e=>{
  const r=e.request;
  if(r.method!=="GET"||new URL(r.url).origin!==location.origin) return;
  /* tenta a rede (para receber atualizações) e, sem internet, usa a cópia guardada */
  e.respondWith(fetch(r).then(res=>{
    if(res.ok){const cp=res.clone();caches.open(VERSAO).then(c=>c.put(r,cp));}
    return res;
  }).catch(()=>caches.match(r,{ignoreSearch:true}).then(hit=>hit||caches.match("./index.html"))));
});
