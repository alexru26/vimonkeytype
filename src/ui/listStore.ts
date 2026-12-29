"use client";

import { useSyncExternalStore } from "react";

/** A list kept in the browser, and a number that changes when it does. */
export interface StoredList<T> {
  readonly items: readonly T[];
  readonly revision: number;
}

/** How long to hold the page for a browser slow to open its storage. */
const PATIENCE_MS = 1_000;

export interface ListStore<T> {
  /** The list, or null until it is read from storage. */
  use(): StoredList<T> | null;
  /** Shows an item just stored: a new one, or over the one with its id. */
  put(item: T): void;
  /** Takes away an item just deleted. */
  drop(id: number): void;
  /** Reads the list again, after other code changed what is stored. */
  reload(): Promise<void>;
}

/** Shares a stored list between components, read when first needed. */
export function listStore<T extends { readonly id: number }>(
  load: () => Promise<T[]>,
  name: string,
): ListStore<T> {
  const listeners = new Set<() => void>();
  let current: StoredList<T> | null = null;
  let loading = false;

  function set(items: readonly T[]): void {
    current = { items, revision: (current?.revision ?? 0) + 1 };
    for (const listener of listeners) listener();
  }

  function start(): void {
    if (loading) return;
    loading = true;
    const timer = setTimeout(() => {
      if (!current) set([]);
    }, PATIENCE_MS);
    load()
      .catch((error: unknown) => {
        console.warn(`Could not read your ${name}`, error);
        return [];
      })
      .then((items) => {
        clearTimeout(timer);
        if (!current || items.length > 0) set(items);
      })
      .catch(() => undefined);
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    start();
    return () => listeners.delete(listener);
  }

  return {
    use: () =>
      useSyncExternalStore(
        subscribe,
        () => current,
        () => null,
      ),
    put: (item) => {
      const items = current?.items ?? [];
      set(
        items.some((i) => i.id === item.id)
          ? items.map((i) => (i.id === item.id ? item : i))
          : [...items, item],
      );
    },
    drop: (id) => set((current?.items ?? []).filter((i) => i.id !== id)),
    reload: async () => {
      loading = true;
      set(await load());
    },
  };
}
