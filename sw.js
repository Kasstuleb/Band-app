/* Band service worker — generated values are injected at build time. */
const VERSION = 'b1434ebf5e87'
const ASSETS = ["./","assets/archivo-extra-wght-normal-BhYUrRG6.woff2","assets/archivo-latin-ext-wght-normal-Ctz4VS1N.woff2","assets/archivo-latin-wght-normal-Ci2f7vxl.woff2","assets/archivo-vietnamese-wght-normal-Dijjbhmk.woff2","assets/bundler-DCTUNOMJ.js","assets/carpet-Cjr6VCPI.webp","assets/dm-mono-latin-400-normal-A7beCE65.woff2","assets/dm-mono-latin-500-normal-Cgl45xUh.woff2","assets/grain-tzQ7V2Uu.png","assets/hat-7vJTyYGz.webp","assets/index-DNPy72JH.css","assets/index-FDNrG4dV.js","assets/inter-cyrillic-ext-wght-normal-BG0jYTdU.woff2","assets/inter-cyrillic-wght-normal-D0yUc97B.woff2","assets/inter-extra-wght-normal-CwWlnjR_.woff2","assets/inter-greek-ext-wght-normal-C3crNfvN.woff2","assets/inter-greek-wght-normal-BtSaepdR.woff2","assets/inter-latin-ext-wght-normal-DZcvxkTI.woff2","assets/inter-latin-wght-normal-CPo4TwZS.woff2","assets/inter-vietnamese-wght-normal-DKY3fCyw.woff2","assets/render.worker-C25euIvS.js","assets/stretch.worker-DfwZhiTv.js","assets/thumb-dDLI4i-v.webp","assets/worklet-CLkaR4M2.js","icon-180.png","icon-192.png","icon-512.png","icon-maskable-512.png","icon.svg","kits/CREDITS.txt","kits/brush-crash.wav","kits/brush-edge.wav","kits/brush-hat-foot.wav","kits/brush-hat-open.wav","kits/brush-hat.wav","kits/brush-kick.wav","kits/brush-ride.wav","kits/brush-snare.wav","kits/brush-swirl.wav","kits/brush-tom-floor.wav","kits/brush-tom-high.wav","kits/brush-tom-mid.wav","kits/clap-group.wav","kits/clap-hands.wav","kits/cowbell.wav","kits/crash-16.wav","kits/crash-17.wav","kits/hat-closed.wav","kits/hat-open.wav","kits/hat-tight.wav","kits/hush-edge.wav","kits/hush-hat-open.wav","kits/hush-hat.wav","kits/hush-kick.wav","kits/hush-ride.wav","kits/hush-snare.wav","kits/hush-tom-floor.wav","kits/hush-tom-high.wav","kits/hush-tom-mid.wav","kits/jingles.wav","kits/kick-20.wav","kits/kick-24.wav","kits/ride-22.wav","kits/rim-timbale.wav","kits/snare-12.wav","kits/snare-pearl.wav","kits/tom-14.wav","kits/tom-15.wav","kits/tom-18.wav","kits/tom-22.wav","manifest.webmanifest","sounds/soft-strings.wav"]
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
