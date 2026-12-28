import { beforeEach, describe, expect, it, vi } from 'vitest'
import swSource from '../src/sw.js?raw'

/**
 * Storage as it behaves on a bad day: full, or closed by the system while the app was in the background. Small
 * stand-ins for the browser's two stores, that can be told to fail the way the real ones do.
 */
class Disk {
  files = new Map<string, Blob>()
  full = false
  dir = {
    getFileHandle: async (id: string, o?: { create?: boolean }) => {
      if (!this.files.has(id)) {
        if (!o?.create) throw new Error('NotFoundError')
        // the file is there, and empty, before anything is written into it
        this.files.set(id, new Blob([]))
      }
      return {
        getFile: async () => this.files.get(id)!,
        createWritable: async () => {
          let got: Blob | null = null
          return {
            write: async (b: Blob) => {
              if (this.full) throw new Error('QuotaExceededError')
              got = b
            },
            close: async () => void this.files.set(id, got!),
            abort: async () => {},
          }
        },
      }
    },
    removeEntry: async (id: string) => void this.files.delete(id),
  }
}

class Base {
  stores: Record<string, Map<string, unknown>> = { projects: new Map(), audio: new Map(), library: new Map(), kv: new Map() }
  full = false
  opened = 0
  live: { closed: boolean; onclose?: () => void }[] = []
  /** The system drops the connection, as iPadOS does to an app that slept. */
  drop() {
    for (const c of this.live) c.closed = true
  }
  open() {
    const req: { result?: unknown; onsuccess?: () => void } = {}
    const conn = {
      closed: false,
      transaction: (name: string, mode: string) => {
        if (conn.closed) throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' })
        const m = this.stores[name]
        const tx: { error: unknown; oncomplete?: () => void; onabort?: () => void; objectStore(): unknown } = {
          error: null,
          objectStore: () => {
            const ask = (fn: () => unknown, undo?: () => void) => {
              const r: { result?: unknown; error?: unknown; onsuccess?: () => void } = {}
              setTimeout(() => {
                r.result = fn()
                r.onsuccess?.()
                // room is counted when a change is made final, after the request itself has said yes
                setTimeout(() => {
                  if (this.full && mode === 'readwrite') {
                    undo?.()
                    tx.error = new Error('QuotaExceededError')
                    tx.onabort?.()
                  } else tx.oncomplete?.()
                }, 0)
              }, 0)
              return r
            }
            return {
              get: (k: string) => ask(() => m.get(k)),
              put: (v: unknown, k: string) => ask(() => void m.set(k, v), () => m.delete(k)),
              delete: (k: string) => ask(() => void m.delete(k)),
              getAll: () => ask(() => [...m.values()]),
              getAllKeys: () => ask(() => [...m.keys()]),
            }
          },
        }
        return tx
      },
      close() {
        conn.closed = true
      },
    }
    this.live.push(conn)
    this.opened++
    req.result = conn
    setTimeout(() => req.onsuccess?.(), 0)
    return req
  }
}

let disk: Disk
let base: Base
beforeEach(() => {
  vi.resetModules()
  disk = new Disk()
  base = new Base()
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => disk.dir }) } })
  vi.stubGlobal('indexedDB', base)
  vi.stubGlobal('window', globalThis)
})

describe('recordings in storage', () => {
  it('one that would not fit in the file store is read back from the other, not as an empty file', async () => {
    const { putAudio, getAudio } = await import('../src/state/audiostore')
    disk.full = true
    await putAudio('a', new Blob(['sound']))
    expect(await (await getAudio('a'))!.text()).toBe('sound')
  })

  it('an empty file left by an earlier version is not taken for a recording', async () => {
    const { getAudio } = await import('../src/state/audiostore')
    disk.files.set('a', new Blob([]))
    expect(await getAudio('a')).toBeUndefined()
    base.stores.audio.set('a', new Blob(['sound']))
    expect(await (await getAudio('a'))!.text()).toBe('sound')
  })

  it('when neither has room, the one who saves is told', async () => {
    const { putAudio } = await import('../src/state/audiostore')
    disk.full = base.full = true
    await expect(putAudio('a', new Blob(['sound']))).rejects.toThrow('Quota')
  })
})

