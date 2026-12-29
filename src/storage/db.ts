/**
 * The site's IndexedDB database. It is versioned: each entry in `MIGRATIONS`
 * upgrades it by one version.
 */
export const DB_NAME = "vimonkeytype";
export const RESULTS_STORE = "results";
export const TEXTS_STORE = "texts";
export const PRESETS_STORE = "presets";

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
  (db) => {
    db.createObjectStore(PRESETS_STORE, { keyPath: "id", autoIncrement: true });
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

/** Runs `work` in one transaction, and resolves once it is safely stored. */
async function transact<T>(
  names: readonly string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => () => T,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction([...names], mode);
      const result = work(tx);
      tx.oncomplete = () => resolve(result());
      tx.onerror = () => reject(tx.error ?? new Error("request failed"));
      tx.onabort = () => reject(tx.error ?? new Error("request aborted"));
    });
  } finally {
    db.close();
  }
}

/** Makes one request on a store, and resolves once it is safely stored. */
export function inStore<T>(
  name: string,
  mode: IDBTransactionMode,
  ask: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return transact([name], mode, (tx) => {
    const request = ask(tx.objectStore(name));
    return () => request.result;
  });
}

/** Adds records to several stores: all of them, or none when one fails. */
export async function addToStores(
  records: Readonly<Record<string, readonly unknown[]>>,
): Promise<void> {
  const names = Object.keys(records);
  await transact(names, "readwrite", (tx) => {
    for (const name of names)
      for (const record of records[name] ?? [])
        tx.objectStore(name).add(record);
    return () => undefined;
  });
}
