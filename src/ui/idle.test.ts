import { describe, expect, it } from "vitest";
import { idleNotice } from "./idle";

describe("idleNotice", () => {
  it("is null when every selected group makes tasks", () => {
    expect(
      idleNotice(["basic-movement", "delete-operator", "word-objects"]),
    ).toBeNull();
  });

  it("names what groups without their partners need", () => {
    expect(idleNotice(["word-objects", "dot-repeat"])).toBe(
      "word objects and dot repeat need delete operator, change operator, yank and put, case operators or indent too",
    );
    expect(idleNotice(["insert-editing", "basic-movement"])).toBe(
      "insert-mode editing needs insert and append, open line or change operator too",
    );
  });
});
