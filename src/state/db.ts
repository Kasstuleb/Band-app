/** Tiny promise wrapper around IndexedDB. Stores: projects, audio, library, kv. */

const NAME = 'band'
const VERSION = 1
export type StoreName = 'projects' | 'audio' | 'library' | 'kv'

let dbp: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        for (const s of ['projects', 'audio', 'library', 'kv']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s)
      }
      req.onsuccess = () => {
        const db = req.result
        // an iPad or iPhone closes the database of an app that slept: the next one who asks opens it again
        db.onclose = () => (dbp = null)
        resolve(db)
      }
      req.onerror = () => {
        dbp = null
        reject(req.error)
      }
    })
  }
  return dbp
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  let tx: IDBTransaction
  try {
    tx = (await open()).transaction(store, mode)
  } catch {
    // closed without a word: once more, with a new connection
    dbp = null
    tx = (await open()).transaction(store, mode)
  }
  return new Promise<T>((resolve, reject) => {
    const req = fn(tx.objectStore(store))
    // a change is only kept once the whole transaction is: a full disk says no after the request has said yes
    if (mode === 'readonly') req.onsuccess = () => resolve(req.result)
    else tx.oncomplete = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.onabort = () => reject(tx.error ?? req.error ?? new Error('The change was not kept'))
  })
}

export const dbGet = <T>(store: StoreName, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key))
export const dbPut = (store: StoreName, key: string, value: unknown) => run(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined)
export const dbDel = (store: StoreName, key: string) => run(store, 'readwrite', (s) => s.delete(key)).then(() => undefined)
export const dbKeys = (store: StoreName) => run<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String))
export const dbAll = <T>(store: StoreName) => run<T[]>(store, 'readonly', (s) => s.getAll())
