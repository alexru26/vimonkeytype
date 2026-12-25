import { spawn } from "node:child_process";
import { attach, type NeovimClient } from "neovim";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileRegex, execRegex } from "@/vim/regex";
import { TEXTS } from "./corpus";

/**
 * The regex engine against Neovim's `matchstrpos()`, on every line of the
 * corpus. Patterns the engine refuses as unsupported are left out; for the
 * rest, Neovim must find the same match, or give the same error.
 */

let nvim: NeovimClient;
let stop: () => void;

beforeAll(async () => {
  const proc = spawn(
    "nvim",
    ["--embed", "--headless", "--clean", "-n", "-i", "NONE"],
    {
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  await new Promise<void>((resolve, reject) => {
    proc.once("spawn", resolve);
    proc.once("error", reject);
  });
  nvim = attach({ proc });
  stop = () => proc.kill();
});

afterAll(() => stop());

const MATCH_LUA = `
local pats, lines, ic = ...
vim.o.ignorecase = ic
local out = {}
for _, pat in ipairs(pats) do
  local row = {}
  for _, line in ipairs(lines) do
    local ok, res = pcall(vim.fn.matchstrpos, line, pat)
    if ok then
      table.insert(row, { res[2], res[3] })
    else
      table.insert(row, tostring(res):match("E%d+") or tostring(res))
    end
  end
  table.insert(out, row)
end
return out
`;

function byteCol(line: string, col: number): number {
  return new TextEncoder().encode(line.slice(0, col)).length;
}

const LINES = [...new Set(Object.values(TEXTS).flat())].filter(
  (line) => !line.includes("\0"),
);

async function compare(
  patterns: readonly string[],
  ignorecase = false,
): Promise<void> {
  const supported = patterns.filter((pattern) => {
    const result = compileRegex(pattern, { ignorecase });
    return result.ok || /^E\d+/.test(result.error);
  });
  const rows = (await nvim.lua(MATCH_LUA, [supported, LINES, ignorecase])) as (
    [number, number] | string
  )[][];
  supported.forEach((pattern, p) => {
    const result = compileRegex(pattern, { ignorecase });
    LINES.forEach((line, l) => {
      const want = rows[p]?.[l];
      let got: [number, number] | string;
      if (!result.ok) got = /^E\d+/.exec(result.error)?.[0] ?? result.error;
      else {
        const match = execRegex(result.regex, line, 0);
        got = match
          ? [byteCol(line, match.start), byteCol(line, match.end)]
          : [-1, -1];
      }
      expect(got, `/${pattern}/ on ${JSON.stringify(line)}`).toEqual(want);
    });
  });
}

const PATTERNS = [
  "a",
  "in",
  "e.",
  "x*",
  "ab*c",
  "o\\+",
  "fo\\=",
  "fo\\?r",
  "[abc]",
  "[^a-z ]",
  "[a-]",
  "[]x]",
  "[-x]",
  "[[:alpha:]]\\+",
  "[[:digit:][:space:]]\\{2,}",
  "[[:upper:]]",
  "[[:punct:]]",
  "[\\]]",
  "[\\t ]",
  "[a-c",
  "^\\s*",
  "^.",
  "$",
  ";$",
  "\\<\\w",
  "\\w\\>",
  "\\<in\\>",
  "\\<\\k\\+\\>",
  "\\s\\+$",
  "\\d\\+",
  "\\D\\+",
  "\\x\\{2}",
  "\\a\\A",
  "\\l\\u",
  "\\h\\w*",
  "\\(a\\|e\\)\\1",
  "\\(\\w\\)\\1",
  "\\%(in\\|on\\)t",
  "\\(x\\)\\@=",
  "a\\|b",
  "\\(foo\\|in\\|e\\)",
  "e\\{-1,}",
  "e\\{-}x",
  ".\\{-}e",
  ".*e",
  ".\\{2,3}",
  "\\w\\{3}",
  "\\w\\{,2}",
  "\\w\\{3,1}",
  "\\w\\{-3,1}",
  "\\w\\{}",
  "o\\zsn",
  "i\\zen",
  "\\zs.\\ze.$",
  "\\v(a|e)+",
  "\\v<\\w+>",
  "\\v\\d{2,}",
  "\\vin|on",
  "\\V.",
  "\\V\\.",
  "\\Ma*",
  "\\M\\.",
  "\\cIN",
  "\\Cin",
  "IN\\c",
  "*",
  "^*",
  "\\(*\\)",
  "a**",
  "a*\\+",
  "a\\=\\?",
  "\\(",
  "\\)",
  "\\%(",
  "a\\{2",
  "\\1",
  "\\(a\\)\\2",
  "~",
  "\\{",
  "\\v{",
  "\\v(",
  "[z-a]",
  "日",
  "é",
  "\\a\\+é",
  "[é日]",
  "\\S\\+",
  "\\_^.",
  "x\\_$",
  "\\i\\+",
  "\\f\\+",
  "\\p\\+",
  "\\o\\+",
  "\\X\\+",
  "a$b",
  "^^",
  "a^",
  "\\$",
  "\\^",
  "\\.",
  "\\*",
  "\\[",
  "\\/",
  "\\t",
  "\\e",
  "[[:alnum:]_]\\+",
  "[^[:space:]]\\+",
  "\\(\\(a\\)\\|b\\)\\+",
  "\\(\\w\\+\\)\\s\\+\\1",
  "\\(.\\)\\(.\\).\\2\\1",
];

describe("regex engine matches Neovim", () => {
  it("on the listed patterns", async () => {
    await compare(PATTERNS);
  });

  it("with 'ignorecase'", async () => {
    await compare(
      [
        "A",
        "IN",
        "[A-Z]\\+",
        "\\Cin",
        "\\u",
        "\\(e\\).*\\1",
        "É",
        "[[:upper:]]",
      ],
      true,
    );
  });

  it("on random patterns", async () => {
    const atoms = [
      ..."aeinot ().;{}é".split(""),
      ".",
      "\\w",
      "\\s",
      "\\S",
      "\\d",
      "\\a",
      "[a-z]",
      "[^ ]",
      "\\<",
      "\\>",
      "^",
      "$",
      "\\(",
      "\\)",
      "\\|",
      "\\%(",
      "\\zs",
      "\\ze",
      "\\1",
      "\\2",
      "[[:upper:]]",
      "[^[:alnum:]]",
      "[a-e0-9_]",
      "\\k",
      "\\h",
      "\\x",
      "\\c",
      "\\%(a\\|\\)",
      "\\_^",
      "\\_$",
      "🎉",
      "日",
      "*",
      "~",
      "\\{2}",
      "<",
      ">",
      "=",
      "?",
      "{",
      "|",
    ];
    const multis = [
      "",
      "",
      "",
      "*",
      "\\+",
      "\\=",
      "\\?",
      "\\{-}",
      "\\{1,2}",
      "\\{-1,}",
      "\\{2}",
      "\\{,1}",
    ];
    let seed = Number(process.env.FUZZ_SEED ?? 20261223);
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x80000000;
    };
    const pick = <T>(items: readonly T[]): T =>
      items[Math.floor(next() * items.length)] as T;
    const runs = Number(process.env.FUZZ_RUNS ?? 300);
    const patterns = Array.from({ length: runs }, () => {
      let pattern = next() < 0.2 ? "\\v" : "";
      const atomsCount = 1 + Math.floor(next() * 5);
      for (let n = 0; n < atomsCount; n++) {
        let atom = pick(atoms);
        if (
          pattern.startsWith("\\v") &&
          atom.startsWith("\\") &&
          "(|%)".includes(atom[1] ?? "")
        )
          atom = atom.slice(1);
        pattern += atom + pick(multis);
      }
      return pattern;
    });
    await compare(patterns);
  });
});
