import { expect, test, type Page } from "@playwright/test";
import { open, waitForReady } from "./practice";

const bar = (page: Page) => page.getByTestId("test-bar");
const panel = (page: Page) => page.getByRole("dialog", { name: "presets" });

async function openPresets(page: Page): Promise<void> {
  await bar(page).getByRole("button", { name: "presets" }).click();
  await expect(panel(page)).toBeVisible();
}

test("a ready made preset chooses its skills and closes", async ({ page }) => {
  await open(page);
  await openPresets(page);
  await expect(
    panel(page).getByRole("button", { name: /^beginner movement/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await panel(page)
    .getByRole("button", { name: /^text objects/ })
    .click();
  await expect(panel(page)).toBeHidden();
  await expect(
    bar(page).getByRole("button", { name: "text objects" }),
  ).toHaveAttribute("data-chosen", "true");
  await expect(
    bar(page).getByRole("button", { name: "presets" }),
  ).toHaveAttribute("title", "text objects");
  await waitForReady(page);
});

test("own presets are saved, renamed, used and deleted", async ({ page }) => {
  await open(page);
  await openPresets(page);
  const name = panel(page).getByRole("textbox");
  await name.fill("warm up");
  await name.press("Enter");
  const own = page.getByTestId("own-presets");
  await expect(own).toContainText("warm up");
  await expect(page.getByTestId("presets-counter")).toHaveText("1/50");
  await expect(name).toHaveValue("");

  await panel(page).getByRole("button", { name: "rename warm up" }).click();
  const rename = panel(page).getByRole("textbox", {
    name: "new name for warm up",
  });
  await expect(rename).toBeFocused();
  await rename.fill("daily");
  await rename.press("Enter");
  await expect(own).toContainText("daily");

  // Other skills, then back to the preset after a reload.
  await panel(page)
    .getByRole("button", { name: /^text objects/ })
    .click();
  await page.reload();
  await waitForReady(page);
  await openPresets(page);
  const mine = own.getByRole("button", { name: /^daily/ });
  await expect(mine).toHaveAttribute("aria-pressed", "false");
  await mine.click();
  await openPresets(page);
  await expect(mine).toHaveAttribute("aria-pressed", "true");

  await panel(page).getByRole("button", { name: "delete daily" }).click();
  await panel(page)
    .getByRole("button", { name: "really delete daily" })
    .click();
  await expect(own).toHaveCount(0);
  await expect(page.getByTestId("presets-counter")).toHaveText("0/50");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
});

test("saving with the button keeps the keyboard in the panel", async ({
  page,
}) => {
  await open(page);
  await openPresets(page);
  const field = panel(page).getByRole("textbox", { name: /^name for/ });
  const save = panel(page).getByRole("button", { name: "save" });
  const counter = page.getByTestId("presets-counter");
  const practice = page.locator(".practice");

  await field.fill("one");
  await save.click();
  await expect(counter).toHaveText("1/50");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();

  await page.keyboard.type("two");
  await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(counter).toHaveText("2/50");
  await expect(field).toBeFocused();

  await panel(page).getByRole("button", { name: "rename two" }).click();
  await page.keyboard.type("three");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("own-presets")).toContainText("three");
  await expect(panel(page)).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(practice).toHaveAttribute("data-phase", "ready");
});

test("saving the last preset there is room for keeps the focus in the panel", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("vimonkeytype");
        request.onerror = () => reject(new Error("no database"));
        request.onsuccess = () => {
          const db = request.result;
          const change = db.transaction("presets", "readwrite");
          for (let i = 1; i < 50; i++)
            change
              .objectStore("presets")
              .put({ name: `preset ${i}`, groups: ["word-motions"] });
          change.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await waitForReady(page);
  await openPresets(page);
  await expect(page.getByTestId("presets-counter")).toHaveText("49/50");
  await panel(page).getByRole("textbox").fill("last");
  await panel(page).getByRole("button", { name: "save" }).click();
  await expect(page.getByTestId("presets-counter")).toHaveText("50/50");
  await expect(panel(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
});

test("no key reaches the editor behind an open panel", async ({ page }) => {
  await open(page);
  await openPresets(page);
  const blur = () =>
    page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await blur();
  await expect(page.locator("body")).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("Alt+r");
  await expect(page.locator(".practice")).toHaveAttribute(
    "data-phase",
    "ready",
  );
  await page.keyboard.press("Tab");
  await expect(panel(page).locator(":focus")).toHaveCount(1);
  await blur();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: /^Vim editor/ }),
  ).toBeFocused();
});

test("a skill explains its keys without being chosen", async ({ page }) => {
  await open(page);
  await bar(page).getByRole("button", { name: "movement" }).click();
  const picker = page.getByRole("dialog", { name: "movement skills" });
  await picker.getByRole("button", { name: "explain line positions" }).click();
  await expect(
    picker.getByRole("button", { name: "hide line positions" }),
  ).toHaveAttribute("aria-expanded", "true");
  const sheet = picker.getByTestId("cheat-sheet");
  await expect(sheet).toHaveCount(1);
  await expect(sheet).toContainText("end of the line");
  await expect(
    picker.getByRole("checkbox", { name: /^line positions/ }),
  ).not.toBeChecked();
  // Another one takes its place.
  await picker
    .getByRole("button", { name: "explain word motions", exact: true })
    .click();
  await expect(sheet).toHaveCount(1);
  await expect(sheet).toContainText("start of the next word");
  await picker
    .getByRole("button", { name: "hide word motions", exact: true })
    .click();
  await expect(sheet).toHaveCount(0);
});
