import { expect, test, type Page } from "@playwright/test";
import {
  SETTINGS_KEY,
  open,
  presetSettings,
  press,
  rows,
  solveTask,
  storedResults,
  waitForReady,
} from "./practice";

const bar = (page: Page) => page.getByTestId("test-bar");
const panel = (page: Page) => page.getByRole("dialog", { name: "texts" });
const source = (page: Page) => panel(page).locator("textarea");
const own = (page: Page) => page.getByTestId("own-texts").locator("li");

async function openTexts(page: Page): Promise<void> {
  await bar(page).getByRole("button", { name: "texts", exact: true }).click();
  await expect(panel(page)).toBeVisible();
}

async function closeTexts(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await waitForReady(page);
}

/** Chooses these sources only, by their names. */
async function choose(page: Page, ...names: string[]): Promise<void> {
  await panel(page).getByRole("button", { name: "none" }).click();
  for (const name of names)
    await panel(page).getByRole("checkbox", { name }).check();
}

async function addText(
  page: Page,
  text: string,
  { name = "", language = "" } = {},
): Promise<void> {
  await panel(page).getByRole("button", { name: "add a text" }).click();
  await source(page).fill(text);
  if (name) await panel(page).getByLabel("name").fill(name);
  if (language)
    await panel(page).getByLabel("language").selectOption({ label: language });
  await panel(page).getByRole("button", { name: "save" }).click();
  await expect(source(page)).toHaveCount(0);
}

/** The text in the editor, without its line numbers. */
const shown = (page: Page) =>
  rows(page)
    .locator(".text")
    .evaluateAll((cells) => cells.map((c) => c.textContent.trimEnd()));

test("a person's own text is saved, practiced on and kept", async ({
  page,
}) => {
  await presetSettings(page, {
    test: { mode: "goal", kind: "tasks", count: 2 },
  });
  await open(page);
  await openTexts(page);
  await addText(page, "func add(a, b int) int {\n\treturn a + b\n}\n", {
    name: "adding",
    language: "Go",
  });
  await expect(own(page)).toHaveText(/adding\s*Go, 3 lines/);
  await expect(page.getByTestId("texts-counter")).toHaveText("1/50");
  await choose(page, "your own texts");
  await closeTexts(page);
  expect((await shown(page)).slice(0, 3)).toEqual([
    "func add(a, b int) int {",
    "    return a + b",
    "}",
  ]);
  await solveTask(page);
  await solveTask(page);
  await expect(page.getByTestId("results")).toBeVisible();
  await expect.poll(async () => (await storedResults(page)).length).toBe(1);
  expect((await storedResults(page))[0]).toMatchObject({ sources: ["own"] });
});

test("own texts and the sources chosen are still there after a reload", async ({
  page,
}) => {
  await open(page);
  await openTexts(page);
  await addText(page, "one two three four\nfive six seven eight");
  await choose(page, "your own texts");
  await closeTexts(page);
  await page.reload();
  await waitForReady(page);
  expect((await shown(page))[0]).toBe("one two three four");
  await openTexts(page);
  // Without a name it goes by its first line.
  await expect(own(page)).toHaveText(
    /one two three four\s*plain text, 2 lines/,
  );
  await expect(
    panel(page).getByRole("checkbox", { name: "Python" }),
  ).not.toBeChecked();
});

