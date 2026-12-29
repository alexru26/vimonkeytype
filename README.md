# vimonkeytype

Practice vim and neovim commands until they become muscle memory, in the style of monkeytype.

- Pick the skills to practice, from `hjkl` to macros, `:g` and surrounds, or a preset.
- Tests by time, by goal, or without end, on code, prose or your own texts.
- Hints show the fewest keys for each task.
- Results, personal bests and trends for each skill.
- Your key mappings, color palettes, and a backup of everything as one file.

Everything stays in your browser. There is no account and no server.

## Development

Needs Node 22 or newer, pnpm, and `nvim` 0.11 or newer for the tests that compare the vim engine with Neovim.

```sh
pnpm install
pnpm dev        # http://localhost:3000
pnpm check      # lint, format, types, unit and Neovim tests
pnpm test:e2e   # browser tests against the static build
```

## Hosting

`pnpm build` writes a static site to `out/`, which any static host can serve from the root of a domain. `public/_headers` sets caching and security headers on Cloudflare Pages and Netlify.

On Cloudflare Pages, connect the repository with the build command `pnpm build`, the output directory `out` and `NODE_VERSION` set to `22`.

Serve it over HTTPS. On Windows and Linux, Chrome and Edge only pass `Ctrl-w` and other shortcuts of their own to the page in fullscreen on a secure site. Other browsers there never do, so insert-mode editing is turned off in them.
