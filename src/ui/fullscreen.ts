/**
 * Browsers keep some shortcuts for themselves: on Windows and Linux, Ctrl-w
 * closes the tab, and Ctrl-n and Ctrl-t open windows and tabs, before the
 * page sees them. Chromium browsers hand them to the page in fullscreen with
 * the Keyboard Lock API. macOS browsers use Cmd for these, so Ctrl reaches the
 * page anyway.
 */

import { GROUPS, group, type GroupId } from "@/skills/catalog";
import type { Key } from "@/vim";
import { listOf } from "./format";
import { isApple, type PlatformInfo } from "./platform";

/** The Keyboard Lock API, which TypeScript's DOM types do not include yet. */
interface Keyboard {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

/** The parts of `navigator` and `document` the detection looks at. */
export interface CaptureEnvironment {
  navigator: PlatformInfo & { keyboard?: Partial<Keyboard> | undefined };
  document: { fullscreenEnabled?: boolean };
}

/**
 * How the page gets browser-reserved shortcuts such as Ctrl-w:
 * `keyboard-lock` in fullscreen, `not-needed` where the browser does not
 * reserve them (macOS and iOS), or `unavailable`.
 */
export type ShortcutCapture = "keyboard-lock" | "not-needed" | "unavailable";

export function shortcutCapture(env: CaptureEnvironment): ShortcutCapture {
  if (isApple(env.navigator)) return "not-needed";
  return typeof env.navigator.keyboard?.lock === "function" &&
    env.document.fullscreenEnabled === true
    ? "keyboard-lock"
    : "unavailable";
}

const NO_KEYS: ReadonlySet<Key> = new Set();
const BROWSER_KEYS: ReadonlySet<Key> = new Set(["<C-w>", "<C-n>", "<C-t>"]);

/** The keys the browser keeps for itself right now. */
export function reservedKeys(
  capture: ShortcutCapture | null,
  fullscreen: boolean,
): ReadonlySet<Key> {
  return capture === "unavailable" ||
    (capture === "keyboard-lock" && !fullscreen)
    ? BROWSER_KEYS
    : NO_KEYS;
}

/** The skills with a key among `keys`. */
function skillsWith(keys: ReadonlySet<Key>): ReadonlySet<GroupId> {
  return new Set(
    GROUPS.filter((g) => g.keys.some((k) => keys.has(k))).map((g) => g.id),
  );
}

const BROWSER_SKILLS = skillsWith(BROWSER_KEYS);
const NO_SKILLS: ReadonlySet<GroupId> = new Set();

/**
 * The skills no test can ask for, since the browser never passes one of their
 * keys on: typing it would close the tab.
 */
export function unavailableSkills(
  capture: ShortcutCapture | null,
): ReadonlySet<GroupId> {
  return capture === "unavailable" ? BROWSER_SKILLS : NO_SKILLS;
}

/** What to know about a skill with a key the browser keeps, or null. */
export function shortcutNote(
  id: GroupId,
  capture: ShortcutCapture | null,
): string | null {
  if (!BROWSER_SKILLS.has(id)) return null;
  if (capture === "unavailable")
    return "ctrl-w closes the tab in this browser. practice this in chrome or edge";
  return capture === "keyboard-lock"
    ? "ctrl-w closes the tab, except in fullscreen"
    : null;
}

/** Why no test can be made when the browser keeps every chosen skill's key. */
export function keptNotice(
  chosen: readonly GroupId[],
  capture: ShortcutCapture | null,
): string | null {
  const unavailable = unavailableSkills(capture);
  if (chosen.length === 0 || !chosen.every((id) => unavailable.has(id)))
    return null;
  const names = listOf(chosen.map((id) => group(id).name));
  return `this browser keeps ctrl-w, which ${names} needs. choose another skill, or practice this in chrome or edge`;
}

function keyboard(): Partial<Keyboard> | undefined {
  return (navigator as { keyboard?: Partial<Keyboard> }).keyboard;
}

/**
 * Enters fullscreen and locks the keyboard, so every key reaches the page.
 * Holding Esc leaves. Without the lock a plain Esc would leave fullscreen
 * instead of reaching vim, so a failed lock leaves fullscreen again.
 * Resolves to whether the keyboard is locked.
 */
export async function enterLockedFullscreen(): Promise<boolean> {
  const lock = keyboard()?.lock?.bind(keyboard());
  if (!lock) return false;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    return false;
  }
  try {
    await lock();
    return true;
  } catch {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
    return false;
  }
}

/** Releases the keyboard, for when fullscreen ends. */
export function unlockKeyboard(): void {
  keyboard()?.unlock?.();
}
