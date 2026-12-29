import { expect, test, type Page } from "@playwright/test";
import {
  cursor,
  open,
  presetSettings,
  press,
  rows,
  solveTask,
  waitForReady,
} from "./practice";

/** Line jumps and line positions make every row and column reachable. */
const EVERYWHERE = [
  "basic-movement",
  "word-motions",
  "line-positions",
  "line-jumps",
];

/** Restarts the test until its text has a row that `wanted` accepts. */
async function openWithRow(
  page: Page,
  wanted: (text: string) => boolean,
): Promise<number> {
  await open(page);
  for (let attempt = 0; attempt < 20; attempt++) {
    const texts = await rows(page)
      .locator(".text")
      .evaluateAll((nodes) => nodes.map((n) => n.textContent ?? ""));
    const index = texts.findIndex(wanted);
    if (index >= 0) return index;
    await press(page, "Alt+r");
    await waitForReady(page);
  }
  throw new Error("No text with a matching row");
}

test.beforeEach(async ({ page }) => {
  await presetSettings(page, { groups: EVERYWHERE });
});

test("starts in normal mode with hybrid line numbers around the cursor", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  const line = Number(await cursor(page).getAttribute("data-line"));
  await expect(page.getByTestId("ruler")).toHaveText(
    new RegExp(`^${line + 1},`),
  );
  const count = await rows(page).count();
  await expect(page.getByTestId("line-number")).toHaveText(
    Array.from({ length: count }, (_, i) =>
      String(i === line ? line + 1 : Math.abs(i - line)),
    ),
  );
});

test("moves with counts and motions and renumbers relative lines", async ({
  page,
}) => {
  await open(page);
  await press(page, "g", "g", "0", "4", "j");
  await expect(page.getByTestId("ruler")).toHaveText(/^5,/);
  await expect(page.getByTestId("line-number").nth(4)).toHaveText("5");
  await expect(page.getByTestId("line-number").nth(0)).toHaveText("4");
  await expect(page.getByTestId("line-number").nth(6)).toHaveText("2");
});

test("+ and - move to the first non-blank of the next and previous line", async ({
  page,
}) => {
  const line = await openWithRow(page, (text) => /^ +\S/.test(text));
  await press(page, ...String(line), "G", "$", "+");
  const indent = /^ */.exec(
    (await rows(page).nth(line).locator(".text").textContent()) ?? "",
  )![0].length;
  await expect(page.getByTestId("ruler")).toHaveText(
    `${line + 1},${indent + 1}`,
  );
  await press(page, "$", "-");
  await expect(page.getByTestId("ruler")).toHaveText(new RegExp(`^${line},`));
  await press(page, "$", "Enter");
  await expect(page.getByTestId("ruler")).toHaveText(
    `${line + 1},${indent + 1}`,
  );
});

test("shows a partly typed command until it completes", async ({ page }) => {
  await open(page);
  await press(page, "2", "g");
  await expect(page.getByTestId("showcmd")).toHaveText("2g");
  await press(page, "g");
  await expect(page.getByTestId("showcmd")).toHaveText("");
  await expect(page.getByTestId("ruler")).toHaveText(/^2,/);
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
  const ruler = await page.getByTestId("ruler").textContent();
  await press(page, "Tab");
  await expect(page.getByTestId("ruler")).toHaveText(ruler ?? "");
  await solveTask(page);
});

