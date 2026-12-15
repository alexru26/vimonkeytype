import { expect, test } from "@playwright/test";

test("home page loads from the static export without errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));

  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("vimonkeytype");
  await expect(
    page.getByRole("heading", { level: 1, name: "vimonkeytype" }),
  ).toBeVisible();
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
    "href",
    /icon\.svg/,
  );
  expect(errors).toEqual([]);
});

for (const [colorScheme, background, title] of [
  ["dark", "rgb(15, 25, 31)", "rgb(95, 185, 80)"],
  ["light", "rgb(231, 238, 232)", "rgb(25, 81, 116)"],
] as const) {
  test(`uses the neovim.io ${colorScheme} palette when the system prefers ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");

    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      background,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: "vimonkeytype" }),
    ).toHaveCSS("color", title);
  });
}
