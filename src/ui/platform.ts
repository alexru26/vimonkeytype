/** The parts of `navigator` that tell the platform. */
export interface PlatformInfo {
  platform?: string;
  userAgent?: string;
}

/**
 * macOS and iOS, where Cmd is the shortcut modifier and Option types
 * characters, so Ctrl and Option chords are free for the page.
 */
export function isApple({ platform, userAgent }: PlatformInfo): boolean {
  return /Mac|iPhone|iPad|iPod/.test(platform || userAgent || "");
}