test("the limits show while typing, and a text over them cannot be saved", async ({
  page,
}) => {
  await open(page);
  await openTexts(page);
  await panel(page).getByRole("button", { name: "add a text" }).click();
  const lines = page.getByTestId("lines-counter");
  const columns = page.getByTestId("columns-counter");
  const characters = page.getByTestId("characters-counter");
  const problems = page.getByTestId("text-problems");
  const save = panel(page).getByRole("button", { name: "save" });
  await expect(lines).toHaveText("0/100 lines");
  await expect(columns).toHaveText("0/72 columns");
  await expect(characters).toHaveText("0/2000 characters");
  await expect(save).toBeDisabled();

  await source(page).fill(`${"x".repeat(72)}\n${"y\n".repeat(99)}`);
  await expect(lines).toHaveText("100/100 lines");
  await expect(columns).toHaveText("72/72 columns");
  await expect(lines).toHaveAttribute("data-over", "false");
  await expect(problems).toHaveText("");
  await expect(save).toBeEnabled();

  await source(page).fill(`${"x".repeat(73)}\n${"y\n".repeat(99)}caf\u00e9`);
  await expect(lines).toHaveText("101/100 lines");
  await expect(lines).toHaveAttribute("data-over", "true");
  await expect(columns).toHaveText("73/72 columns");
  await expect(columns).toHaveAttribute("data-over", "true");
  await expect(problems).toHaveText(
    "take out 1 line. line 1 is longer than 72 columns. line 101 has characters other than plain ASCII (\u00e9)",
  );
  await expect(save).toBeDisabled();

  await source(page).fill(`${"z".repeat(60)}\n`.repeat(50));
  await expect(characters).toHaveText("3049/2000 characters");
  await expect(characters).toHaveAttribute("data-over", "true");
  await expect(problems).toHaveText("take out 1049 characters");
  await expect(save).toBeDisabled();

  await panel(page).getByLabel("name").fill("n".repeat(60));
  await expect(page.getByTestId("name-counter")).toHaveText("40/40");
});

test("a text being written survives closing the panel, and keys stay out of vim", async ({
  page,
}) => {
  await open(page);
  await openTexts(page);
  await panel(page).getByRole("button", { name: "add a text" }).click();
  await expect(source(page)).toBeFocused();
  await page.keyboard.type("dw jj");
  await press(page, "Escape");
  await expect(panel(page)).toBeHidden();
  // The keys were for the form: the test has not begun.
  await expect(page.locator(".practice")).toHaveAttribute(
    "data-phase",
    "ready",
  );
  await openTexts(page);
  await expect(source(page)).toHaveValue("dw jj");
  await panel(page).getByRole("button", { name: "cancel" }).click();
  await expect(source(page)).toHaveCount(0);
  await expect(own(page)).toHaveCount(0);
});

test("own texts can be edited and deleted", async ({ page }) => {
  await open(page);
  await openTexts(page);
  await addText(page, "first text here", { name: "a" });
  await addText(page, "second text here", { name: "b" });
  await panel(page).getByRole("button", { name: "edit a" }).click();
  await expect(source(page)).toHaveValue("first text here");
  await source(page).fill("changed text here\nand more");
  await panel(page).getByRole("button", { name: "save" }).click();
  await expect(own(page)).toHaveText([/a\s*plain text, 2 lines/, /b/]);
  await panel(page).getByRole("button", { name: "delete b" }).click();
  await expect(own(page)).toHaveCount(2);
  await panel(page).getByRole("button", { name: "really delete b" }).click();
  await expect(own(page)).toHaveCount(1);
  // Focus stays in the panel, so Escape still closes it.
  await closeTexts(page);
  await openTexts(page);
  await choose(page, "your own texts");
  await closeTexts(page);
  expect((await shown(page)).slice(0, 2)).toEqual([
    "changed text here",
    "and more",
  ]);
});

test("tasks come from the chosen sources only", async ({ page }) => {
  await presetSettings(page, { sources: ["html-jsx"] });
  await open(page);
  for (let n = 0; n < 4; n++) {
    expect((await shown(page)).join("\n")).toMatch(/<\/\w+>/);
    await press(page, "Alt+r");
    await waitForReady(page);
  }
  const stored = await page.evaluate(
    (key) => localStorage.getItem(key),
    SETTINGS_KEY,
  );
  expect(JSON.parse(stored ?? "")).toMatchObject({ sources: ["html-jsx"] });
});

test("a skill the chosen texts have nothing for is named and skipped", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["basic-movement", "delete-operator", "tag-objects"],
    sources: ["python"],
  });
  await open(page);
  const notice = "tag objects needs a text with tags, such as HTML and JSX";
  await expect(page.getByTestId("idle")).toHaveText(notice);
  await openTexts(page);
  await expect(page.getByTestId("texts-notice")).toHaveText(notice);
  await panel(page).getByRole("checkbox", { name: "HTML and JSX" }).check();
  await expect(page.getByTestId("texts-notice")).toHaveCount(0);
  await closeTexts(page);
  await expect(page.getByTestId("idle")).toHaveCount(0);
});

