import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  SETTINGS_KEY,
  cursor,
  open,
  presetSettings,
  press,
  seedRandom,
  waitForReady,
} from "./practice";
import { storeResults } from "./results-data";

const mappings = (page: Page) =>
  page.getByRole("textbox", { name: "key mappings" });

/** To another page as people get there, which keeps the settings in place. */
async function visit(page: Page, name: string): Promise<void> {
  await page
    .getByRole("navigation", { name: "pages" })
    .getByRole("link", { name })
    .click();
}

/** Chooses a file as a backup, once the page can take one. */
async function chooseBackup(
  page: Page,
  name: string,
  buffer: Buffer,
): Promise<void> {
  // Playwright gives files to an input even while it is disabled.
  await expect(
    page.getByRole("button", { name: "import a backup" }),
  ).toBeEnabled();
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: "application/json", buffer });
}

test("a palette is remembered, on every page and before the first paint", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/settings/");
  await expect(page).toHaveTitle("settings - vimonkeytype");
  const body = page.locator("body");
  await expect(body).toHaveCSS("background-color", "rgb(15, 25, 31)");
  await page.getByRole("radio", { name: "gruvbox" }).check();
  await expect(body).toHaveCSS("background-color", "rgb(40, 40, 40)");
  await page.goto("/");
  await expect(body).toHaveCSS("background-color", "rgb(40, 40, 40)");
  // The theme still picks between its light and dark versions.
  await page.getByRole("radio", { name: "light" }).click();
  await expect(body).not.toHaveCSS("background-color", "rgb(40, 40, 40)");
});

test("key mappings from a vimrc work in a test", async ({ page }) => {
  // The first task adds text at the end of the cursor's line.
  await seedRandom(page, 27);
  await presetSettings(page, {
    groups: ["basic-movement", "line-positions", "insert-append"],
  });
  await page.goto("/settings/");
  await mappings(page).fill(
    'let mapleader = " "\nnnoremap <leader>e $\ninoremap jk <Esc>',
  );
  await expect(page.getByTestId("mappings-status")).toHaveText(
    "2 mappings in use",
  );
  await visit(page, "practice");
  await waitForReady(page);
  const mode = page.getByTestId("mode");
  await press(page, "i");
  await expect(mode).toHaveText("INSERT");
  await press(page, "j", "k");
  await expect(mode).toHaveText("NORMAL");

  // The leader waits for the rest of its mapping, then goes to the line's end.
  await press(page, "0", " ", "e");
  await expect(page.getByTestId("ghost")).toBeVisible();
  const afterCursor = () =>
    cursor(page).evaluate((element) => {
      const text = element
        .closest('[data-testid="row"]')
        ?.querySelector(".text");
      const range = document.createRange();
      range.selectNodeContents(text!);
      range.setStartAfter(element);
      const rest = range.cloneContents();
      // What the task wants added is drawn in the line, but not part of it.
      for (const ghost of rest.querySelectorAll('[data-testid="ghost"]'))
        ghost.remove();
      return rest.textContent?.trim();
    });
  await expect.poll(afterCursor).toBe("");
});

test("lines that are not mappings are named with their problem", async ({
  page,
}) => {
  await page.goto("/settings/");
  await mappings(page).fill("nnoremap H ^\nset number\nnnoremap <F2> dd");
  const status = page.getByTestId("mappings-status");
  await expect(status).toContainText("1 mapping in use");
  await expect(status.getByRole("listitem")).toHaveCount(2);
  await expect(status.getByRole("listitem").first()).toContainText("line 2");
  // Saved as typed.
  await page.reload();
  await expect(mappings(page)).toHaveValue(/set number/);
});

test("a backup brings everything to another browser, once", async ({
  page,
  browser,
}) => {
  await storeResults(page, [
    { day: 1, tpm: 10 },
    { day: 2, tpm: 20 },
  ]);
  await visit(page, "settings");
  await page.getByRole("radio", { name: "gruvbox" }).check();
  await mappings(page).fill("nnoremap H ^");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "export a backup" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^vimonkeytype-\d{4}-\d\d-\d\d\.json$/,
  );
  const buffer = await readFile(await download.path());

  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto("/settings/");
  const status = other.getByTestId("backup-status");
  await chooseBackup(other, "b.json", buffer);
  await expect(status).toContainText("this backup has 2 tests");
  // Nothing changes before it is confirmed.
  await expect(mappings(other)).toHaveValue("");
  await other.getByRole("button", { name: "import", exact: true }).click();
  await expect(status).toHaveText("added 2 tests");
  await expect(mappings(other)).toHaveValue("nnoremap H ^");
  await expect(other.getByRole("radio", { name: "gruvbox" })).toBeChecked();

  await chooseBackup(other, "b.json", buffer);
  await other.getByRole("button", { name: "import", exact: true }).click();
  await expect(status).toHaveText("added nothing new");
  await visit(other, "stats");
  await expect(other.getByTestId("history").locator("tbody tr")).toHaveCount(2);
  await context.close();
});

