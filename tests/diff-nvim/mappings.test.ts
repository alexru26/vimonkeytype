/**
 * Differential tests of key mappings: the same vimrc lines and keys in the
 * engine and in Neovim. Cases never end while keys wait for the rest of a
 * mapping, since Neovim then waits for 'timeoutlen'.
 *
 * Macros are left out. Neovim records the keys typed and maps them again when
 * a register runs, while the engine records what the mappings typed.
 */
import { describe, it } from "vitest";
import { expectSameAsNvim } from "./cases";
import type { CaseOptions } from "./editor-driver";

const LINES = [
  "one two three four",
  "  if (a, b) { return c; }",
  "five six seven eight",
  "",
  "nine ten jk eleven",
  "twelve",
];

/** Vimrc lines, and keys to type with them. */
const CASES: readonly (readonly [string, readonly string[]])[] = [
  [
    "inoremap jk <Esc>",
    ["ihello jk", "ijjk", "ij jkx", "ijxjk", "cwnewjkw.", "Aendjkuix<Esc>"],
  ],
  [
    "inoremap jk <Esc>\ninoremap jj <Esc>:s/o/0/g<CR>",
    ["ihojj", "ojjkjk", "iajbjk"],
  ],
  [
    "nnoremap H ^\nnnoremap L $\nxnoremap L $\nonoremap L $",
    ["jLx", "jLHx", "dL", "vLd", "v2Ld", "yLP", "fLx", "rL", "2Lx"],
  ],
  ["noremap j gg\nnoremap k G", ["jx", "kx", "dk", "dj", "vkd", "3jx"]],
  [
    'let mapleader = " "\nnnoremap <leader>d "_dd\nnnoremap <Leader>y yyp',
    ["<Space>d", "yyj<Space>dp", "<Space>y.", "3<Space>d"],
  ],
  [
    'let mapleader = "\\<Space>"\nnnoremap <leader>s :s/o/0/g<CR>\nnnoremap <leader>so dd',
    ["<Space>sx", "<Space>so", "j<Space>sw"],
  ],
  ["nnoremap <leader>x dw", ["\\xx", "w2\\x"]],
  // A mapping that starts with its own keys, and recursive ones.
  ["nmap x xw", ["x", "2xx"]],
  ["imap jk jkx\nimap k y", ["ijk<Esc>", "ijkjk<Esc>"]],
  ["nmap wx wxl\nnmap x dd", ["wx", "jwx"]],
  ["nnoremap x xw", ["xx"]],
  ["nmap a b\nnmap b w", ["wax", "bx"]],
  ["nnoremap a b\nnnoremap b w", ["wax", "bx"]],
  ["nmap a b\nnmap b a", ["wax", "x"]],
  ["nnoremap ; :\nnnoremap : ;", ["fo:x", ";s/one/1/<CR>"]],
  ["nnoremap s <Nop>\nnnoremap Q <nop>", ["sx", "Qx", "wsix<Esc>"]],
  // A command that fails drops the rest of its mapping.
  ["nnoremap X fzdd", ["X", "Xx"]],
  ["nnoremap X hx", ["X", "wX"]],
  ["nnoremap X :s/none/x/<CR>dd", ["X"]],
  // The longest mapping wins, and keys that match none are typed as they are.
  [
    "nnoremap gg dd\nnnoremap ggg yyp\nnnoremap gx x",
    ["ggg", "gx", "ggx", "gJ"],
  ],
  ["nnoremap 0 ^\nnnoremap 1 $", ["jw0x", "j1x", "20lx", "j10lx"]],
  // The keys a command waits for are not mapped, the motion after it is.
  ["noremap w b\nnoremap e w", ["wx", "ex", "dex", "diwx", "fex", "ciwz<Esc>"]],
  ['nnoremap p "0p\nnnoremap a x', ["yiwwdiwp", '"ayiw"ap', "wax"]],
  ["vnoremap < <gv\nvnoremap > >gv", ["V>>d", "Vj><lt>d"]],
  ["map <C-j> 5j\nmap <C-k> <C-u>", ["<C-j>x", "d<C-j>", "G<C-k>x"]],
  ["imap ,, <Esc>A;<Esc>", ["ix,,", "ox,,j"]],
  ["ino ( ()<Left>", ["ia"]],
  ["nn <silent> <buffer> gh ^\nono ih iw", ["jgg", "jghx", "dih", "cihx<Esc>"]],
  ["inoremap <C-d> <C-w>", ["Aone two<C-d>x<Esc>"]],
  ["nnoremap Y y$\nnnoremap U <C-r>", ["wYP", "xxuuUw"]],
  ["nnoremap D dd \nnnoremap <Bar> 3l", ["D", "|x"]],
  ['"nnoremap x dd\n  nnoremap X dd', ["x", "X"]],
  ["nnoremap x dd\nnnoremap x D", ["wx"]],
  ["map x l\nonoremap x w\nnnoremap x $", ["x", "dx", "vxd"]],
];

const OPTIONS: readonly CaseOptions[] = [{}, { flavor: "vim" }];

describe.concurrent("mappings", () => {
  for (const options of OPTIONS) {
    for (const [vimrc, keyLists] of CASES) {
      for (const keys of keyLists) {
        it(`${options.flavor ?? "neovim"}: ${JSON.stringify(vimrc)} ${keys}`, () =>
          expectSameAsNvim({
            lines: [...LINES],
            cursor: { line: 0, col: 4 },
            keys,
            options,
            vimrc,
          }));
      }
    }
  }
});
