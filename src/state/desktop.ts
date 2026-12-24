/**
 * Band as a desktop app installed from Claude: the install button, the Dock
 * icon, and keeping songs as files in a folder on the computer. Does nothing
 * when the app runs as an ordinary page.
 */
import { capability } from './claude'
import { FOLDER_LABEL, SongFolder, folder, setFolder, type DeskFs, type DeskShell } from './folder'
import { loadLibrary } from './library'
import { adoptFolder } from './projects'
import { ui } from './ui'

type PermState = 'granted' | 'prompt' | 'denied' | 'unavailable'
interface Install {
  state(): Promise<'available' | 'installed' | 'unavailable'>
  request(): Promise<'installed' | 'cancelled' | 'unavailable' | 'failed'>
  open?(): Promise<'opened' | 'cancelled' | 'unavailable' | 'failed'>
}
interface Permissions {
  state(name: 'full-access'): Promise<PermState>
  request(names?: string[]): Promise<Record<string, PermState>>
  manage(): Promise<void>
}
interface Desktop {
  install?: Install
  window?: unknown
  app?: { dock?: { setIcon(pngDataUrl: string): Promise<unknown> } }
  permissions?: Permissions
  fs?: DeskFs
  shell?: DeskShell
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

/** Find out what Claude offers this page: installing it, and, inside the installed app, files. */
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
    // this is the installed app's own window
    ui.set({ install: 'inside' })
    // the answer can be "not known yet" while the app signs in: look again a few times
    for (const wait of [0, 2000, 5000, 12000]) {
      if (wait) await new Promise((r) => window.setTimeout(r, wait))
      if (folder() || (await useFolder(false)) || ui.state.folder !== 'none') break
    }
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
  const failed = 'Claude could not install the app from here. Try “Install as app” in the artifact’s menu.'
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
    } else if (r !== 'cancelled') ui.toast(failed, 6000)
  } catch (err) {
    console.warn(err)
    ui.toast(failed, 6000)
  }
}

/**
 * Keep songs as files in the Band folder. With `ask`, Claude shows its
 * permission dialog if it has not been answered yet: call that from a click.
 * Without it, the folder is used only if permission was already given.
 */
export async function useFolder(ask: boolean): Promise<boolean> {
  const d = desktop
  if (!d?.fs || !d.permissions) return false
  if (folder()) return true
  let st: PermState = 'unavailable'
  try {
    st = await d.permissions.state('full-access')
    if (st === 'prompt' && ask) st = (await d.permissions.request(['full-access']))['full-access'] ?? st
  } catch (err) {
    console.warn(err)
  }
  if (st !== 'granted') {
    ui.set({ folder: st === 'prompt' ? 'ask' : st === 'denied' ? 'denied' : 'none' })
    return false
  }
  try {
    const f = new SongFolder(d.fs, d.shell ?? null)
    await f.open()
    const copied = await adoptFolder(f)
    await loadLibrary()
    ui.set({ folder: 'on' })
    if (ask) ui.toast(copied ? `Your songs are now kept in ${FOLDER_LABEL}. ${copied} copied there.` : `Your songs are now kept in ${FOLDER_LABEL}.`, 6000)
    return true
  } catch (err) {
    console.warn('Could not use the songs folder', err)
    setFolder(null)
    ui.set({ folder: 'error' })
    if (ask) ui.toast('Band could not use its folder. Your songs stay inside the app.', 6000)
    return false
  }
}

/** Open Claude's permission settings for this app. Must be called from a click. */
export async function openPermissions() {
  try {
    await desktop?.permissions?.manage()
    await useFolder(false)
  } catch (err) {
    console.warn(err)
  }
}

/** Show the songs folder in the Finder. */
export function revealFolder() {
  folder()
    ?.reveal()
    .catch((err) => console.warn(err))
}
