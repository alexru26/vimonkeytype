import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  SETTINGS_KEY,
  cursor,
  open,
  presetSettings,
  press,
  waitForReady,
} from "./practice";
import { storeResults } from "./results-data";

/** What axe finds wrong on the page, in a form that reads well in a report. */
async function problems(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`),
  );
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`in ${colorScheme}`, () => {
    test.use({ colorScheme, contextOptions: { reducedMotion: "reduce" } });

    test("the practice page and its panels have no accessibility problems", async ({
      page,
    }) => {
      test.slow();
      await open(page);
      expect(await problems(page)).toEqual([]);
      const bar = page.getByTestId("test-bar");
      for (const name of ["presets", "editing", "texts"]) {
        await bar.getByRole("button", { name, exact: true }).click();
        const panel = page.getByRole("dialog");
        await expect(panel).toBeVisible();
        const explain = panel.getByRole("button", { name: /^explain / });
        if ((await explain.count()) > 0) await explain.first().click();
        expect(await problems(page)).toEqual([]);
        await page.keyboard.press("Escape");
      }
    });

    test("the stats and settings pages have no accessibility problems", async ({
      page,
    }) => {
      test.slow();
      await storeResults(page, [
        { day: 1, tpm: 10 },
        { day: 2, tpm: 20 },
        { day: 3, tpm: 15, efficiency: 0.3 },
      ]);
      expect(await problems(page)).toEqual([]);
      await page.reload();
      await expect(page.getByTestId("history")).toBeVisible();
      expect(await problems(page)).toEqual([]);
      await page.getByLabel("skills", { exact: true }).selectOption("movement");
      await page.getByRole("button", { name: /Jan 3, 2026/ }).click();
      await expect(page.locator(".history-skills")).toBeVisible();
      expect(await problems(page)).toEqual([]);
      await page.goto("/settings/");
      await page
        .getByRole("textbox", { name: "key mappings" })
        .fill("set number");
      expect(await problems(page)).toEqual([]);
    });
  });
}

test("the keyboard leaves the editor with Shift+Tab and comes back with Escape", async ({
  page,
}) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: /^Vim editor/ });
  await expect(editor).toBeFocused();
  const start = await cursor(page).boundingBox();
  await page.keyboard.press("Shift+Tab");
  const focused = page.getByTestId("test-bar").locator(":focus");
  await expect(focused).toHaveText("plugins");
  // Keys on a button are not typed into the editor.
  await press(page, "j", "l");
  expect(await cursor(page).boundingBox()).toEqual(start);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "plugins skills" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
});

test("the test bar shows during a running test while it has the focus", async ({
  page,
}) => {
  await open(page);
  const bar = page.getByTestId("test-bar");
  await page.keyboard.press("2");
  await expect(page.locator(".practice")).toHaveAttribute(
    "data-phase",
    "running",
  );
  await expect(bar).toHaveCSS("opacity", "0");
  await page.keyboard.press("Shift+Tab");
  await expect(bar.locator(":focus")).toHaveText("plugins");
  await expect(bar).toHaveCSS("opacity", "1");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCSS("opacity", "0");
});

test("Escape on the page itself focuses the editor without starting a test", async ({
  page,
}) => {
  await open(page);
  const editor = page.getByRole("textbox", { name: /^Vim editor/ });
  const practice = page.locator(".practice");
  await page.mouse.click(2, page.viewportSize()!.height / 2);
  await expect(editor).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await expect(practice).toHaveAttribute("data-phase", "ready");
  // With the focus back, it is a key of vim's again.
  await page.keyboard.press("Escape");
  await expect(practice).toHaveAttribute("data-phase", "running");
});

test("a setting changed with the keyboard leaves the focus on its control", async ({
  page,
}) => {
  await open(page);
  const bar = page.getByTestId("test-bar");
  const button = (name: string) =>
    bar.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: /^Vim editor/ });
  const live = page.getByTestId("live");

  await button("goal").focus();
  await page.keyboard.press("Enter");
  await expect(live).toHaveText("0/25");
  await waitForReady(page);
  await expect(button("goal")).toBeFocused();

  await button("50").focus();
  await page.keyboard.press("Space");
  await expect(live).toHaveText("0/50");
  await waitForReady(page);
  await expect(button("50")).toBeFocused();

  // The box for a custom number gives the focus back to its button.
  await page.keyboard.press("Tab");
  await expect(button("custom")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("spinbutton").fill("7");
  await page.keyboard.press("Enter");
  await expect(live).toHaveText("0/7");
  await waitForReady(page);
  await expect(button("7")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("spinbutton")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("hints")).toBeFocused();

  const radio = (name: string) =>
    page.getByRole("radio", { name, exact: true });
  await radio("neovim").focus();
  await page.keyboard.press("ArrowRight");
  await expect(radio("vim")).toBeChecked();
  await waitForReady(page);
  await expect(radio("vim")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
});

test("the custom number can be reached as soon as its options open", async ({
  page,
}) => {
  await open(page);
  const bar = page.getByTestId("test-bar");
  await expect(bar.getByRole("button", { name: "custom" })).toHaveCount(1);
  // Hidden buttons are skipped by Tab, so none may show later than another.
  const late = await bar.evaluate(async (element) => {
    const buttons = [...element.querySelectorAll("button")];
    const named = (name: string) =>
      buttons.filter((b) => b.textContent === name).at(-1)!;
    const shown = (name: string) =>
      getComputedStyle(named(name)).visibility === "visible";
    const nextFrame = () => new Promise(requestAnimationFrame);
    const before = shown("50");
    named("goal").click();
    while (!shown("50")) await nextFrame();
    return { before, custom: shown("custom") };
  });
  expect(late).toEqual({ before: false, custom: true });
});

for (const [keys, name] of [
  ["Alt+r", "goal"],
  ["Alt+q", "practice"],
] as const) {
  test(`${keys} on a focused ${name} control starts a new test in the editor`, async ({
    page,
  }) => {
    await open(page);
    const editor = page.getByRole("textbox", { name: /^Vim editor/ });
    const practice = page.locator(".practice");
    await page.keyboard.press("Escape");
    await expect(practice).toHaveAttribute("data-phase", "running");
    const control =
      name === "goal"
        ? page.getByTestId("test-bar").getByRole("button", { name })
        : page.getByRole("link", { name, exact: true });
    await control.focus();
    await page.keyboard.press(keys);
    await waitForReady(page);
    await expect(editor).toBeFocused();
  });
}

test("a mouse click and a closed panel leave the focus on the editor", async ({
  page,
}) => {
  await open(page);
  const bar = page.getByTestId("test-bar");
  const button = (name: string) =>
    bar.getByRole("button", { name, exact: true });
  const radio = (name: string) =>
    page.getByRole("radio", { name, exact: true });
  const editor = page.getByRole("textbox", { name: /^Vim editor/ });

  await button("goal").focus();
  await button("time").click();
  await expect(page.getByTestId("live")).toHaveText("30");
  await waitForReady(page);
  await expect(editor).toBeFocused();

  await radio("neovim").focus();
  await radio("vim").click();
  await expect(editor).toBeFocused();
  await waitForReady(page);
  await expect(editor).toBeFocused();

  await button("custom").click();
  await expect(page.getByRole("spinbutton")).toBeFocused();
  await button("hints").click();
  await expect(page.getByRole("spinbutton")).toHaveCount(0);
  await expect(button("hints")).toHaveAttribute("aria-pressed", "false");
  await waitForReady(page);
  await expect(editor).toBeFocused();

  await button("presets").focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^text objects/ })
    .press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await waitForReady(page);
  await expect(editor).toBeFocused();
});

test("opening the practice page from another one starts in the editor", async ({
  page,
}) => {
  await page.goto("/stats/");
  await page
    .getByRole("link", { name: "practice", exact: true })
    .press("Enter");
  await waitForReady(page);
  await expect(
    page.getByRole("textbox", { name: /^Vim editor/ }),
  ).toBeFocused();
});

test("the legend explains the colors without taking the keyboard", async ({
  page,
}) => {
  await open(page);
  const button = page.getByRole("button", { name: "colors" });
  const legend = page.getByRole("tooltip");
  await expect(legend).toBeHidden();
  await button.hover();
  await expect(legend).toContainText("take this out");
  await button.click();
  await expect(
    page.getByRole("textbox", { name: /^Vim editor/ }),
  ).toBeFocused();
});

test("a skill whose key the browser keeps is not asked for", async ({
  page,
  browserName,
}) => {
  await presetSettings(page, {
    groups: ["insert-append", "insert-editing"],
  });
  await page.goto("/");
  await page
    .getByTestId("test-bar")
    .getByRole("button", { name: "insertion" })
    .click();
  const skill = page.getByRole("checkbox", { name: /insert-mode editing/ });
  const note = page.getByRole("dialog").getByText(/ctrl-w/);
  if (browserName === "chromium") {
    await expect(skill).toBeChecked();
    await expect(note).toContainText("except in fullscreen");
  } else if (process.platform !== "darwin") {
    await expect(skill).toBeDisabled();
    await expect(note).toContainText("chrome or edge");
  }
  await page.keyboard.press("Escape");
  await waitForReady(page);
});

test("only skills this browser has the keys for are shown as chosen", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName === "chromium" || process.platform === "darwin",
    "the browser passes every key on",
  );
  await presetSettings(page, { groups: ["insert-editing"] });
  await page.goto("/");
  const bar = page.getByTestId("test-bar");
  const insertion = bar.getByRole("button", { name: "insertion" });
  const presets = bar.getByRole("button", { name: "presets" });
  await expect(page.getByTestId("notice")).toContainText(
    "this browser keeps ctrl-w",
  );
  await expect(insertion).toHaveAttribute("data-chosen", "false");
  await expect(insertion).toHaveAttribute("title", "none chosen");

  await presets.click();
  const everything = page
    .getByRole("dialog")
    .getByRole("button", { name: /^everything/ });
  await expect(everything).toHaveAttribute("aria-pressed", "false");
  await everything.click();
  await expect(presets).toHaveAttribute("title", "everything");
  await expect(insertion).toHaveAttribute("data-chosen", "true");
  await expect(insertion).not.toHaveAttribute("title", /insert-mode editing/);
  const stored = await page.evaluate(
    (key) => localStorage.getItem(key),
    SETTINGS_KEY,
  );
  expect(stored).toContain("insert-editing");
});

test("the cursor and the target can be seen in high contrast mode", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open(page);
  const background = (selector: string): Promise<string> =>
    page
      .locator(selector)
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  const colors = await Promise.all(
    [".buffer", ".buffer .cursor", ".buffer .target"].map(background),
  );
  expect(new Set(colors).size).toBe(3);
});
