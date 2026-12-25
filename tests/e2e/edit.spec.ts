import { expect, test, type Page } from "@playwright/test";
import {
  open,
  presetSettings,
  press,
  seedRandom,
  solveTask,
  waitForReady,
} from "./practice";

/** Struck-out text to delete and ghosted text to add, of an edit task. */
const diff = (page: Page) =>
  page.locator('[data-testid="deleted"], [data-testid="ghost"]');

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
  // A fixed task, to delete a line. Text typed where a task inserts can stand
  // in for that insert, so the distance need not grow and it is no mistake.
  await seedRandom(page, 3);
  await presetSettings(page, {
    groups: ["delete-operator", "insert-append"],
    test: { mode: "goal", kind: "tasks", count: 3 },
  });
  await open(page);
  await expect
    .poll(async () => (await diff(page).allTextContents()).join(""))
    .toBe("from functools import wraps↵");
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
    "dot repeat needs delete operator, change operator, case operators or indent too. dot repeat needs a movement skill other than marks and jumplist or screen and scrolling too. word objects needs delete operator, change operator, yank and put, case operators, indent or characterwise visual too",
  );

  await presetSettings(page, {
    groups: ["basic-movement", "insert-editing"],
  });
  await open(page);
  await expect(page.getByTestId("idle")).toHaveText(
    "insert-mode editing needs insert and append, open line or change operator too",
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
