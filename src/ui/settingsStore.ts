"use client";

import { useSyncExternalStore } from "react";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type Settings,
} from "@/storage/settings";

const listeners = new Set<() => void>();
let current: Settings | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): Settings {
  current ??= loadSettings();
  return current;
}

/** The saved settings; the defaults while prerendering. */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_SETTINGS);
}

export function updateSettings(change: Partial<Settings>): void {
  current = { ...snapshot(), ...change };
  saveSettings(current);
  for (const listener of listeners) listener();
}
