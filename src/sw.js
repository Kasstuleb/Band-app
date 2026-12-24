/* Band service worker — generated values are injected at build time. */
const VERSION = '__VERSION__'
const ASSETS = __ASSETS__
const CACHE = 'band-' + VERSION

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('band-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  const scope = new URL(self.registration.scope)
  if (!url.pathname.startsWith(scope.pathname)) return
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // The app shell answers every navigation inside the scope.
      const key = req.mode === 'navigate' ? scope.href : req
      const hit = await cache.match(key, { ignoreSearch: true })
      if (hit) return hit
      try {
        return await fetch(req)
      } catch (err) {
        const shell = await cache.match(scope.href)
        if (shell && req.mode === 'navigate') return shell
        throw err
      }
    }),
  )
})