describe('saving the song', () => {
  const load = async () => {
    const { store } = await import('../src/state/store')
    const { ui } = await import('../src/state/ui')
    const projects = await import('../src/state/projects')
    ui.set({ started: true })
    store.update((p) => void (p.name = 'Mine'))
    return { store, ui, ...projects }
  }

  it('a store that is full says so, and the next look saves the song without another edit', async () => {
    const { store, ui, flushSave } = await load()
    base.full = true
    expect(await flushSave()).toBe(false)
    expect(ui.state.toast).toMatch(/Could not save/)
    expect(base.stores.projects.size).toBe(0)
    base.full = false
    expect(await flushSave()).toBe(true)
    expect((base.stores.projects.get(store.project.id) as { name: string }).name).toBe('Mine')
  })

  it('goes on after the system closed the database behind the app', async () => {
    const { store, flushSave } = await load()
    await flushSave()
    base.drop()
    store.update((p) => void (p.name = 'After the call'))
    expect(await flushSave()).toBe(true)
    expect((base.stores.projects.get(store.project.id) as { name: string }).name).toBe('After the call')
  })

  it('one that is asked for while another is under way waits for it', async () => {
    const { store, flushSave } = await load()
    void flushSave()
    await flushSave()
    expect(base.stores.projects.has(store.project.id)).toBe(true)
  })
})

describe('opening another song', () => {
  it('the last edit of the one that was open is saved first', async () => {
    const { store, openProject } = await import('../src/state/projects').then(async (m) => ({ ...m, ...(await import('../src/state/store')) }))
    const { ui } = await import('../src/state/ui')
    const { newProject } = await import('../src/core/factory')
    ui.set({ started: true })
    store.update((p) => void (p.name = 'Edited a moment ago'))
    const was = store.project.id
    openProject(newProject('Another'))
    await new Promise((r) => setTimeout(r, 30))
    expect((base.stores.projects.get(was) as { name: string } | undefined)?.name).toBe('Edited a moment ago')
    expect(base.stores.projects.size).toBe(2)
  })
})

describe('keeping a whole pack', () => {
  it('counts what is really on the device', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Blob(['sound'])))
    const packs = await import('../src/state/packs')
    await packs.adopt({ id: 'winds', name: 'Winds', version: '1', files: { a: 'a.m4a', b: 'b.m4a' } }, 'https://x/packs/winds/')
    disk.full = base.full = true
    expect(await packs.keepAll('winds')).toBe(0)
    disk.full = base.full = false
    expect(await packs.keepAll('winds')).toBe(2)
  })
})

describe('the copy of the app kept for use without a network', () => {
  /** The service worker with its own caches, run by hand. */
  function worker(version: string, assets: string[], caches: Map<string, Map<string, string>>, net: (url: string) => string | null) {
    const on: Record<string, (e: unknown) => void> = {}
    const at = 'https://x/app/'
    const abs = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, at).href
    const cache = (m: Map<string, string>) => ({
      addAll: async (rs: { url: string }[]) => rs.forEach((r) => m.set(abs(r), `${version}:${r.url}`)),
      match: async (r: string | { url: string }) => (m.has(abs(r)) ? new Response(m.get(abs(r))) : undefined),
    })
    const api = {
      open: async (n: string) => cache(caches.get(n) ?? caches.set(n, new Map()).get(n)!),
      keys: async () => [...caches.keys()],
      delete: async (n: string) => caches.delete(n),
    }
    class Req {
      url: string
      constructor(u: string) {
        this.url = u
      }
    }
    const src = swSource.replace('__VERSION__', version).replace('__ASSETS__', JSON.stringify(assets))
    const self = { addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f), skipWaiting() {}, clients: { claim() {} }, location: { origin: 'https://x' }, registration: { scope: at } }
    new Function('self', 'caches', 'Request', 'fetch', src)(self, api, Req, async (r: { url: string }) => {
      const body = net(r.url)
      return body === null ? new Response('gone', { status: 404 }) : new Response(body)
    })
    const fire = async (type: string) => {
      let p: unknown
      on[type]({ waitUntil: (x: unknown) => (p = x) })
      await p
    }
    return {
      take: async () => {
        await fire('install')
        await fire('activate')
      },
      get: async (path: string) => {
        let p: Promise<Response> | undefined
        on.fetch({ request: { method: 'GET', mode: 'cors', url: at + path }, respondWith: (x: Promise<Response>) => (p = x) })
        const r = await p!
        return r.ok ? r.text() : r.status
      },
    }
  }

  it('a page still open on the version before finds its own files after a new version has arrived; the one before that is cleared away', async () => {
    const caches = new Map<string, Map<string, string>>()
    const net = () => null // the server has only the newest version's files, and none of these are among them
    await worker('1', ['render-1.js'], caches, net).take()
    const two = worker('2', ['render-2.js'], caches, net)
    await two.take()
    expect(await two.get('render-2.js')).toBe('2:render-2.js')
    expect(await two.get('render-1.js')).toBe('1:render-1.js')
    expect(await two.get('packs/none.json')).toBe(404)
    await worker('3', ['render-3.js'], caches, net).take()
    expect([...caches.keys()]).toEqual(['band-2', 'band-3'])
  })
})
