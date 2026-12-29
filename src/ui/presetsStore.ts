"use client";

import type { Preset, StoredPreset } from "@/skills/presets";
import { deletePreset, loadPresets, savePreset } from "@/storage/presets";
import { listStore } from "./listStore";

const store = listStore<StoredPreset>(loadPresets, "presets");

/** The person's own presets, or null until they are read from storage. */
export const usePresets = store.use;
export const reloadPresets = store.reload;

/** Saves a preset: a new one, or over the one with `id`. */
export async function storePreset(
  preset: Preset,
  id: number | null,
): Promise<void> {
  store.put(await savePreset(preset, id));
}

export async function removePreset(id: number): Promise<void> {
  await deletePreset(id);
  store.drop(id);
}
