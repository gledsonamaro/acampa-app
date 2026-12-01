// Service worker: o app abre sem internet (casca em cache) e leituras recentes continuam disponíveis.
const V = 'acampa-v2';
const SHELL = ['/painel', '/editor', '/index.html', '/app.js', '/style.css', '/manifest.json', '/icon.svg', '/portal.html', '/portal.js', '/consulta.html', '/reembolso.html'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname === '/api/stream' || u.pathname.startsWith('/webhook')) return;
  const api = u.pathname.startsWith('/api/') || u.pathname.startsWith('/files/');
  // API: rede primeiro, cache como reserva. Casca: cache primeiro, atualiza em segundo plano.
  e.respondWith((async () => {
    const c = await caches.open(V);
    if (api) {
      try { const res = await fetch(r); if (res.ok && !u.pathname.startsWith('/api/portal')) c.put(r, res.clone()); return res; }
      catch { const hit = await c.match(r); return hit || new Response(JSON.stringify({ erro: 'Sem conexão e sem cópia local' }), { status: 503, headers: { 'content-type': 'application/json' } }); }
    }
    const hit = await c.match(r, { ignoreSearch: true }) || (u.pathname.startsWith('/p/') && await c.match('/portal.html'));
    const net = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || (await c.match('/index.html'));
  })());
});
