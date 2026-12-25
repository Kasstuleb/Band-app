/**
 * Keep the screen on while the app is in front. Playing a keyboard or a guitar
 * means not touching the screen, and a tablet that dims and locks in the
 * middle of a take loses what the keyboard says next.
 *
 * Browsers that can do this let go of it by themselves when the page goes out
 * of sight, so it is asked for again each time the page comes back. Where the
 * browser cannot (the iPhone and iPad app does it itself), nothing happens.
 */
type Sentinel = { released: boolean; release(): Promise<void>; addEventListener(type: 'release', fn: () => void): void }
type WakeLock = { request(type: 'screen'): Promise<Sentinel> }

let lock: Sentinel | null = null
let asking = false

async function ask() {
  const wl = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock
  if (!wl || asking || (lock && !lock.released) || document.hidden) return
  asking = true
  try {
    const got = await wl.request('screen')
    lock = got
    got.addEventListener('release', () => {
      if (lock === got) lock = null
    })
  } catch {
    /* refused (low battery, not allowed here): the screen behaves as the system says */
  } finally {
    asking = false
  }
}

export function keepAwake() {
  void ask()
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void ask()
  })
  // some browsers only grant it after a touch or a key
  window.addEventListener('pointerdown', () => void ask(), true)
  window.addEventListener('keydown', () => void ask(), true)
}
