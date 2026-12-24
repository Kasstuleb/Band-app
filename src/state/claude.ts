/**
 * Band can also run as a Claude artifact. There the page sits in a sandboxed
 * frame: some browser features are missing (service workers, Web MIDI, file
 * downloads started by the page) and the viewer offers "capabilities" in their
 * place. Everything here does nothing when the app runs as an ordinary page.
 */
import { ui } from './ui'

interface Runtime {
  use(name: string): Promise<unknown>
}

export function claudeRuntime(): Runtime | null {
  const c = (window as unknown as { claude?: Runtime }).claude
  return c && typeof c.use === 'function' ? c : null
}

const asked = new Map<string, Promise<unknown>>()

/** A capability of the viewer, or null outside it, when it is not offered, or when it does not answer in time. */
export function capability<T>(name: string, waitMs = 5000): Promise<T | null> {
  const rt = claudeRuntime()
  if (!rt) return Promise.resolve(null)
  let p = asked.get(name)
  if (!p) {
    p = rt.use(name).catch(() => null)
    asked.set(name, p)
  }
  return Promise.race([p as Promise<T | null>, new Promise<null>((r) => window.setTimeout(() => r(null), waitMs))])
}

/** localStorage that never throws: in a sandboxed frame it can be missing. */
export const local = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      /* not available here */
    }
  },
}

// ------------------------------------------------------------------ desktop app

interface Install {
  state(): Promise<'available' | 'installed' | 'unavailable'>
  request(): Promise<'installed' | 'cancelled' | 'unavailable' | 'failed'>
  open?(): Promise<'opened' | 'cancelled' | 'unavailable' | 'failed'>
}
interface Desktop {
  install?: Install
  window?: unknown
  app?: { dock?: { setIcon(pngDataUrl: string): Promise<unknown> } }
}

let desktop: Desktop | null = null

/** The app icon as a PNG data URL, with the margin Dock icons have. */
function dockIcon(): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = c.height = 256
      const g = c.getContext('2d')
      if (!g) return reject(new Error('no canvas'))
      g.drawImage(img, 22, 22, 212, 212)
      resolve(c.toDataURL('image/png'))
    }
    img.onerror = () => reject(new Error('icon did not load'))
    img.src = new URL('./icon-512.png', document.baseURI).href
  })
}

/** Find out whether Claude can install this page as a desktop app, and give that app its icon. */
export async function initDesktop() {
  const d = await capability<Desktop>('desktop', 70000)
  if (!d) return
  desktop = d
  if (d.app?.dock) {
    dockIcon()
      .then((url) => d.app!.dock!.setIcon(url))
      .catch((err) => console.warn('Could not set the app icon', err))
  }
  if (d.window) {
    // this is the installed app's own window: nothing to offer
    ui.set({ install: 'inside' })
    return
  }
  try {
    const st = await d.install?.state()
    ui.set({ install: st === 'available' || st === 'installed' ? st : 'none' })
  } catch {
    /* leave the button hidden */
  }
}

/** Ask Claude to install Band as a desktop app. Must be called from a click. */
export async function installApp() {
  const inst = desktop?.install
  if (!inst) return
  try {
    if (ui.state.install === 'installed') {
      if (inst.open) await inst.open()
      else ui.toast('Band is already installed. Open it from your Dock or Launchpad.', 5000)
      return
    }
    const r = await inst.request()
    if (r === 'installed') {
      ui.set({ install: 'installed' })
      ui.toast('Band is being installed as an app. It will appear in your Dock.', 6000)
    } else if (r !== 'cancelled') ui.toast('Claude could not install the app from here. Try “Install as app” in the artifact’s menu.', 6000)
  } catch (err) {
    console.warn(err)
    ui.toast('Claude could not install the app from here. Try “Install as app” in the artifact’s menu.', 6000)
  }
}
