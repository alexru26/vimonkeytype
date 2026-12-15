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
