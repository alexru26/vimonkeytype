/**
 * Finished tests, kept in IndexedDB for the history page (M9). The database
 * is versioned: each entry in `MIGRATIONS` upgrades it by one version.
 */
import type { GroupId } from "@/skills/catalog";
import type { Results, TaskRecord, TestConfig } from "@/tasks/session";
import type { Flavor } from "@/vim";

export const DB_NAME = "vimonkeytype";
export const RESULTS_STORE = "results";

/** One finished test as stored. */
export interface ResultRecord {
  /** The record's own schema version. */
  readonly schema: 1;
  /** When the test ended, as an ISO 8601 string. */
  readonly date: string;
  readonly test: TestConfig;
  readonly groups: readonly GroupId[];
  readonly hints: boolean;
  readonly flavor: Flavor;
  readonly results: Results;
  readonly tasks: readonly TaskRecord[];
}

/** `MIGRATIONS[n]` upgrades the database from version n to n + 1. */
const MIGRATIONS: readonly ((db: IDBDatabase) => void)[] = [
  (db) => {
    const store = db.createObjectStore(RESULTS_STORE, {
      keyPath: "id",
      autoIncrement: true,
    });
    store.createIndex("date", "date");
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

/** Saves a finished test. Resolves to its id. */
export async function saveResult(record: ResultRecord): Promise<number> {
  const db = await open();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(RESULTS_STORE, "readwrite");
      const request = tx.objectStore(RESULTS_STORE).add(record);
      tx.oncomplete = () => resolve(request.result as number);
      tx.onerror = () => reject(tx.error ?? new Error("save failed"));
      tx.onabort = () => reject(tx.error ?? new Error("save aborted"));
    });
  } finally {
    db.close();
  }
}
