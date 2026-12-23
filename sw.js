// オフラインでも開けるように、アプリの部品を端末に保存する
const CACHE = 'prefpuzzle-v20';
const FILES = ['./', 'index.html', 'app.js', 'core.js', 'achievements.js', 'worker.js', 'prefs.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'og.png', 'team.js', 'config.js', 'supabase.js', 'news.json', 'tutorial.js', 'tutorial.json', 'myroutes.js', 'builder.js', 'i18n.js', 'lang_en.js', 'welcome.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // まずネットから最新を取り、つながらないときは保存した部品を使う
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(cc => cc.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
