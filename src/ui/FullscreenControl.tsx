"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Key } from "@/vim";
import {
  enterLockedFullscreen,
  reservedKeys,
  shortcutCapture,
  unlockKeyboard,
  type ShortcutCapture,
} from "./fullscreen";

const noSubscription = (): (() => void) => () => undefined;

/** Fixed for the page's lifetime, and unknown while prerendering. */
export function useShortcutCapture(): ShortcutCapture | null {
  return useSyncExternalStore(
    noSubscription,
    () => shortcutCapture({ navigator, document }),
    () => null,
  );
}

function subscribeFullscreen(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

function useFullscreen(): boolean {
  return useSyncExternalStore(
    subscribeFullscreen,
    () => document.fullscreenElement !== null,
    () => false,
  );
}

/** The keys the browser keeps for itself right now. */
export function useReservedKeys(): ReadonlySet<Key> {
  return reservedKeys(useShortcutCapture(), useFullscreen());
}

/**
 * Offers a fullscreen mode where the keyboard is locked, so browser-reserved
 * shortcuts like Ctrl-w reach the editor, or explains that they cannot.
 */
export function FullscreenControl() {
  const capture = useShortcutCapture();
  const fullscreen = useFullscreen();

  useEffect(() => {
    if (!fullscreen) unlockKeyboard();
  }, [fullscreen]);

  if (capture === "keyboard-lock") {
    if (fullscreen) {
      return (
        <span className="capture" data-testid="capture">
          hold <kbd>esc</kbd> to exit fullscreen
        </span>
      );
    }
    return (
      <span className="capture" data-testid="capture">
        <button
          type="button"
          className="fullscreen-button"
          // Keep keyboard focus on the editor.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void enterLockedFullscreen()}
        >
          fullscreen
        </button>{" "}
        so <kbd>ctrl</kbd>+<kbd>w</kbd> and other browser shortcuts reach vim
      </span>
    );
  }
  if (capture === "unavailable") {
    return (
      <span className="capture" data-testid="capture">
        <kbd>ctrl</kbd>+<kbd>w</kbd>, <kbd>n</kbd> and <kbd>t</kbd> reach vim in
        chrome and edge only
      </span>
    );
  }
  return null;
}
