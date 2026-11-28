/**
 * Autosave and crash recovery. A copy of the current project (the same .mlab text a manual save would write) is kept in the browser's
 * IndexedDB (which the desktop edition's webview also has). It is written shortly after the last change (and at the latest every
 * `maxMs` while changes keep coming), and when the page is hidden or closed. It is removed after a successful manual save.
 * On the next start, a leftover record means the project was never saved: the user is offered to recover it. Nothing leaves the device.
 */
export interface RecoveryRecord { savedAt: number; title: string; noteCount: number; text: string; /** settings that are not part of a project file */ session?: SessionSnapshot }
export interface SessionSnapshot { speed: number; volume: number; branding: unknown; logo: string | null; view: unknown }
export interface RecoveryStore {
  write(r: RecoveryRecord): Promise<void>;
  read(): Promise<RecoveryRecord | null>;
  clear(): Promise<void>;
}

const DB = 'musica-lab', STORE = 'recovery', KEY = 'autosave';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open the autosave database'));
  });
}
async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('Autosave transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Autosave transaction aborted'));
    });
  } finally { db.close(); }
}

export const indexedDbStore: RecoveryStore = {
  write: async r => { await withStore('readwrite', s => s.put(r, KEY)); },
  read: async () => ((await withStore<RecoveryRecord | undefined>('readonly', s => s.get(KEY) as IDBRequest<RecoveryRecord | undefined>)) ?? null),
  clear: async () => { await withStore('readwrite', s => s.delete(KEY)); },
};

export function memoryStore(): RecoveryStore & { value: RecoveryRecord | null } {
  const m = { value: null as RecoveryRecord | null,
    async write(r: RecoveryRecord) { m.value = r; }, async read() { return m.value; }, async clear() { m.value = null; } };
  return m;
}

/** Debounced writer: waits for `idleMs` of quiet, but never longer than `maxMs` since the first unsaved change. */
export class Autosaver {
  private idle: ReturnType<typeof setTimeout> | null = null;
  private max: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  lastSavedAt: number | null = null;
  lastError: string | null = null;
  onChange: () => void = () => {};
  constructor(private readonly build: () => RecoveryRecord | null, private readonly store: RecoveryStore, private readonly idleMs = 2500, private readonly maxMs = 20000) {}

  /** Call after every change to the project's content. */
  notify(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.flush(), this.idleMs);
    this.max ??= setTimeout(() => void this.flush(), this.maxMs);
  }
  /** Writes now (also used when the page is hidden). Serialised: writes never overlap. */
  flush(): Promise<void> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    if (this.max) { clearTimeout(this.max); this.max = null; }
    this.writing = this.writing.then(async () => {
      const rec = this.build();
      if (!rec) return;
      try { await this.store.write(rec); this.lastSavedAt = rec.savedAt; this.lastError = null; }
      catch (e) { this.lastError = e instanceof Error ? e.message : String(e); }
      this.onChange();
    });
    return this.writing;
  }
  /** Drops pending writes and the stored copy (after a successful manual save). */
  async discard(): Promise<void> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    if (this.max) { clearTimeout(this.max); this.max = null; }
    await this.writing;
    try { await this.store.clear(); this.lastSavedAt = null; this.lastError = null; } catch (e) { this.lastError = e instanceof Error ? e.message : String(e); }
    this.onChange();
  }
  dispose(): void { if (this.idle) clearTimeout(this.idle); if (this.max) clearTimeout(this.max); this.idle = this.max = null; }
}
