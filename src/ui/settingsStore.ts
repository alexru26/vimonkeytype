"use client";

import { useSyncExternalStore } from "react";
import {
  DEFAULT_SETTINGS,
  parseSettings,
  saveSettings,
  storedSettings,
  type Settings,
} from "@/storage/settings";

const listeners = new Set<() => void>();
let current: Settings | null = null;
/** The stored text `current` was read from or written as. */
let known: string | null = null;
let changes = 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed the settings.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The settings, read again when another tab stored others. */
function snapshot(): Settings {
  const text = storedSettings();
  if (!current || text !== known) {
    known = text;
    current = parseSettings(text);
  }
  return current;
}

/** The saved settings; the defaults while prerendering. */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_SETTINGS);
}

/** How often this tab changed the settings, which others may do too. */
export function useOwnChanges(): number {
  return useSyncExternalStore(
    subscribe,
    () => changes,
    () => 0,
  );
}

export function updateSettings(change: Partial<Settings>): void {
  current = { ...snapshot(), ...change };
  known = saveSettings(current) ?? known;
  changes++;
  for (const listener of listeners) listener();
}
