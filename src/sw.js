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
      .then((keys) => {
        // The version before stays for one more round: a page that is still open on it loads parts of itself as it needs them.
        const old = keys.filter((k) => k.startsWith('band-') && k !== CACHE)
        return Promise.all(old.slice(0, -1).map((k) => caches.delete(k)))
      })
      .then(() => self.clients.claim()),
  )
})

/** A file of the version before, for a page that was open when this one arrived. The server no longer has it. */
async function before(req) {
  for (const k of await caches.keys()) {
    if (!k.startsWith('band-') || k === CACHE) continue
    const hit = await (await caches.open(k)).match(req, { ignoreSearch: true })
    if (hit) return hit
  }
}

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
        const res = await fetch(req)
        return res.ok ? res : ((await before(req)) ?? res)
      } catch (err) {
        const old = await before(req)
        if (old) return old
        const shell = await cache.match(scope.href)
        if (shell && req.mode === 'navigate') return shell
        throw err
      }
    }),
  )
})
