/** A video logo is too large for local storage, so its file is kept in this browser profile's IndexedDB. It never leaves the computer. */
const DB = 'musica-lab-logo', STORE = 'logo', KEY = 'video';
const open = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((res, rej) => { const t = db.transaction(STORE, mode), r = op(t.objectStore(STORE)); t.oncomplete = () => res(r.result); t.onerror = t.onabort = () => rej(t.error); });
  } finally { db.close(); }
}
export const readLogoVideo = () => run<unknown>('readonly', s => s.get(KEY)).then(v => (v instanceof Blob ? v : null));
export const writeLogoVideo = (b: Blob) => run('readwrite', s => s.put(b, KEY)).then(() => undefined);
export const deleteLogoVideo = () => run('readwrite', s => s.delete(KEY)).then(() => undefined);
