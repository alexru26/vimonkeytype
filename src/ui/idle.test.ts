import { describe, expect, it } from "vitest";
import { idleNotice } from "./idle";

describe("idleNotice", () => {
  it("is null when every selected group makes tasks", () => {
    expect(
      idleNotice(["basic-movement", "delete-operator", "word-objects"]),
    ).toBeNull();
  });

  it("does not take yank and put as a change for dot repeat", () => {
    expect(idleNotice(["dot-repeat", "yank-put", "basic-movement"])).toBe(
      "dot repeat needs delete operator, change operator, case operators or indent too",
    );
    expect(idleNotice(["word-objects", "yank-put"])).toBeNull();
  });

  it("asks for movement for dot repeat", () => {
    expect(idleNotice(["dot-repeat", "delete-operator"])).toBe(
      "dot repeat needs a movement skill too",
    );
    expect(
      idleNotice(["dot-repeat", "delete-operator", "find-in-line"]),
    ).toBeNull();
  });

  it("names what groups without their partners need", () => {
    expect(idleNotice(["word-objects", "quote-objects"])).toBe(
      "word objects and quote objects need delete operator, change operator, yank and put, case operators, indent or characterwise visual too",
    );
    expect(idleNotice(["word-objects", "dot-repeat"])).toBe(
      "word objects needs delete operator, change operator, yank and put, case operators, indent or characterwise visual too. dot repeat needs delete operator, change operator, case operators or indent too. dot repeat needs a movement skill too",
    );
    expect(idleNotice(["insert-editing", "basic-movement"])).toBe(
      "insert-mode editing needs insert and append, open line or change operator too",
    );
  });

  it("asks for something to extend a selection with", () => {
    expect(idleNotice(["visual-char"])).toBe(
      "characterwise visual needs a movement or text objects skill too",
    );
    expect(idleNotice(["visual-char", "find-in-line"])).toBeNull();
    expect(idleNotice(["visual-extras", "basic-movement"])).toBe(
      "visual extras needs characterwise visual, linewise visual or blockwise visual too",
    );
  });
});
