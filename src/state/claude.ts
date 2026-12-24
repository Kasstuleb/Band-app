/**
 * Band can also run as a Claude artifact. There the page sits in a sandboxed
 * frame: some browser features are missing (service workers, Web MIDI, file
 * downloads started by the page) and the viewer offers "capabilities" in their
 * place. Everything here does nothing when the app runs as an ordinary page.
 */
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
