/** Finished tests, kept in IndexedDB for the stats page. */
import { readRecords, type ResultRecord } from "@/stats/record";
import { RESULTS_STORE, inStore } from "./db";

/** Saves a finished test. Resolves to its id. */
export function saveResult(record: ResultRecord): Promise<number> {
  return inStore(RESULTS_STORE, "readwrite", (store) =>
    store.add(record),
  ) as Promise<number>;
}

/**
 * Every finished test that can be read, oldest first, or only those saved
 * before the one with the id `before`.
 */
export async function loadResults(before?: number): Promise<ResultRecord[]> {
  const range =
    before === undefined ? null : IDBKeyRange.upperBound(before, true);
  return readRecords(
    await inStore<unknown[]>(RESULTS_STORE, "readonly", (s) => s.getAll(range)),
  );
}
