import { expect, test, type Page } from "@playwright/test";
import { hintKeys, open, presetSettings, press, solveTask } from "./practice";

const mode = (page: Page) => page.getByTestId("mode");
const tag = (page: Page) => page.getByTestId("region-tag");
const buffer = (page: Page) => page.locator(".buffer");

/** Solves tasks until the one on screen is the kind `wanted` looks for. */
async function solveUntil(
  page: Page,
  wanted: () => Promise<boolean>,
): Promise<void> {
  for (let n = 0; n < 30; n++) {
    if (await wanted()) return;
    await solveTask(page);
  }
  throw new Error("No such task came up");
}

const tagged = (page: Page, text: string) => async () =>
  (await tag(page).allTextContents()).join() === text;

test("a region is done the moment it is selected, back in normal mode", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["basic-movement", "visual-line"],
    test: { mode: "goal", kind: "tasks", count: 6 },
  });
  await open(page);
  let selected = 0;
  for (let n = 0; n < 6; n++) {
    await expect(mode(page)).toHaveText("NORMAL");
    if ((await tag(page).count()) > 0) {
      await expect(tag(page)).toHaveText("select in V-LINE");
      await expect(page.locator(".region").first()).toBeVisible();
      await expect(page.getByTestId("target")).toHaveCount(0);
      selected++;
    }
    await solveTask(page);
  }
  expect(selected).toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
  await expect(page.getByTestId("results")).toContainText("mistakes0");
  await expect(page.getByTestId("results")).toContainText("linewise visual");
});

test("the selection shows as it grows, and changing the text is a mistake", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["basic-movement", "visual-char", "visual-block", "indent"],
    test: { mode: "unlimited" },
  });
  await open(page);
  await expect(page.locator(".selected")).toHaveCount(0);
  await press(page, "v");
  await expect(mode(page)).toHaveText("VISUAL");
  await expect(page.locator(".selected")).toHaveCount(1);
  // The cursor stays a block and is part of the selection.
  await expect(page.locator(".selected .cursor")).toHaveCount(1);
  const cursor = (await page.getByTestId("cursor").boundingBox())!;
  expect(cursor.width).toBeGreaterThan(4);
  await press(page, "Control+v");
  await expect(mode(page)).toHaveText("V-BLOCK");
  await press(page, "Escape");
  await expect(mode(page)).toHaveText("NORMAL");
  await expect(page.locator(".selected")).toHaveCount(0);

  await solveUntil(page, tagged(page, "select in VISUAL"));
  const text = await page.locator(".lines").textContent();
  await press(page, "v", ">");
  await expect(buffer(page)).toHaveAttribute("data-mistakes", "1");
  await press(page, "u");
  await expect(page.locator(".lines")).toHaveText(text ?? "");
  await expect(buffer(page)).toHaveAttribute("data-mistakes", "1");
});

test("a change meant for Visual mode says so until the text changes", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["basic-movement", "visual-block"],
    test: { mode: "unlimited" },
  });
  await open(page);
  await solveUntil(page, tagged(page, "edit with V-BLOCK"));
  await expect(page.locator(".region").first()).toBeVisible();
  await expect(page.getByTestId("ghost").first()).toBeVisible();
  const before = await page.locator(".practice").getAttribute("data-task");
  const keys = await hintKeys(page);
  expect(keys).toContain("Control+v");
  expect(keys.at(-1)).toBe("Escape");
  // The last `<Esc>` copies the typed text to every line of the block.
  await press(page, ...keys.slice(0, -1));
  await expect(mode(page)).toHaveText("INSERT");
  await expect(page.locator(".practice")).toHaveAttribute(
    "data-task",
    before ?? "",
  );
  await expect(tag(page)).toHaveCount(0);
  await press(page, "Escape");
  await expect(page.locator(".practice")).not.toHaveAttribute(
    "data-task",
    before ?? "",
  );
  await expect(buffer(page)).toHaveAttribute("data-mistakes", "0");
});

test("the other end task starts with a selection to fix", async ({ page }) => {
  await presetSettings(page, {
    groups: ["basic-movement", "visual-line", "visual-extras"],
    test: { mode: "unlimited" },
  });
  await open(page);
  await solveUntil(
    page,
    async () => (await mode(page).textContent()) === "V-LINE",
  );
  await expect(tag(page)).toHaveText("select in V-LINE");
  await expect(page.locator(".selected").first()).toBeVisible();
  expect(await hintKeys(page)).toContain("o");
  await solveTask(page);
});
