// Service Worker：アプリのファイルを端末に保存し、オフラインでも使えるようにする。
// 方式：保存済みのファイルをすぐに返しつつ、裏で最新版を取得して保存し直す（stale-while-revalidate）。
// そのため、問題やアプリを更新すると、次に開いたときに反映される。
// ファイル構成を変えたときは CACHE の番号を上げること。
const CACHE = "fe-quiz-v2";
const FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./questions.js",
  "./dm_questions.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const update = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      if (cached) {
        e.waitUntil(update);
        return cached;
      }
      return update;
    })
  );
});
