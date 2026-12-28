/** Finished tests, kept in IndexedDB for the history page (M9). */
import type { SourceId } from "@/content/sources";
import type { GroupId } from "@/skills/catalog";
import type { Results, TaskRecord, TestConfig } from "@/tasks/session";
import type { Flavor } from "@/vim";
import { RESULTS_STORE, inStore } from "./db";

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
  /** Where its texts came from. Missing in records from before the choice. */
  readonly sources?: readonly SourceId[];
  readonly results: Results;
  readonly tasks: readonly TaskRecord[];
}

/** Saves a finished test. Resolves to its id. */
export function saveResult(record: ResultRecord): Promise<number> {
  return inStore(RESULTS_STORE, "readwrite", (store) =>
    store.add(record),
  ) as Promise<number>;
}
