"use client";

import { useSyncExternalStore } from "react";
import type { OwnText, StoredText } from "@/content/own";
import { deleteText, loadTexts, saveText } from "@/storage/texts";

/** The person's own texts, and a number that changes when they do. */
export interface OwnTexts {
  readonly texts: readonly StoredText[];
  readonly revision: number;
}

const NONE: OwnTexts = { texts: [], revision: 0 };

/** How long to hold the first test for a browser slow to open its storage. */
const PATIENCE_MS = 1_000;

const listeners = new Set<() => void>();
let current: OwnTexts | null = null;
let loading = false;

function set(texts: readonly StoredText[]): void {
  current = { texts, revision: (current?.revision ?? 0) + 1 };
  for (const listener of listeners) listener();
}

function load(): void {
  if (loading) return;
  loading = true;
  const timer = setTimeout(() => {
    if (!current) set([]);
  }, PATIENCE_MS);
  loadTexts()
    .catch((error: unknown) => {
      console.warn("Could not read your texts", error);
      return [];
    })
    .then((texts) => {
      clearTimeout(timer);
      if (!current || texts.length > 0) set(texts);
    })
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

/** The person's own texts, or null until they are read from storage. */
export function useOwnTexts(): OwnTexts | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

/** Saves a text: a new one, or over the one with `id`. */
export async function storeText(
  text: OwnText,
  id: number | null,
): Promise<void> {
  const saved = await saveText(text, id);
  const { texts } = current ?? NONE;
  set(
    id === null
      ? [...texts, saved]
      : texts.map((t) => (t.id === id ? saved : t)),
  );
}

export async function removeText(id: number): Promise<void> {
  await deleteText(id);
  set((current ?? NONE).texts.filter((t) => t.id !== id));
}
