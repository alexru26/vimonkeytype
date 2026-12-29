/** The skill selections people save by name, kept in IndexedDB. */
import { readPresets, type Preset, type StoredPreset } from "@/skills/presets";
import { PRESETS_STORE, inStore } from "./db";

export async function loadPresets(): Promise<StoredPreset[]> {
  return readPresets(
    await inStore<unknown[]>(PRESETS_STORE, "readonly", (s) => s.getAll()),
  );
}

/** Saves a preset: a new one, or over the one with `id`. */
export async function savePreset(
  { name, groups }: Preset,
  id: number | null,
): Promise<StoredPreset> {
  const record = { name, groups };
  const key = await inStore(PRESETS_STORE, "readwrite", (s) =>
    s.put(id === null ? record : { ...record, id }),
  );
  return { ...record, id: key as number };
}

export async function deletePreset(id: number): Promise<void> {
  await inStore(PRESETS_STORE, "readwrite", (s) => s.delete(id));
}
