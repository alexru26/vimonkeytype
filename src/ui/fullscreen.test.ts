import { describe, expect, it } from "vitest";
import {
  keptNotice,
  shortcutCapture,
  shortcutNote,
  unavailableSkills,
} from "./fullscreen";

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

describe("skills with keys the browser keeps", () => {
  it("are out of reach only where nothing passes those keys on", () => {
    expect([...unavailableSkills("unavailable")]).toEqual(["insert-editing"]);
    expect(unavailableSkills("keyboard-lock").size).toBe(0);
    expect(unavailableSkills("not-needed").size).toBe(0);
    expect(unavailableSkills(null).size).toBe(0);
  });

  it("explain an empty test when nothing else is chosen", () => {
    const only = ["insert-editing"] as const;
    expect(keptNotice(only, "unavailable")).toMatch(
      /keeps ctrl-w.*insert-mode editing/,
    );
    expect(keptNotice(only, "keyboard-lock")).toBeNull();
    expect(keptNotice([], "unavailable")).toBeNull();
    expect(keptNotice(["insert-append", ...only], "unavailable")).toBeNull();
  });

  it("say so, and where fullscreen helps", () => {
    expect(shortcutNote("insert-editing", "unavailable")).toMatch(/chrome/);
    expect(shortcutNote("insert-editing", "keyboard-lock")).toMatch(
      /fullscreen/,
    );
    expect(shortcutNote("insert-editing", "not-needed")).toBeNull();
    expect(shortcutNote("word-motions", "unavailable")).toBeNull();
  });
});
