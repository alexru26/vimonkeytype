import { expect, test, type Page } from "@playwright/test";
import {
  SETTINGS_KEY,
  cursor,
  hintKeys,
  open,
  presetSettings,
  press,
  solveTask,
  storedResults,
  target,
  waitForReady,
} from "./practice";

const bar = (page: Page) => page.getByTestId("test-bar");

test("a first visit practices basic and word motions for 30 seconds with hints", async ({
  page,
}) => {
  await open(page);
  const movement = bar(page).getByRole("button", { name: "movement" });
  await expect(movement).toHaveAttribute("data-chosen", "true");
  await expect(movement).toHaveAttribute(
    "title",
    "basic movement, word motions",
  );
  for (const name of ["hints", "time", "30"]) {
    await expect(
      bar(page).getByRole("button", { name, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  }
  await expect(page.getByTestId("live")).toHaveText("30");
  await expect(target(page)).toHaveCount(1);
  expect((await hintKeys(page)).length).toBeGreaterThanOrEqual(2);
});

test("a goal test ends after its tasks, then shows and stores the results", async ({
  page,
}) => {
  // Ten tasks and a second test take a while on a busy machine.
  test.slow();
  await presetSettings(page, {
    groups: ["basic-movement", "word-motions", "find-in-line"],
    test: { mode: "goal", kind: "tasks", count: 10 },
  });
  await open(page);
  await expect(page.getByTestId("live")).toHaveText("0/10");
  let keys = 0;
  for (let n = 0; n < 10; n++) {
    if (n === 3) await expect(page.getByTestId("live")).toHaveText("3/10");
    keys += await solveTask(page);
  }
  const results = page.getByTestId("results");
  await expect(results).toBeVisible();
  await expect(page.getByTestId("result-tasks")).toHaveText("10");
  // Typing every hint is as efficient as it gets.
  await expect(page.getByTestId("efficiency")).toHaveText("100%");
  await expect(results).toContainText(`${keys}/${keys}`);
  await expect(results).toContainText("goal 10 · neovim · hints on");

  await expect.poll(async () => (await storedResults(page)).length).toBe(1);
  const [record] = (await storedResults(page)) as Record<string, unknown>[];
  expect(record).toMatchObject({
    schema: 1,
    test: { mode: "goal", kind: "tasks", count: 10 },
    groups: ["basic-movement", "word-motions", "find-in-line"],
    hints: true,
    flavor: "neovim",
    results: { tasks: 10, keystrokes: keys, optimal: keys, efficiency: 1 },
  });
  expect(record?.tasks).toHaveLength(10);
  expect(Date.parse(String(record?.date))).not.toBeNaN();

  // Alt-r starts a fresh test with the same settings.
  await press(page, "Alt+r");
  await waitForReady(page);
  await expect(page.getByTestId("live")).toHaveText("0/10");
});

test("results name and store the flavor the test was in", async ({ page }) => {
  await presetSettings(page, {
    test: { mode: "goal", kind: "tasks", count: 10 },
    flavor: "vim",
  });
  await open(page);
  for (let n = 0; n < 10; n++) await solveTask(page);
  await expect(page.getByTestId("results")).toContainText(
    "goal 10 · vim · hints on",
  );
  await expect.poll(async () => (await storedResults(page)).length).toBe(1);
  expect(await storedResults(page)).toMatchObject([{ flavor: "vim" }]);
});

test("a time test counts down from the first key and ends on time", async ({
  page,
}) => {
  await presetSettings(page, { test: { mode: "time", seconds: 15 } });
  await page.clock.install();
  await open(page);
  // Only `runFor` moves the time from here, so a slow machine typing the
  // hints does not use up the test. The jump ahead leaves room for a slow
  // round trip, since the time flows until the pause.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000));
  // Nothing runs before the first key.
  await page.clock.runFor(20_000);
  await expect(page.getByTestId("live")).toHaveText("15");

  const solved = 2;
  for (let n = 0; n < solved; n++) await solveTask(page);
  await page.clock.runFor(5_000);
  await expect(page.getByTestId("live")).toHaveText("10");
  await expect(bar(page)).toHaveCSS("opacity", "0");
  await page.clock.runFor(11_000);
  await expect(page.getByTestId("results")).toBeVisible();
  await expect(page.getByTestId("result-tasks")).toHaveText(String(solved));
  await expect(page.getByTestId("results")).toContainText("time 15");
  await expect.poll(async () => (await storedResults(page)).length).toBe(1);
});

test("a document shows every target at once and asks for them in order", async ({
  page,
}) => {
  await presetSettings(page, {
    test: { mode: "goal", kind: "document", count: 10 },
  });
  await open(page);
  await expect(target(page)).toHaveCount(1);
  await expect(page.getByTestId("upcoming")).toHaveCount(9);
  await solveTask(page);
  await expect(page.getByTestId("upcoming")).toHaveCount(8);
  await expect(page.getByTestId("live")).toHaveText("1/10");
});

test("an unlimited test keeps going and Alt-q quits it without saving", async ({
  page,
}) => {
  await open(page);
  for (let n = 0; n < 6; n++) await solveTask(page);
  await press(page, "Alt+q");
  await waitForReady(page);
  await expect(page.getByTestId("results")).toHaveCount(0);
  expect(await storedResults(page)).toEqual([]);
});

test("the editor keeps its 77 column width when the text changes", async ({
  page,
}) => {
  await open(page);
  const buffer = page.locator(".buffer");
  // 77ch in the editor's own font: the gutter, 72 text columns and the cursor.
  const expected = await buffer.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
    probe.textContent = "0".repeat(77);
    el.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  });
  // Six tasks cross a text switch (a new snippet every five tasks).
  for (let n = 0; n <= 6; n++) {
    const width = (await buffer.boundingBox())?.width ?? 0;
    expect(width).toBeCloseTo(expected, 0);
    if (n < 6) await solveTask(page);
  }
});

test("a command outside the chosen skills is blocked with a notice", async ({
  page,
}) => {
  await open(page);
  const ruler = await page.getByTestId("ruler").textContent();
  await press(page, "$");
  await expect(page.getByTestId("blocked")).toHaveText(
    "$ is in line positions, which is not selected",
  );
  await expect(page.getByTestId("ruler")).toHaveText(ruler ?? "");
  await press(page, "i");
  await expect(page.getByTestId("blocked")).toHaveText(
    "i is in insert and append, which is not selected",
  );
  await expect(page.getByTestId("mode")).toHaveText("NORMAL");
});

test("hints can be turned off, and the choice is remembered", async ({
  page,
}) => {
  await open(page);
  await bar(page).getByRole("button", { name: "hints", exact: true }).click();
  await waitForReady(page);
  await expect(page.getByTestId("hint")).toHaveCount(0);
  await page.reload();
  await waitForReady(page);
  await expect(page.getByTestId("hint")).toHaveCount(0);
  await expect(target(page)).toHaveCount(1);
});

test("the skill picker changes and remembers the practiced skills", async ({
  page,
}) => {
  await open(page);
  const movement = bar(page).getByRole("button", { name: "movement" });
  await movement.click();
  await expect(movement).toHaveAttribute("aria-expanded", "true");
  const picker = page.getByRole("dialog", { name: "movement skills" });
  await expect(picker).toBeVisible();
  await picker.getByRole("checkbox", { name: /find in line/ }).check();
  await picker
    .getByRole("checkbox", { name: /word motions/ })
    .first()
    .uncheck();
  // The test waits for the panel to close before it restarts.
  await expect(page.locator('.runner[data-fading="true"]')).toHaveCount(0);
  await expect(movement).toHaveAttribute(
    "title",
    "basic movement, find in line",
  );
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(movement).toHaveAttribute("aria-expanded", "false");
  await waitForReady(page);

  // Keys go back to the editor once the picker closes.
  await solveTask(page);

  await page.reload();
  await waitForReady(page);
  expect(
    JSON.parse(
      (await page.evaluate((k) => localStorage.getItem(k), SETTINGS_KEY))!,
    ),
  ).toMatchObject({ version: 1, groups: ["basic-movement", "find-in-line"] });

  // With nothing chosen there is nothing to practice.
  await movement.click();
  await picker.getByRole("button", { name: "none" }).click();
  await expect(movement).toHaveAttribute("data-chosen", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("notice")).toHaveText(
    "choose at least one skill to practice",
  );
});

test("keys in the skill picker never reach vim, even after a switch", async ({
  page,
}) => {
  await open(page);
  const practice = page.locator(".practice");
  const start = await cursor(page).boundingBox();
  const movement = bar(page).getByRole("button", { name: "movement" });
  await movement.click();
  const find = page
    .getByRole("dialog", { name: "movement skills" })
    .getByRole("checkbox", { name: /find in line/ });
  await find.check();
  await find.uncheck();
  // The switch drops the focused checkbox, and the panel keeps the keys.
  await bar(page).getByRole("button", { name: "editing" }).click();
  await expect(
    page.getByRole("dialog", { name: "editing skills" }),
  ).toBeVisible();
  await press(page, "j", "w");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(practice).toHaveAttribute("data-phase", "ready");
  expect(await cursor(page).boundingBox()).toEqual(start);

  // Tab cycles through the panel and never reaches the editor behind it.
  await movement.click();
  const picker = page.getByRole("dialog", { name: "movement skills" });
  await expect(picker).toBeVisible();
  for (let i = 0; i < 15; i++) await page.keyboard.press("Tab");
  await expect(picker.locator(":focus")).toHaveCount(1);
  for (let i = 0; i < 15; i++) await page.keyboard.press("Shift+Tab");
  await expect(picker.locator(":focus")).toHaveCount(1);
  await press(page, "j", "w");
  await expect(practice).toHaveAttribute("data-phase", "ready");
  expect(await cursor(page).boundingBox()).toEqual(start);

  // The Escape that closes the panel is not typed into the editor.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(practice).toHaveAttribute("data-phase", "ready");
  expect(await cursor(page).boundingBox()).toEqual(start);
});

test("another category switches the panel, and a click outside closes it", async ({
  page,
}) => {
  await open(page);
  await bar(page).getByRole("button", { name: "visual" }).click();
  const picker = page.getByRole("dialog", { name: "visual skills" });
  await expect(picker.getByRole("checkbox")).toHaveCount(4);
  // Another category's button switches the panel.
  await bar(page).getByRole("button", { name: "movement" }).click();
  await expect(
    page.getByRole("dialog", { name: "movement skills" }),
  ).toBeVisible();
  const hint = page.locator(".focus-hint");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The editor has the keys again.
  await expect(hint).toHaveAttribute("data-visible", "false");

  // So it does after a click on the dimmed test behind the panel.
  await bar(page).getByRole("button", { name: "movement" }).click();
  await expect(
    page.getByRole("dialog", { name: "movement skills" }),
  ).toBeVisible();
  const runner = (await page.locator(".runner").boundingBox())!;
  await page.mouse.click(runner.x + 16, runner.y + runner.height / 2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(hint).toHaveAttribute("data-visible", "false");
  await solveTask(page);
});

test("test options pick the type and size, including a custom one", async ({
  page,
}) => {
  await open(page);
  await bar(page).getByRole("button", { name: "goal" }).click();
  await waitForReady(page);
  await expect(page.getByTestId("live")).toHaveText("0/25");
  await bar(page).getByRole("button", { name: "custom" }).click();
  const input = bar(page).getByRole("spinbutton", {
    name: "custom task count",
  });
  await input.fill("7");
  await input.press("Enter");
  await waitForReady(page);
  await expect(page.getByTestId("live")).toHaveText("0/7");
  // Keys reach the editor again after typing in the box.
  await solveTask(page);
  await expect(page.getByTestId("live")).toHaveText("1/7");
});

test("the test bar stays balanced whatever is chosen", async ({ page }) => {
  await open(page);
  const middle = page.viewportSize()!.width / 2;
  const box = async (selector: string) =>
    (await bar(page).locator(selector).boundingBox())!;
  const pill = (name: string) =>
    bar(page).getByRole("button", { name, exact: true }).locator("..");
  const hints = pill("hints");
  const texts = pill("texts");
  const skills = await box(".bar-categories");
  expect(skills.x + skills.width / 2).toBeCloseTo(middle, 0);
  const gaps: Record<string, number> = {};
  for (const name of ["goal", "document", "unlimited", "time"]) {
    await bar(page).getByRole("button", { name, exact: true }).click();
    // Let the options finish opening or closing.
    await expect
      .poll(() =>
        page
          .locator(".bar-stack, .bar-options")
          .evaluateAll((all) =>
            all.every((r) => r.getAnimations().length === 0),
          ),
      )
      .toBe(true);
    const modes = await box(".bar-modes");
    const beside = (await hints.boundingBox())!;
    const last = (await texts.boundingBox())!;
    // The settings are centered as a whole, in one row above the skills.
    expect((modes.x + last.x + last.width) / 2, name).toBeCloseTo(middle, 0);
    expect(last.y).toBeCloseTo(modes.y, 0);
    expect(modes.y + modes.height).toBeLessThan(skills.y);
    expect(await box(".bar-categories")).toEqual(skills);
    // Hints follows whatever options show, or the types when there are none,
    // and texts follows hints.
    const after = name === "unlimited" ? modes : await box(".bar-options");
    gaps[name] = beside.x - (after.x + after.width);
    expect(last.x - (beside.x + beside.width), name).toBeCloseTo(gaps[name], 0);
  }
  for (const gap of Object.values(gaps)) expect(gap).toBeCloseTo(gaps.time!, 0);
  expect(gaps.time).toBeGreaterThan(0);

  // Vim has fewer skills, which stay centered too.
  await page.getByRole("radio", { name: "vim", exact: true }).click();
  // Seven categories, and the presets before them.
  await expect(bar(page).locator(".bar-categories .bar-category")).toHaveCount(
    8,
  );
  const fewer = await box(".bar-categories");
  expect(fewer.width).toBeLessThan(skills.width);
  expect(fewer.x + fewer.width / 2).toBeCloseTo(middle, 0);
});

test("hints slides straight to its new place when the options change", async ({
  page,
}) => {
  await open(page);
  const hints = bar(page)
    .getByRole("button", { name: "hints", exact: true })
    .locator("..");
  for (const name of ["goal", "time", "unlimited", "goal", "document"]) {
    // Record where hints is on every frame while the options change, until
    // it has rested for a while after moving.
    const path = hints.evaluate(
      (el) =>
        new Promise<number[]>((resolve) => {
          const xs: number[] = [];
          const start = performance.now();
          let moved = start;
          const frame = (): void => {
            const now = performance.now();
            const x = el.getBoundingClientRect().x;
            if (xs.length > 0 && x !== xs.at(-1)) moved = now;
            xs.push(x);
            const settled = moved > start && now - moved > 300;
            if (settled || now - start > 5_000) resolve(xs);
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }),
    );
    await bar(page).getByRole("button", { name, exact: true }).click();
    const xs = await path;
    const moves = xs.slice(1).map((x, i) => x - xs[i]!);
    const direction = Math.sign(xs.at(-1)! - xs[0]!);
    expect(direction, `${name} moves hints`).not.toBe(0);
    // Never back the other way, as it did when the sets' widths raced.
    expect(
      moves.filter((m) => Math.sign(m) === -direction && Math.abs(m) > 0.5),
      `${name}: ${xs.map(Math.round).join(" ")}`,
    ).toEqual([]);
  }
});

for (const [width, height] of [
  [1280, 720],
  [1440, 900],
] as const) {
  test(`fits a ${width}x${height} window without scrolling`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await presetSettings(page, {
      test: { mode: "goal", kind: "tasks", count: 10 },
    });
    await open(page);
    // Texts differ in length; the page must fit them all.
    for (let n = 0; n < 4; n++) {
      expect(
        await page.evaluate(() => [
          document.documentElement.scrollHeight <= window.innerHeight,
          document.documentElement.scrollWidth <= window.innerWidth,
        ]),
      ).toEqual([true, true]);
      await press(page, "Alt+r");
      await waitForReady(page);
    }
  });
}

test("a worker that does not load is told, and a restart tries again", async ({
  page,
}) => {
  let broken = true;
  await page.route(/worker[^/]*\.js/, (route) =>
    broken ? route.abort() : route.continue(),
  );
  await presetSettings(page, {});
  await page.goto("/");
  await expect(page.getByTestId("notice")).toHaveText(
    "something went wrong making tasks. alt+r tries again",
  );
  broken = false;
  await press(page, "Alt+r");
  await waitForReady(page);
  await solveTask(page);
});

/** Makes the worker answer that no task can be made after its first `count`. */
async function failAfter(page: Page, count: number): Promise<void> {
  await page.addInitScript((most) => {
    const RealWorker = window.Worker;
    window.Worker = class extends RealWorker {
      private made = 0;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event: MessageEvent) => {
          const message = event.data as { type: string; session: number };
          if (message.type !== "tasks") return;
          if (++this.made <= most) return;
          event.stopImmediatePropagation();
          if (this.made > most + 1) return;
          const data = {
            type: "error",
            session: message.session,
            noTask: true,
            message: "",
          };
          this.dispatchEvent(new MessageEvent("message", { data }));
        });
      }
    };
  }, count);
}

test("a task that cannot be made is told only once it is reached", async ({
  page,
}) => {
  await failAfter(page, 2);
  await open(page);
  await solveTask(page);
  await expect(page.getByTestId("hint-step").first()).toBeVisible();
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await press(page, ...(await hintKeys(page)));
  await expect(page.getByTestId("notice")).toBeVisible();
});

test("a finished test keeps its results when a later task cannot be made", async ({
  page,
}) => {
  await failAfter(page, 2);
  await presetSettings(page, { test: { mode: "time", seconds: 15 } });
  await open(page);
  await solveTask(page);
  await expect(page.getByTestId("results")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByTestId("notice")).toHaveCount(0);
});
