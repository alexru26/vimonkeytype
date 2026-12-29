<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.png">
  <img alt="vimonkeytype" src=".github/assets/banner-dark.png">
</picture>

Practice vim and neovim commands until they become muscle memory, in the style of monkeytype.

**[Start practicing!](https://alexru26.github.io/vimonkeytype/)**

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/practice-light.png">
  <img alt="A task in the editor. The text to delete is marked in red, and the hint below shows the keys d, i and (" src=".github/assets/practice-dark.png">
</picture>

## Features

- **Choose your skills**, including movement, insertion, editing, text objects, visual, registers, ex commands, and the surround plugin.
- **Choose a test** by time or goal on code, prose or your own texts.
- **Hints** show the fewest keys for each task.
- **Stats** show your speed, personal bests and trends for each skill.
- **Make it yours** with your key mappings from your vimrc and seven color palettes.

Everything stays in your browser. There is no account and no server, and you can export a backup as one file.

## Browsers

Chrome and Edge work best on Windows and Linux. It is recommended that you use fullscreen there so that certain commands work. On macOS, every skill works in every browser, Safari included.

## How it works

The site is built with [Next.js](https://nextjs.org), [React](https://react.dev) and TypeScript, and exported as static files.

- **The editor** (`src/vim`) is a port of Neovim's own code to TypeScript. The tests run the same keys in both and compare the results.
- **Tasks** (`src/tasks`) are made from a text and the skills you chose, such as a word to delete or a place to move to.
- **Hints** (`src/solver`) come from a search for the fewest keys that solve the task. It tries commands in the real editor, so a hint always does what it shows.
- **A web worker** (`src/worker`) makes and solves the tasks in the background, so typing stays smooth.
- **Your data** (`src/storage`) is kept in the browser with IndexedDB and localStorage.

[Vitest](https://vitest.dev) runs the unit and Neovim tests, and [Playwright](https://playwright.dev) tests the site in Chromium, Firefox and WebKit.

## Development

Needs Node 22 or newer, pnpm, and `nvim` 0.11 or newer for the tests that compare the vim engine with Neovim.

```sh
pnpm install
pnpm dev        # http://localhost:3000
pnpm check      # lint, format, types, unit and Neovim tests
pnpm test:e2e   # browser tests against the static build
```

Found a command that behaves differently from Neovim? Please [open an issue](https://github.com/alexru26/vimonkeytype/issues).

## License

[Apache 2.0](LICENSE). Parts are ported from [Neovim](https://github.com/neovim/neovim) (Apache 2.0 and Vim license) and [nvim-surround](https://github.com/kylechui/nvim-surround) (MIT). See [all licenses](public/licenses.txt).

Inspired by [monkeytype](https://monkeytype.com). Not affiliated with monkeytype, Vim or Neovim.
