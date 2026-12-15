import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".practice[data-ready=true]")).toBeAttached();
}

async function press(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

const cursor = (page: Page) => page.getByTestId("cursor");
const rows = (page: Page) => page.getByTestId("row");

test("starts in normal mode on the first character with hybrid line numbers", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  await expect(page.getByTestId("ruler")).toHaveText("1,1");
  await expect(cursor(page)).toHaveAttribute("data-line", "0");
  await expect(cursor(page)).toHaveText("/");
  await expect(page.getByTestId("line-number")).toHaveText([
    "1",
    ...Array.from({ length: 12 }, (_, i) => String(i + 1)),
  ]);
});

test("moves with counts and motions and renumbers relative lines", async ({
  page,
}) => {
  await open(page);
  await press(page, "3", "j", "w");
  await expect(page.getByTestId("ruler")).toHaveText("4,8");
  await expect(cursor(page)).toHaveText('"');
  await expect(page.getByTestId("line-number").nth(3)).toHaveText("4");
  await expect(page.getByTestId("line-number").nth(0)).toHaveText("3");
  await expect(page.getByTestId("line-number").nth(5)).toHaveText("2");
});

test("shows a partly typed command until it completes", async ({ page }) => {
  await open(page);
  await press(page, "2", "g");
  await expect(page.getByTestId("showcmd")).toHaveText("2g");
  await press(page, "g");
  await expect(page.getByTestId("showcmd")).toHaveText("");
  await expect(page.getByTestId("ruler")).toHaveText("2,1");
});

test("inserts text, leaves insert mode and undoes the change", async ({
  page,
}) => {
  await open(page);
  await press(page, "j", "A");
  await expect(page.getByTestId("mode")).toHaveText("INSERT");
  await page.keyboard.type(" demo");
  await press(page, "Enter");
  await page.keyboard.type("x");
  await press(page, "Escape");
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  await expect(rows(page).nth(1)).toContainText("package greet demo");
  await expect(rows(page).nth(2)).toContainText("x");
  await expect(rows(page)).toHaveCount(14);

  await press(page, "u");
  await expect(rows(page)).toHaveCount(13);
  await expect(rows(page).nth(1)).toHaveText(/^\s*\d+package greet$/);

  await press(page, "Control+r");
  await expect(rows(page)).toHaveCount(14);
});

test("deletes a word in insert mode with Ctrl-w", async ({ page }) => {
  await open(page);
  await press(page, "j", "A", "Control+w", "Escape");
  await expect(rows(page).nth(1)).toHaveText(/^\s*\d+package $/);
});

test("Ctrl-[ leaves insert mode like Esc", async ({ page }) => {
  await open(page);
  await press(page, "i", "Control+BracketLeft");
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
});

test("Alt-r resets the text", async ({ page }) => {
  await open(page);
  await press(page, "j", "A");
  await page.keyboard.type("!");
  await press(page, "Escape", "Alt+r");
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  await expect(page.getByTestId("ruler")).toHaveText("1,1");
  await expect(rows(page).nth(1)).toHaveText(/^\s*\d+package greet$/);
});

test("keeps keys away from the page and refocuses after a click", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await expect(page.locator(".focus-hint")).toBeVisible();
  await page.locator(".buffer").click();
  await expect(page.locator(".focus-hint")).toBeHidden();
  await press(page, "Tab");
  await expect(page.getByTestId("ruler")).toHaveText("1,1");
  await press(page, "l");
  await expect(page.getByTestId("ruler")).toHaveText("1,2");
});

test("draws the insert cursor as a bar and the normal cursor on a tab's last cell", async ({
  page,
}) => {
  await open(page);
  await press(page, "9", "G");
  await expect(page.getByTestId("ruler")).toHaveText("9,1-8");
  const normalBox = await cursor(page).boundingBox();
  const charWidth = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.textContent = "x";
    document.querySelector(".text")?.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  });
  const textLeft = (await rows(page).nth(8).locator(".text").boundingBox())?.x;
  expect(normalBox).not.toBeNull();
  expect(textLeft).toBeDefined();
  expect(normalBox!.x - textLeft!).toBeCloseTo(7 * charWidth, 0);
  expect(normalBox!.width).toBeCloseTo(charWidth, 0);

  await press(page, "i");
  await expect(page.getByTestId("ruler")).toHaveText("9,1");
  const insertBox = await cursor(page).boundingBox();
  expect(insertBox!.x - textLeft!).toBeCloseTo(0, 0);
  expect(insertBox!.width).toBe(0);
});
