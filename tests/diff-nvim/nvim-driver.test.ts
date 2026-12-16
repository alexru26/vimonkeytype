import { afterAll, describe, expect, it } from "vitest";
import { createNvimDriver, toMode } from "./nvim-driver";

describe("Neovim driver", () => {
  const nvim = createNvimDriver();

  afterAll(async () => {
    await nvim.close();
  });

  it("runs a normal-mode command", async () => {
    const result = await nvim.run({
      lines: ["hello brave world"],
      cursor: { line: 0, col: 6 },
      keys: "dw",
    });
    expect(result).toMatchObject({
      lines: ["hello world"],
      cursor: { line: 0, col: 6 },
      mode: "normal",
    });
  });

  it("reports the registers", async () => {
    const result = await nvim.run({
      lines: ["one two", "three"],
      cursor: { line: 0, col: 0 },
      keys: "dwjyy",
    });
    expect(result.registers['"']).toEqual({ type: "V", lines: ["three"] });
    expect(result.registers["0"]).toEqual({ type: "V", lines: ["three"] });
    expect(result.registers["-"]).toEqual({ type: "v", lines: ["one "] });
    expect(result.registers["1"]).toEqual({ type: "", lines: [] });
  });

  it("rejects a state it cannot read, mid-command", async () => {
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "d2" }),
    ).rejects.toThrow(/blocked/);
  });

  it("reports operator-pending mode", async () => {
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "d" }),
    ).resolves.toMatchObject({ mode: "operator-pending" });
  });

  it("understands key notation like <Esc>", async () => {
    const result = await nvim.run({
      lines: ["return total"],
      cursor: { line: 0, col: 0 },
      keys: "A + 1<Esc>",
    });
    expect(result).toMatchObject({
      lines: ["return total + 1"],
      cursor: { line: 0, col: 15 },
      mode: "normal",
    });
  });

  it("reports the mode the keys end in", async () => {
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "ix" }),
    ).resolves.toMatchObject({ lines: ["xabc"], mode: "insert" });
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "vl" }),
    ).resolves.toMatchObject({ cursor: { line: 0, col: 1 }, mode: "visual" });
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "V" }),
    ).resolves.toMatchObject({ mode: "visual-line" });
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "<C-v>" }),
    ).resolves.toMatchObject({ mode: "visual-block" });
    await expect(
      nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "Rz" }),
    ).resolves.toMatchObject({ lines: ["zbc"], mode: "replace" });
  });

  it("starts every case from a clean buffer, even after insert mode", async () => {
    await nvim.run({
      lines: ["first", "case"],
      cursor: { line: 1, col: 0 },
      keys: "ddiunfinished",
    });
    const result = await nvim.run({
      lines: ["second"],
      cursor: { line: 0, col: 0 },
      keys: "x",
    });
    expect(result).toMatchObject({
      lines: ["econd"],
      cursor: { line: 0, col: 0 },
      mode: "normal",
    });
  });

  it("does not carry registers over from an earlier case", async () => {
    await nvim.run({
      lines: ["abc"],
      cursor: { line: 0, col: 0 },
      keys: "yiw",
    });
    const result = await nvim.run({
      lines: ["x"],
      cursor: { line: 0, col: 0 },
      keys: "P",
    });
    expect(result).toMatchObject({
      lines: ["x"],
      cursor: { line: 0, col: 0 },
      mode: "normal",
    });
  });

  it("does not carry a q recording over from an earlier case", async () => {
    await nvim.run({ lines: ["abc"], cursor: { line: 0, col: 0 }, keys: "qa" });
    const result = await nvim.run({
      lines: ["abcd"],
      cursor: { line: 0, col: 0 },
      keys: "qbxq@b",
    });
    expect(result).toMatchObject({
      lines: ["cd"],
      cursor: { line: 0, col: 0 },
      mode: "normal",
    });
  });

  it("does not let u undo the initial buffer contents", async () => {
    const result = await nvim.run({
      lines: ["keep me"],
      cursor: { line: 0, col: 0 },
      keys: "xu",
    });
    expect(result.lines).toEqual(["keep me"]);
  });

  it("uses string-index columns for non-ASCII text", async () => {
    const result = await nvim.run({
      lines: ["café olé x"],
      cursor: { line: 0, col: 3 },
      keys: "w",
    });
    expect(result.cursor).toEqual({ line: 0, col: 5 });
    await expect(
      nvim.run({
        lines: ["café olé x"],
        cursor: { line: 0, col: 3 },
        keys: "x",
      }),
    ).resolves.toMatchObject({ lines: ["caf olé x"] });
  });

  it("applies Neovim default mappings (Y yanks to end of line)", async () => {
    const result = await nvim.run({
      lines: ["abc def"],
      cursor: { line: 0, col: 4 },
      keys: "Yp",
    });
    expect(result.lines).toEqual(["abc ddefef"]);
  });

  it("rejects a cursor outside the buffer", async () => {
    await expect(
      nvim.run({ lines: ["one"], cursor: { line: 3, col: 0 }, keys: "x" }),
    ).rejects.toThrow("outside the buffer");
  });
});

describe("toMode", () => {
  it.each([
    ["n", "normal"],
    ["niI", "normal"],
    ["no", "operator-pending"],
    ["nov", "operator-pending"],
    ["i", "insert"],
    ["ic", "insert"],
    ["R", "replace"],
    ["Rv", "replace"],
    ["v", "visual"],
    ["V", "visual-line"],
    ["\x16", "visual-block"],
    ["c", "cmdline"],
  ] as const)("maps %j to %s", (code, mode) => {
    expect(toMode(code)).toBe(mode);
  });

  it("throws on unknown modes", () => {
    expect(() => toMode("t")).toThrow("Unsupported Neovim mode");
  });
});