test("0 goes to the first column of an indented line", async ({ page }) => {
  const line = await openWithRow(page, (text) => /^ {2,}\S/.test(text));
  const charWidth = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.textContent = "x";
    document.querySelector(".text")?.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  });
  const cursorOffset = async () => {
    const box = (await cursor(page).boundingBox())!;
    const textLeft = (await rows(page)
      .nth(line)
      .locator(".text")
      .boundingBox())!.x;
    return { x: (box.x - textLeft) / charWidth, width: box.width / charWidth };
  };

  await press(page, ...String(line + 1), "G", "^");
  const indent = /^ */.exec(
    (await rows(page).nth(line).locator(".text").textContent()) ?? "",
  )![0].length;
  await expect(page.getByTestId("ruler")).toHaveText(
    `${line + 1},${indent + 1}`,
  );
  expect((await cursorOffset()).x).toBeCloseTo(indent, 1);

  await press(page, "0");
  await expect(page.getByTestId("ruler")).toHaveText(`${line + 1},1`);
  const start = await cursorOffset();
  expect(start.x).toBeCloseTo(0, 1);
  expect(start.width).toBeCloseTo(1, 1);
});

test("wraps a line wider than the page, keeping numbers and mode in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 900 });
  // About 34 columns of text fit beside the gutter at this width.
  const line = await openWithRow(page, (text) => text.length > 40);

  const viewport = page.viewportSize()!;
  const inView = async (testId: string, index = 0) => {
    const box = (await page.getByTestId(testId).nth(index).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  };
  await inView("line-number");
  await inView("mode");
  await inView("cursor");
  const wide = (await rows(page).nth(line).locator(".text").boundingBox())!;
  const single = await page
    .locator(".buffer")
    .evaluate((buffer) => parseFloat(getComputedStyle(buffer).lineHeight));
  expect(wide.x).toBeGreaterThanOrEqual(0);
  expect(wide.x + wide.width).toBeLessThanOrEqual(viewport.width);
  // Like Neovim's 'wrap': the line takes more screen rows instead of
  // overflowing.
  expect(wide.height).toBeGreaterThan(1.5 * single);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("wraps a long run of punctuation within the editor", async ({ page }) => {
  await presetSettings(page, { groups: ["basic-movement", "insert-append"] });
  await open(page);
  await press(page, "A");
  // Longer than one screen row of each character.
  await page.keyboard.type(";".repeat(100) + ".".repeat(100) + ")".repeat(100));
  await press(page, "Escape");
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
  await expect(page.locator(".row.current")).toContainText(")".repeat(100));

  const editor = (await page.locator(".buffer").boundingBox())!;
  const edges = await page.locator(".row.current .text").evaluate((text) => {
    const range = document.createRange();
    range.selectNodeContents(text);
    return [...range.getClientRects()].map((rect) => rect.right);
  });
  expect(edges.length).toBeGreaterThan(0);
  // Half a pixel for browsers that round the box and the text differently.
  expect(Math.max(...edges)).toBeLessThanOrEqual(editor.x + editor.width + 0.5);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test.describe("browser-reserved shortcuts", () => {
  test("Chromium offers a fullscreen mode that locks the keyboard", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Keyboard Lock is Chromium-only");
    test.skip(process.platform === "darwin", "macOS does not reserve them");
    await open(page);
    const capture = page.getByTestId("capture");
    await expect(capture).toContainText(
      "fullscreen strongly recommended for all commands",
    );

    await page.getByRole("button", { name: "fullscreen" }).click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement !== null))
      .toBe(true);
    await expect(capture).toContainText("hold esc to exit fullscreen");

    // The editor keeps keyboard focus after the click.
    await solveTask(page);
    await expect(page.getByTestId("mode")).toHaveText("NORMAL");

    await page.evaluate(() => document.exitFullscreen());
    await expect(
      page.getByRole("button", { name: "fullscreen" }),
    ).toBeVisible();
  });

  test("other browsers on Windows and Linux explain the reserved shortcuts", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === "chromium", "Chromium can lock the keyboard");
    test.skip(process.platform === "darwin", "macOS does not reserve them");
    await open(page);
    await expect(page.getByRole("button", { name: "fullscreen" })).toHaveCount(
      0,
    );
    await expect(page.getByTestId("capture")).toContainText(
      "ctrl+w, n and t reach vim in chrome and edge only",
    );
  });
});
