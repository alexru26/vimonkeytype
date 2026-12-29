"use client";

import {
  additions,
  writeBackup,
  type Additions,
  type ReadBackup,
} from "@/storage/backup";
import {
  PRESETS_STORE,
  RESULTS_STORE,
  TEXTS_STORE,
  addToStores,
} from "@/storage/db";
import { loadPresets } from "@/storage/presets";
import { loadResults } from "@/storage/results";
import { loadSettings } from "@/storage/settings";
import { loadTexts } from "@/storage/texts";
import { reloadTexts } from "./ownTextsStore";
import { reloadPresets } from "./presetsStore";
import { updateSettings } from "./settingsStore";
import { readPalette, readTheme, localStore } from "./theme";
import { setPalette, setTheme } from "./themeStore";

async function kept() {
  const [presets, texts, results] = await Promise.all([
    loadPresets(),
    loadTexts(),
    loadResults(),
  ]);
  return { presets, texts, results };
}

/** Everything the site keeps in this browser, as a backup file's text. */
export async function makeBackup(date: Date): Promise<string> {
  return writeBackup(
    {
      ...(await kept()),
      settings: loadSettings(),
      theme: readTheme(localStore()),
      palette: readPalette(localStore()),
    },
    date,
  );
}

/**
 * Adds a backup's presets, texts and results to what is here, and takes over
 * its settings. When adding fails nothing has changed.
 */
export async function restoreBackup({ data }: ReadBackup): Promise<Additions> {
  const added = additions(await kept(), data);
  await addToStores({
    [PRESETS_STORE]: added.presets,
    [TEXTS_STORE]: added.texts,
    [RESULTS_STORE]: added.results,
  });
  if (data.settings) updateSettings(data.settings);
  // Reading them as if they were saved falls back on unknown names.
  const saved = { getItem: () => data.theme };
  setTheme(readTheme(saved));
  setPalette(readPalette({ getItem: () => data.palette }));
  await Promise.all([reloadPresets(), reloadTexts()]);
  return added;
}
