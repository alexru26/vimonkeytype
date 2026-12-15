/**
 * Browsers keep some shortcuts for themselves: on Windows and Linux, Ctrl-w
 * closes the tab, and Ctrl-n and Ctrl-t open windows and tabs, before the
 * page sees them. Chromium browsers hand them to the page in fullscreen with
 * the Keyboard Lock API. macOS browsers use Cmd for these, so Ctrl reaches the
 * page anyway.
 */

/** The Keyboard Lock API, which TypeScript's DOM types do not include yet. */
interface Keyboard {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

/** The parts of `navigator` and `document` the detection looks at. */
export interface CaptureEnvironment {
  navigator: {
    keyboard?: Partial<Keyboard> | undefined;
    platform?: string;
    userAgent?: string;
  };
  document: { fullscreenEnabled?: boolean };
}

/**
 * How the page gets browser-reserved shortcuts such as Ctrl-w:
 * `keyboard-lock` in fullscreen, `not-needed` where the browser does not
 * reserve them (macOS and iOS), or `unavailable`.
 */
export type ShortcutCapture = "keyboard-lock" | "not-needed" | "unavailable";

function isApple({
  platform,
  userAgent,
}: CaptureEnvironment["navigator"]): boolean {
  return /Mac|iPhone|iPad|iPod/.test(platform || userAgent || "");
}

export function shortcutCapture(env: CaptureEnvironment): ShortcutCapture {
  if (
    typeof env.navigator.keyboard?.lock === "function" &&
    env.document.fullscreenEnabled === true
  ) {
    return "keyboard-lock";
  }
  return isApple(env.navigator) ? "not-needed" : "unavailable";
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
