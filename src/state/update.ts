// Keeping an installed copy of Band up to date. The service worker fetches a new build by itself whenever the app is
// opened online; this notices when one has arrived, says so, and applies it.
import { host } from '../audio/host'
import { flushSave } from './projects'
import { ui } from './ui'

let reg: ServiceWorkerRegistration | null = null
let lastCheck = 0

export type UpdateAnswer = 'ready' | 'latest' | 'offline' | 'none'

export function watchUpdates(r: ServiceWorkerRegistration) {
  reg = r
  lastCheck = Date.now()
  r.addEventListener('updatefound', () => {
    const sw = r.installing
    // with no worker in charge yet this is the first install, which is not news
    const update = !!navigator.serviceWorker.controller
    sw?.addEventListener('statechange', () => {
      if (sw.state === 'activated' && update) ui.set({ update: true })
    })
  })
  // An app left open for days, or brought back to the front on an iPad, never reloads by itself: look again then.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 30 * 60_000) void checkForUpdate()
  })
}

/** Ask the server for a newer build. 'none': this copy is not an installed one (first visit, or inside Claude). */
export async function checkForUpdate(): Promise<UpdateAnswer> {
  if (!reg) return 'none'
  lastCheck = Date.now()
  try {
    await reg.update()
  } catch {
    return 'offline'
  }
  if (ui.state.update) return 'ready'
  const next = reg.installing || reg.waiting
  if (!next) return 'latest'
  await new Promise<void>((done) => {
    const t = window.setTimeout(done, 30_000)
    next.addEventListener('statechange', () => {
      if (next.state === 'activated' || next.state === 'redundant') {
        clearTimeout(t)
        done()
      }
    })
  })
  return ui.state.update ? 'ready' : 'latest'
}

/** Save the song, then load the new build. */
export async function applyUpdate() {
  host.stop()
  // a song that could not be saved would be gone with the reload; that it could not has been said
  if (await flushSave()) location.reload()
}
