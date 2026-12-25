/** Saving and picking files without a backend. */
import { zipSync } from 'fflate'
import { capability, claudeRuntime } from './claude'
import { FOLDER_LABEL, folder } from './folder'
import { ui } from './ui'

interface Downloads {
  save(r: { filename: string; data: Blob }): Promise<{ status: string }>
}

/** File types the Claude viewer lets a page save. Anything else goes out inside a zip. */
const VIEWER_SAVES = new Set(['json', 'zip', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'pdf', 'mp3', 'm4a', 'mp4', 'webm', 'html'])

/** What a file will be called when the viewer saves it: `.musi` songs and unknown types become zips. */
export function viewerFileName(name: string): { name: string; wrap: boolean } {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'musi' || ext === 'band') return { name: name + '.zip', wrap: false } // a song file is a zip already
  if (VIEWER_SAVES.has(ext)) return { name, wrap: false }
  return { name: name + '.zip', wrap: true }
}

/**
 * Hand a file to the person. In a browser this is an ordinary download. Inside
 * the Claude viewer the page may not download, so the viewer's own save is
 * used; it asks first and may be declined. In the installed app with a songs
 * folder the file is written there. Resolves true when the file was handed
 * over; inside Claude this function also says so on screen.
 */
export async function saveFile(data: Blob, name: string): Promise<boolean> {
  const f = folder()
  if (f) {
    // the installed app with a folder: a plain file there, whatever its type
    try {
      const path = await f.exportFile(name, data)
      ui.toast(`Saved in ${FOLDER_LABEL} ▸ Exports`, 5000)
      void f.reveal(path).catch(() => {})
      return true
    } catch (err) {
      console.warn('Could not write the export into the folder', err)
    }
  }
  if (claudeRuntime()) {
    const dl = await capability<Downloads>('downloads')
    if (dl) {
      try {
        const out = viewerFileName(name)
        const body = out.wrap ? new Blob([zipSync({ [name]: new Uint8Array(await data.arrayBuffer()) }, { level: 0 }) as Uint8Array<ArrayBuffer>]) : data
        await dl.save({ filename: out.name, data: body })
        ui.toast(`Saved ${out.name}`)
        return true
      } catch (err) {
        const code = (err as { code?: string } | null)?.code
        if (code !== 'declined') {
          console.warn('Save failed', err)
          ui.toast(code === 'rate_limited' ? 'Another save is still open. Answer it, then try again.' : 'The file could not be saved from here.', 5000)
        }
        return false
      }
    }
  }
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  window.setTimeout(() => {
    a.remove()
    URL.revokeObjectURL(url)
  }, 4000)
  return true
}

export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = accept
    inp.multiple = multiple
    inp.style.display = 'none'
    document.body.appendChild(inp)
    inp.onchange = () => {
      resolve(inp.files ? [...inp.files] : [])
      inp.remove()
    }
    inp.addEventListener('cancel', () => {
      resolve([])
      inp.remove()
    })
    inp.click()
  })
}

export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'song'
