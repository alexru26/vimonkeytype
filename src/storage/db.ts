/**
 * The site's IndexedDB database. It is versioned: each entry in `MIGRATIONS`
 * upgrades it by one version.
 */
export const DB_NAME = "vimonkeytype";
export const RESULTS_STORE = "results";
export const TEXTS_STORE = "texts";

/** `MIGRATIONS[n]` upgrades the database from version n to n + 1. */
const MIGRATIONS: readonly ((db: IDBDatabase) => void)[] = [
  (db) => {
    const store = db.createObjectStore(RESULTS_STORE, {
      keyPath: "id",
      autoIncrement: true,
    });
    store.createIndex("date", "date");
  },
  (db) => {
    db.createObjectStore(TEXTS_STORE, { keyPath: "id", autoIncrement: true });
  },
];

export const DB_VERSION = MIGRATIONS.length;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      for (let v = event.oldVersion; v < DB_VERSION; v++) MIGRATIONS[v]?.(db);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
    request.onblocked = () => reject(new Error("Database upgrade blocked"));
  });
}

/** Makes one request on a store, and resolves once it is safely stored. */
export async function inStore<T>(
  name: string,
  mode: IDBTransactionMode,
  ask: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      const request = ask(tx.objectStore(name));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error ?? new Error("request failed"));
      tx.onabort = () => reject(tx.error ?? new Error("request aborted"));
    });
  } finally {
    db.close();
  }
}
