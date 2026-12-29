import { describe, expect, it } from "vitest";
import { toVimKey, type KeyInput } from "./keyboard";

function press(
  key: string,
  extra: Partial<KeyInput> = {},
  apple = false,
): string | null {
  return toVimKey(
    {
      key,
      code: "",
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
      ...extra,
    },
    apple,
  );
}

describe("toVimKey", () => {
  it("passes printable characters through", () => {
    expect(press("a")).toBe("a");
    expect(press("<")).toBe("<");
    expect(press(" ")).toBe(" ");
    expect(press("é")).toBe("é");
  });

  it("names special keys like vim", () => {
    expect(press("Escape")).toBe("<Esc>");
    expect(press("Enter")).toBe("<CR>");
    expect(press("Backspace")).toBe("<BS>");
    expect(press("Tab")).toBe("<Tab>");
  });

  it("turns control chords into control keys, by the physical key on other layouts", () => {
    expect(press("w", { ctrlKey: true, code: "KeyW" })).toBe("<C-w>");
    expect(press("R", { ctrlKey: true, code: "KeyR" })).toBe("<C-r>");
    expect(press("ц", { ctrlKey: true, code: "KeyW" })).toBe("<C-w>");
    expect(press("[", { ctrlKey: true, code: "BracketLeft" })).toBe("<Esc>");
    expect(press("j", { ctrlKey: true, code: "KeyJ" })).toBe("<NL>");
  });

  it("leaves alone what belongs to the browser, the app or an IME", () => {
    expect(press("Shift", { code: "ShiftLeft" })).toBeNull();
    expect(press("Control", { ctrlKey: true, code: "ControlLeft" })).toBeNull();
    expect(press("r", { altKey: true, code: "KeyR" })).toBeNull();
    // The way out of the editor without a mouse.
    expect(press("Tab", { shiftKey: true })).toBeNull();
    expect(press("Tab")).toBe("<Tab>");
    expect(press("c", { metaKey: true, code: "KeyC" })).toBeNull();
    expect(press("a", { isComposing: true })).toBeNull();
    expect(press("Process")).toBeNull();
    expect(press("Dead")).toBeNull();
    expect(press("F5", { code: "F5" })).toBeNull();
  });

  it("types the character AltGr produces", () => {
    expect(press("@", { ctrlKey: true, altKey: true, code: "KeyQ" })).toBe("@");
  });

  it("types the character Option produces on Apple keyboards", () => {
    expect(press("{", { altKey: true, code: "Digit8" }, true)).toBe("{");
    expect(press("@", { altKey: true, code: "KeyL" }, true)).toBe("@");
    expect(press("{", { altKey: true, code: "Digit8" })).toBeNull();
    expect(
      press("ArrowLeft", { altKey: true, code: "ArrowLeft" }, true),
    ).toBeNull();
    expect(press("Dead", { altKey: true, code: "KeyE" }, true)).toBeNull();
    expect(
      press("c", { metaKey: true, altKey: true, code: "KeyC" }, true),
    ).toBeNull();
  });
});
