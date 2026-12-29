import { expect, test, type Page } from "@playwright/test";
import {
  hintKeys,
  open,
  presetSettings,
  press,
  rows,
  seedRandom,
  solveTask,
  waitForReady,
} from "./practice";

/** Struck-out text and lines to delete and ghosted ones to add. */
const diff = (page: Page) =>
  page.locator('[data-testid="deleted"], [data-testid="ghost"], .row.removed');

test("an editing test shows each change to make, and typing the hints is perfect", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["word-motions", "delete-operator", "change-operator"],
    test: { mode: "goal", kind: "tasks", count: 4 },
  });
  await open(page);
  for (let n = 0; n < 4; n++) {
    // An edit task shows the change, and no cell to reach.
    if ((await page.getByTestId("target").count()) === 0) {
      await expect(diff(page).first()).toBeVisible();
    }
    await solveTask(page);
  }
  await expect(page.getByTestId("results")).toBeVisible();
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
  await expect(page.getByTestId("results")).toContainText("mistakes0");
});

test("a change away from the target flashes as a mistake, and undo does not", async ({
  page,
}) => {
  await presetSettings(page, {
    groups: ["delete-operator", "insert-append"],
    test: { mode: "goal", kind: "tasks", count: 3 },
  });
  await open(page);
  // Find a task that only deletes a whole line. Text typed where a task
  // inserts can stand in for that insert, so the distance need not grow and
  // it is no mistake.
  const fits = () =>
    page.evaluate(() => {
      const count = (what: string) => document.querySelectorAll(what).length;
      return (
        count(".row.removed") === 1 &&
        count('[data-testid="ghost"], [data-testid="added"]') === 0 &&
        count('.row:not(.removed) [data-testid="deleted"]') === 0
      );
    });
  for (let tries = 0; tries < 40 && !(await fits()); tries++) {
    await press(page, "Alt+r");
    await waitForReady(page);
  }
  expect(await fits()).toBe(true);
  const text = await page.locator(".lines").textContent();
  const buffer = page.locator(".buffer");
  await expect(buffer).toHaveAttribute("data-mistakes", "0");
  // Typing in Insert mode is no change yet; leaving it completes one.
  await press(page, "i", "Q", "Q", "Q");
  await expect(buffer).toHaveAttribute("data-mistakes", "0");
  await press(page, "Escape");
  await expect(buffer).toHaveAttribute("data-mistakes", "1");
  await expect(page.locator(".mistake-flash")).toHaveCount(1);
  await expect(page.getByTestId("deleted").first()).toBeVisible();
  await press(page, "u");
  await expect(page.locator(".lines")).toHaveText(text ?? "");
  await expect(buffer).toHaveAttribute("data-mistakes", "1");
});

test("skills that need a partner say so", async ({ page }) => {
  await presetSettings(page, { groups: ["word-objects", "dot-repeat"] });
  await page.goto("/");
  await expect(page.getByTestId("notice")).toHaveText(
    "dot repeat needs delete operator, change operator, case operators, indent or surround too. dot repeat needs a movement skill other than marks and jumplist or screen and scrolling too. word objects needs delete operator, change operator, yank and put, case operators, indent, surround or characterwise visual too",
  );

  await presetSettings(page, {
    groups: ["basic-movement", "insert-put"],
  });
  await open(page);
  await expect(page.getByTestId("idle")).toHaveText(
    "insert-mode put needs yank and put too. insert-mode put needs insert and append or open line too. insert-mode put needs word objects or word motions too",
  );
  await solveTask(page);
});

test("a long idle notice wraps within the editor and keeps it centered", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await presetSettings(page, { groups: ["visual-line", "screen-scrolling"] });
  await open(page);
  const idle = page.getByTestId("idle");
  await expect(idle).toBeVisible();
  const buffer = await page.locator(".buffer").boundingBox();
  const notice = await idle.boundingBox();
  if (!buffer || !notice) throw new Error("no layout");
  expect(notice.width).toBeLessThanOrEqual(buffer.width + 1);
  expect(Math.abs(buffer.x + buffer.width / 2 - 640)).toBeLessThanOrEqual(1);
});

