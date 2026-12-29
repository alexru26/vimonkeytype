import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { cursor, open, presetSettings, press, waitForReady } from "./practice";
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
