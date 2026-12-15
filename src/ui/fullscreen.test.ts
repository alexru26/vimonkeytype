import { describe, expect, it } from "vitest";
import { shortcutCapture } from "./fullscreen";

const lock = (): Promise<void> => Promise.resolve();

describe("shortcutCapture", () => {
  it("uses Keyboard Lock where the browser has it and allows fullscreen", () => {
    expect(
      shortcutCapture({
        navigator: { keyboard: { lock }, platform: "Win32" },
        document: { fullscreenEnabled: true },
      }),
    ).toBe("keyboard-lock");
  });

  it("cannot lock without fullscreen, as in an iframe that disallows it", () => {
    expect(
      shortcutCapture({
        navigator: { keyboard: { lock }, platform: "Linux x86_64" },
        document: { fullscreenEnabled: false },
      }),
    ).toBe("unavailable");
  });

  it("reports the shortcuts unavailable on Windows and Linux browsers without the API", () => {
    for (const platform of ["Win32", "Linux x86_64"]) {
      expect(
        shortcutCapture({
          navigator: { platform },
          document: { fullscreenEnabled: true },
        }),
      ).toBe("unavailable");
    }
  });

  it("needs nothing on Apple platforms, where Cmd is the browser's modifier", () => {
    expect(
      shortcutCapture({
        navigator: { platform: "MacIntel" },
        document: { fullscreenEnabled: true },
      }),
    ).toBe("not-needed");
    expect(
      shortcutCapture({
        navigator: { keyboard: { lock }, platform: "MacIntel" },
        document: { fullscreenEnabled: true },
      }),
    ).toBe("not-needed");
    expect(
      shortcutCapture({
        navigator: {
          platform: "",
          userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0)",
        },
        document: {},
      }),
    ).toBe("not-needed");
  });
});
