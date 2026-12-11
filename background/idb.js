// IndexedDB `tracewright` (section 3.3): recordings library (REC-08), field metadata (SF-08), run history (GEN-13,
// version 2) and screenshots (REC-09, version 3: image Blobs in `shots`, small records in `shotMeta`, both keyed by the
// step's event id). The worker writes; the panel reads screenshots directly (Blobs cannot cross runtime messages).
// Each upgrade keeps the earlier stores.

const DB_NAME = 'tracewright';
const DB_VERSION = 3;
export const STORES = { recordings: 'recordings', metadata: 'fieldMetadata', runs: 'runs', shots: 'shots', shotMeta: 'shotMeta' };

let dbPromise = null;

/** Open (and create or upgrade) the database once per worker lifetime. */
function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORES.recordings)) d.createObjectStore(STORES.recordings, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(STORES.metadata)) d.createObjectStore(STORES.metadata, { keyPath: 'key' });
      if (!d.objectStoreNames.contains(STORES.runs)) d.createObjectStore(STORES.runs, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(STORES.shots)) d.createObjectStore(STORES.shots, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(STORES.shotMeta)) d.createObjectStore(STORES.shotMeta, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => { d.close(); dbPromise = null; };
      resolve(d);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error('The local database is busy. Close other Tracewright pages and try again.')); };
  });
  return dbPromise;
}

function run(store, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const os = tx.objectStore(store);
    let result;
    const req = fn(os);
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('The local database write was aborted. Storage may be full.'));
  }));
}

export const idbGet = (store, key) => run(store, 'readonly', (os) => os.get(key));
export const idbGetAll = (store) => run(store, 'readonly', (os) => os.getAll());
export const idbCount = (store) => run(store, 'readonly', (os) => os.count());
export const idbPut = (store, value) => run(store, 'readwrite', (os) => os.put(value));
export const idbDelete = (store, key) => run(store, 'readwrite', (os) => os.delete(key));
export const idbClear = (store) => run(store, 'readwrite', (os) => os.clear());

/** SEC-08 "Clear all data": drop the whole database. */
export async function idbDeleteAll() {
  if (dbPromise) {
    try { (await dbPromise).close(); } catch { /* not open */ }
    dbPromise = null;
  }
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve(undefined);
  });
}
