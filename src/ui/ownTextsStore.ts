"use client";

import type { OwnText, StoredText } from "@/content/own";
import { deleteText, loadTexts, saveText } from "@/storage/texts";
import { listStore } from "./listStore";

const store = listStore<StoredText>(loadTexts, "texts");

/** The person's own texts, or null until they are read from storage. */
export const useOwnTexts = store.use;
export const reloadTexts = store.reload;

/** Saves a text: a new one, or over the one with `id`. */
export async function storeText(
  text: OwnText,
  id: number | null,
): Promise<void> {
  store.put(await saveText(text, id));
}

export async function removeText(id: number): Promise<void> {
  await deleteText(id);
  store.drop(id);
}
