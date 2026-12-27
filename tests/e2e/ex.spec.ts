import { expect, test, type Page } from "@playwright/test";
import {
  hintKeys,
  open,
  presetSettings,
  press,
  seedRandom,
  solveTask,
} from "./practice";

const tag = (page: Page) => page.getByTestId("region-tag");
const cmdline = (page: Page) => page.getByTestId("cmdline");
const lines = (page: Page) => page.locator(".row .text").allTextContents();

/** Solves tasks until the hint of the current one matches `wanted`. */
async function reach(page: Page, wanted: RegExp): Promise<string[]> {
  for (let n = 0; n < 20; n++) {
    const keys = await hintKeys(page);
    if (wanted.test(keys.join(""))) return keys;
    await solveTask(page);
  }
  throw new Error(`No task with a hint like ${wanted.source}`);
}

test("ex tasks name the command to use, and typing the hints is perfect", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["substitute", "ex-lines", "ex-global"],
    test: { mode: "goal", kind: "tasks", count: 4 },
  });
  await open(page);
  for (let n = 0; n < 4; n++) {
    await expect(tag(page)).toHaveText(/^edit with :(s|d|m|t|>|<|g|v)$/);
    await solveTask(page);
  }
  await expect(page.getByTestId("results")).toBeVisible();
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
});

test("normal commands run over lines, with control keys shown as typed", async ({
  page,
}) => {
  await seedRandom(page, 5);
  await presetSettings(page, { groups: ["ex-normal", "increment"] });
  await open(page);
  const keys = await reach(page, /normControl\+v/);
  await expect(tag(page)).toHaveText("edit with :norm");
  await press(page, ...keys.slice(0, -1));
  await expect(cmdline(page)).toHaveText(/norm\d*\^[AX]/);
  await press(page, "Enter");
  await expect(page.locator(".practice")).not.toHaveAttribute("data-task", "0");
});

test("a substitute previews its result while typed, and Escape undoes it", async ({
  page,
}) => {
  await seedRandom(page, 5);
  await presetSettings(page, { groups: ["substitute"] });
  await open(page);
  const keys = await reach(page, /^:%s\/\w+\/\w+/);
  await expect(page.getByTestId("deleted").first()).toBeVisible();
  const before = await lines(page);
  await press(page, ...keys.slice(0, -1));
  await expect(page.getByTestId("mode")).toHaveText("COMMAND");
  await expect(cmdline(page)).toHaveText(`${keys.slice(0, -1).join("")} `);
  await expect(tag(page)).toHaveCount(0);
  // The text shows the target already, so nothing is left to change.
  await expect(page.locator(".search").first()).toBeVisible();
  await expect(page.getByTestId("deleted")).toHaveCount(0);
  await expect(page.getByTestId("ghost")).toHaveCount(0);
  await press(page, "Escape");
  await expect(page.getByTestId("deleted").first()).toBeVisible();
  expect(await lines(page)).toEqual(before);
});

test("Vim flavor only highlights the match of a substitute", async ({
  page,
}) => {
  await seedRandom(page, 5);
  await presetSettings(page, { groups: ["substitute"], flavor: "vim" });
  await open(page);
  const keys = await reach(page, /^:%s\/\w+\/\w+/);
  const before = await lines(page);
  await press(page, ...keys.slice(0, -1));
  await expect(page.locator(".incsearch").first()).toBeVisible();
  expect(await lines(page)).toEqual(before);
});

test("the text to replace stays readable in the match of its pattern", async ({
  page,
}) => {
  await seedRandom(page, 5);
  await presetSettings(page, { groups: ["substitute"], flavor: "vim" });
  await open(page);
  const keys = await reach(page, /^:%s\/\w+\/\w+/);
  await press(page, ...keys.slice(0, keys.indexOf("/", 4)));
  const deleted = page.locator(".incsearch .deleted").first();
  await expect(deleted).toBeVisible();
  const [text, plain] = await deleted.evaluate((cell) => {
    const match = cell.closest(".incsearch") as Element;
    return [getComputedStyle(cell).color, getComputedStyle(match).color];
  });
  expect(text).toBe(plain);
});

test("an ex command outside the chosen skills is blocked when entered", async ({
  page,
}) => {
  await presetSettings(page, { groups: ["substitute"] });
  await open(page);
  const before = await lines(page);
  await press(page, ":", "d", "Enter");
  await expect(page.getByTestId("blocked")).toHaveText(
    ":d is in line operations, which is not selected",
  );
  expect(await lines(page)).toEqual(before);
  await press(page, ":", "f", "o", "o", "Enter");
  await expect(page.getByTestId("message")).toHaveText(
    "E492: Not an editor command here: foo",
  );
});

test("a long hint and command line stay within a narrow window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await seedRandom(page, 5);
  await presetSettings(page, { groups: ["substitute"] });
  await open(page);
  const keys = await reach(page, /^.{20,}/);
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
  expect(await fits()).toBe(true);
  const strip = await page.getByTestId("hint").boundingBox();
  if (!strip) throw new Error("no layout");
  expect(strip.x + strip.width).toBeLessThanOrEqual(375);
  await press(page, ...keys.slice(0, -1));
  expect(await fits()).toBe(true);
});
