/** The texts people add themselves, kept in IndexedDB. */
import { readTexts, type OwnText, type StoredText } from "@/content/own";
import { TEXTS_STORE, inStore } from "./db";

export async function loadTexts(): Promise<StoredText[]> {
  return readTexts(
    await inStore<unknown[]>(TEXTS_STORE, "readonly", (s) => s.getAll()),
  );
}

/** Saves a text: a new one, or over the one with `id`. */
export async function saveText(
  text: OwnText,
  id: number | null,
): Promise<StoredText> {
  const { name, language, lines } = text;
  const record = { name, language, lines };
  const key = await inStore(TEXTS_STORE, "readwrite", (s) =>
    s.put(id === null ? record : { ...record, id }),
  );
  return { ...record, id: key as number };
}

export async function deleteText(id: number): Promise<void> {
  await inStore(TEXTS_STORE, "readwrite", (s) => s.delete(id));
}