for (const width of [1280, 375]) {
  test(`the idle notice is as wide as the editor while tasks are being made, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await presetSettings(page, { groups: ["visual-line", "screen-scrolling"] });
    // Requests to the task worker wait until the test lets them through.
    await page.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      const held: (() => void)[] = [];
      Worker.prototype.postMessage = function (
        this: Worker,
        ...args: unknown[]
      ) {
        held.push(() => Reflect.apply(post, this, args));
      };
      addEventListener("release-tasks", () => {
        Worker.prototype.postMessage = post;
        for (const send of held) send();
      });
    });
    await page.goto("/");
    await expect(page.getByText("making tasks")).toBeVisible();
    const idle = page.getByTestId("idle");
    const loading = await idle.boundingBox();

    await page.evaluate(() => dispatchEvent(new Event("release-tasks")));
    await waitForReady(page);
    const buffer = await page.locator(".buffer").boundingBox();
    if (!loading || !buffer) throw new Error("no layout");
    expect(Math.abs(loading.width - buffer.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(loading.x - buffer.x)).toBeLessThanOrEqual(1);
  });
}

test("a new line shows on a row of its own, between the lines around it", async ({
  page,
}) => {
  await seedRandom(page, 7);
  await presetSettings(page, { groups: ["open-line"] });
  await open(page);
  const added = page.getByTestId("added");
  await expect(added).toHaveCount(1);
  await expect(page.locator(".lines")).not.toContainText("\u21b5");
  const text = await added.getByTestId("ghost").innerText();

  // It is as wide as the text, and pushes the lines below it down.
  const box = (await added.boundingBox())!;
  const next = added.locator("xpath=following-sibling::*[1]");
  const previous = added.locator("xpath=preceding-sibling::*[1]");
  for (const row of [next, previous]) {
    if ((await row.count()) === 0) continue;
    const other = (await row.boundingBox())!;
    expect(Math.abs(other.x - box.x)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(Math.abs(other.y - box.y) - box.height),
    ).toBeLessThanOrEqual(1);
  }

  await press(page, ...(await hintKeys(page)));
  await expect(rows(page).filter({ hasText: text.trim() })).not.toHaveCount(0);
});

test("a line that goes is marked whole, and one that moves shows in both places", async ({
  page,
}) => {
  await seedRandom(page, 3);
  await presetSettings(page, {
    groups: ["basic-movement", "visual-line", "yank-put", "delete-operator"],
  });
  await open(page);
  const removed = page.locator(".row.removed");
  const added = page.getByTestId("added");
  const selected = page.locator(".row:has(.region)");
  const moves = async () => {
    for (const shown of [removed, added, selected])
      if ((await shown.count()) === 0) return false;
    return true;
  };
  for (let n = 0; n < 30 && !(await moves()); n++) await solveTask(page);
  expect(await moves()).toBe(true);
  const texts = async (row: typeof removed) =>
    (await row.locator(".text").allInnerTexts()).map((t) => t.trim());
  expect(await texts(added)).toEqual(await texts(removed));
  // The rows to select are the ones that go.
  expect(await texts(selected)).toEqual(await texts(removed));
});

test("lines to type over show whole, above the text to type", async ({
  page,
}) => {
  await seedRandom(page, 2);
  await presetSettings(page, {
    groups: ["basic-movement", "visual-line", "change-operator"],
  });
  await open(page);
  const removed = page.locator(".row.removed");
  const added = page.getByTestId("added");
  const typesOver = async () =>
    (await removed.count()) > 1 && (await added.count()) === 1;
  for (let n = 0; n < 30 && !(await typesOver()); n++) await solveTask(page);
  expect(await typesOver()).toBe(true);
  await expect(page.locator(".lines")).not.toContainText("\u21b5");
  // Nothing of the lines is kept, and nothing is typed inside them.
  await expect(page.locator(".row:not(.added) .ghost")).toHaveCount(0);
  await expect(
    page.locator('.row:not(.removed) [data-testid="deleted"]'),
  ).toHaveCount(0);
  const text = (await added.getByTestId("ghost").innerText()).trim();
  expect((await hintKeys(page)).join("")).toContain(`${text}Escape`);
  const next = removed.last().locator("xpath=following-sibling::*[1]");
  await expect(next).toHaveAttribute("data-testid", "added");
});

test("a search typed over a region to change stays readable", async ({
  page,
}) => {
  await seedRandom(page, 2);
  await presetSettings(page, {
    groups: ["basic-movement", "visual-line", "indent", "search"],
  });
  await open(page);
  const tag = page.getByTestId("region-tag");
  const isEdit = async () =>
    (await tag.allTextContents()).join() === "edit with V-LINE";
  for (let n = 0; n < 30 && !(await isEdit()); n++) await solveTask(page);
  await expect(tag).toHaveText("edit with V-LINE");
  const region = page.locator(".region");
  const text = (await region.allTextContents())
    .map((t) => t.trim())
    .sort((a, b) => b.length - a.length)[0]!;
  const keys = text.replace(/[\\/.*[\]^$~]/g, "\\$&");
  await page.keyboard.type(`/${keys}`);
  const match = page.locator(".region.incsearch").first();
  await expect(match).toBeVisible();
  const [background, wanted] = await match.evaluate((cell) => {
    const plain = document.createElement("span");
    plain.className = "incsearch";
    cell.after(plain);
    const color = getComputedStyle(plain).backgroundColor;
    plain.remove();
    return [getComputedStyle(cell).backgroundColor, color];
  });
  expect(background).toBe(wanted);
});