test("a backup without readable settings leaves the ones here", async ({
  page,
}) => {
  await page.goto("/settings/");
  await page.getByRole("radio", { name: "gruvbox" }).check();
  await page.getByRole("radio", { name: "dark" }).click();
  await mappings(page).fill("nnoremap H ^");
  await chooseBackup(
    page,
    "b.json",
    Buffer.from(
      JSON.stringify({
        app: "vimonkeytype",
        version: 1,
        settings: { version: 99 },
        palette: "unheard of",
      }),
    ),
  );
  const status = page.getByTestId("backup-status");
  await expect(status).toContainText("1 item that cannot be read");
  await expect(status).not.toContainText("replaces");
  await page.getByRole("button", { name: "import", exact: true }).click();
  await expect(status).toHaveText("added nothing new");
  await expect(mappings(page)).toHaveValue("nnoremap H ^");
  await expect(page.getByRole("radio", { name: "gruvbox" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the toggles work with the keyboard on every page", async ({ page }) => {
  await page.goto("/settings/");
  const radio = (name: string) =>
    page.getByRole("radio", { name, exact: true });
  // Prerendered, no choice is known yet.
  await expect(radio("system")).toBeChecked();
  await page.getByRole("link", { name: "settings" }).focus();
  await page.keyboard.press("Tab");
  await expect(radio("system")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(radio("light")).toBeFocused();
  await expect(radio("light")).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(radio("dark")).toBeChecked();
  // On to the colors, then to the editor, with one stop for each.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(radio("neovim")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(radio("vim")).toBeFocused();
  await expect(radio("vim")).toBeChecked();

  await page.goto("/stats/");
  await expect(radio("dark")).toBeChecked();
  await page.getByRole("link", { name: "settings" }).focus();
  await page.keyboard.press("Tab");
  await expect(radio("dark")).toBeFocused();

  await open(page);
  await page.getByRole("link", { name: "settings" }).focus();
  await page.keyboard.press("Tab");
  await expect(radio("vim")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("textbox", { name: /^Vim editor/ }),
  ).toBeFocused();
});

test("tabs keep each other's settings, and never cut a test short", async ({
  page,
  context,
}) => {
  await presetSettings(page, {});
  await open(page);
  const other = await context.newPage();
  await other.goto("/settings/");
  await mappings(other).fill("nnoremap H ^");
  const otherHints = other.getByRole("checkbox", { name: "show hints" });
  const hints = page.getByRole("button", { name: "hints", exact: true });
  await waitForReady(page);
  await hints.click();
  await expect(otherHints).not.toBeChecked();
  await expect(mappings(other)).toHaveValue("nnoremap H ^");
  await other.reload();
  await expect(mappings(other)).toHaveValue("nnoremap H ^");

  // A test someone has started goes on, and the next one has the change.
  await waitForReady(page);
  await press(page, "2");
  await other.evaluate(() => {
    const key = "vimonkeytype.settings";
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
    const sources = ["prose"];
    localStorage.setItem(key, JSON.stringify({ ...stored, sources }));
  });
  await otherHints.check();
  await expect(hints).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(500);
  await expect(page.locator(".practice")).toHaveAttribute(
    "data-phase",
    "running",
  );
  await expect(page.getByTestId("showcmd")).toHaveText("2");
  await expect(page.getByTestId("hint-step")).toHaveCount(0);
  await press(page, "Alt+r");
  await waitForReady(page);
  await expect(page.getByTestId("hint-step").first()).toBeVisible();
});

test("settings last for the visit when site data is blocked", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
  });
  await page.goto("/settings/");
  await mappings(page).fill("nnoremap H ^");
  const hints = page.getByRole("checkbox", { name: "show hints" });
  await hints.uncheck();
  await visit(page, "stats");
  await visit(page, "settings");
  await expect(hints).not.toBeChecked();
  await expect(mappings(page)).toHaveValue("nnoremap H ^");
});

test("nothing can be entered before the page would keep it", async ({
  page,
}) => {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/settings/", { waitUntil: "domcontentloaded" });
  const hints = page.getByRole("checkbox", { name: "show hints" });
  await expect(mappings(page)).toBeDisabled();
  await expect(hints).toBeDisabled();
  await expect(page.getByRole("radio", { name: "gruvbox" })).toBeDisabled();
  release();
  await mappings(page).fill("nnoremap H ^");
  await hints.uncheck();
  await expect(page.getByTestId("mappings-status")).toHaveText(
    "1 mapping in use",
  );
  await page.reload();
  await expect(mappings(page)).toHaveValue("nnoremap H ^");
  await expect(hints).not.toBeChecked();
});

test("a file that is no backup is refused", async ({ page }) => {
  await page.goto("/settings/");
  const status = page.getByTestId("backup-status");
  const give = (text: string) =>
    chooseBackup(page, "notes.json", Buffer.from(text));
  await give("hello");
  await expect(status).toHaveText("notes.json is not a backup of this site");
  await give('{"app":"vimonkeytype","version":99}');
  await expect(status).toContainText("newer version");
});

test("hints and the editor are the same settings as on the practice page", async ({
  page,
}) => {
  await open(page);
  await visit(page, "settings");
  await page.getByRole("checkbox", { name: "show hints" }).uncheck();
  await page.getByRole("radio", { name: "vim", exact: true }).click();
  await visit(page, "practice");
  await waitForReady(page);
  await expect(page.getByTestId("hint-step")).toHaveCount(0);
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? "{}"),
      SETTINGS_KEY,
    ),
  ).toMatchObject({ hints: false, flavor: "vim" });
});

test("the licenses can be read from the settings page", async ({ page }) => {
  await page.goto("/settings/");
  await page.getByRole("link", { name: "licenses" }).click();
  await expect(page).toHaveURL(/\/licenses\.txt$/);
  await expect(page.locator("body")).toContainText("VIM LICENSE");
});

test("the settings page fits narrow screens", async ({ page }) => {
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto("/settings/");
    await expect(mappings(page)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
  }
});