test("without any text a notice asks for one", async ({ page }) => {
  await presetSettings(page, { sources: [] });
  await page.goto("/");
  await expect(page.getByTestId("notice")).toHaveText(
    "choose at least one kind of text",
  );
  await openTexts(page);
  await panel(page).getByRole("checkbox", { name: "your own texts" }).check();
  await expect(page.getByTestId("texts-notice")).toHaveText(
    "you have no texts of your own yet. add one under texts",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("notice")).toHaveText(
    "you have no texts of your own yet. add one under texts",
  );
});

test("an own text of many lines scrolls in the editor", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "screen-scrolling"],
  });
  await open(page);
  await openTexts(page);
  await addText(
    page,
    Array.from({ length: 40 }, (_, i) => `line number ${i + 1}`).join("\n"),
  );
  await choose(page, "your own texts");
  await closeTexts(page);
  await expect(rows(page)).toHaveCount(16);
  await expect(page.getByTestId("idle")).toHaveCount(0);
  for (let n = 0; n < 3; n++) await solveTask(page);
});

test("the panel keeps within a narrow window", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await open(page);
  await openTexts(page);
  await addText(page, `${"long ".repeat(14)}\nx`);
  const inside = async () => {
    const box = await panel(page).boundingBox();
    const parts = await panel(page)
      .locator("li, button, label, h3, textarea, .counter")
      .evaluateAll((all) =>
        all.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]),
      );
    for (const [left = 0, right = 0] of parts) {
      expect(left).toBeGreaterThanOrEqual(box?.x ?? 0);
      expect(right).toBeLessThanOrEqual((box?.x ?? 0) + (box?.width ?? 0));
    }
  };
  await inside();
  const name = own(page).locator(".text-name");
  expect((await name.boundingBox())?.width).toBeGreaterThan(180);
  await panel(page).getByRole("button", { name: /^edit/ }).click();
  await inside();
});

test("a text that could not be saved keeps the keyboard in the panel", async ({
  page,
}) => {
  await open(page);
  await openTexts(page);
  await panel(page).getByRole("button", { name: "add a text" }).click();
  await source(page).fill("one two three");
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new Error("blocked");
    };
  });
  const save = panel(page).getByRole("button", { name: "save" });
  await save.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("text-problems")).toContainText(
    "could not save",
  );
  await expect(save).toBeFocused();
  await closeTexts(page);
});

test("saving twice quickly adds a text once", async ({ page }) => {
  await open(page);
  await openTexts(page);
  await panel(page).getByRole("button", { name: "add a text" }).click();
  await source(page).fill("only once");
  await panel(page).getByRole("button", { name: "save" }).dblclick();
  await expect(source(page)).toHaveCount(0);
  await expect(own(page)).toHaveCount(1);
});

test("commenting an own text uses its language", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "commenting"],
  });
  await open(page);
  await openTexts(page);
  await addText(page, "alpha = 1\nbeta = 2\ngamma = 3\ndelta = 4", {
    language: "Python",
  });
  await choose(page, "your own texts");
  await closeTexts(page);
  await press(page, "g", "c", "c");
  expect((await shown(page)).join("\n")).toMatch(
    /^# (alpha|beta|gamma|delta)/m,
  );
});

test("results from before own texts are kept", async ({ page }) => {
  await presetSettings(page, {
    test: { mode: "goal", kind: "tasks", count: 1 },
  });
  // A page of the site without the app, to make the old database first.
  await page.goto("/icon.svg");
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("vimonkeytype", 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore("results", {
            keyPath: "id",
            autoIncrement: true,
          });
        request.onerror = () => reject(new Error("could not open"));
        request.onsuccess = () => {
          const db = request.result;
          const change = db.transaction("results", "readwrite");
          change.objectStore("results").add({ old: true });
          change.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
  );
  await open(page);
  await solveTask(page);
  await expect(page.getByTestId("results")).toBeVisible();
  await expect.poll(async () => (await storedResults(page)).length).toBe(2);
  expect((await storedResults(page))[0]).toMatchObject({ old: true });
});
