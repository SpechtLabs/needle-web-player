// The library as it was at the last look, kept in the browser so the page opens with it.
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('needle', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('all')
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)
})
let db: Promise<IDBDatabase> | undefined

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  // Private windows may refuse. Then everything is read from the server each time.
  try {
    const t = (await (db ??= open())).transaction('all', mode), r = f(t.objectStore('all'))
    return await new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error) })
  } catch { return undefined }
}
export const read = <T>(key: string) => run<T>('readonly', (s) => s.get(key))
export const write = (key: string, value: unknown) => run('readwrite', (s) => s.put(value, key))
export const wipe = () => run('readwrite', (s) => s.clear())

export function remember<T>(key: string, value: T) { try { localStorage.setItem(`needle.${key}`, JSON.stringify(value)) } catch { /* full or forbidden */ } }
export function recall<T>(key: string, or: T): T { try { const v = localStorage.getItem(`needle.${key}`); return v === null ? or : JSON.parse(v) } catch { return or } }
export function forgetAll() { try { for (const k of Object.keys(localStorage)) if (k.startsWith('needle.')) localStorage.removeItem(k) } catch { /* nothing there */ } }
