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
