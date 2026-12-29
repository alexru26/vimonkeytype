import { expect, test, type Page } from "@playwright/test";
import { waitForReady } from "./practice";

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

test("a shared link has a preview with the page's own address", async ({
  page,
}) => {
  const site = "https://alexru26.github.io/vimonkeytype/";
  const tag = (name: string) =>
    page.locator(`meta[property="${name}"], meta[name="${name}"]`);
  await page.goto("/stats/");

  await expect(tag("og:title")).toHaveAttribute(
    "content",
    "stats - vimonkeytype",
  );
  await expect(tag("og:url")).toHaveAttribute("content", `${site}stats/`);
  await expect(tag("twitter:card")).toHaveAttribute(
    "content",
    "summary_large_image",
  );
  const image = (await tag("og:image").getAttribute("content")) ?? "";
  expect(image.startsWith(site)).toBe(true);
  const response = await page.request.get(`/${image.slice(site.length)}`);
  expect(response.headers()["content-type"]).toBe("image/png");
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

test.describe("theme toggle", () => {
  const DARK = "rgb(15, 25, 31)";
  const LIGHT = "rgb(231, 238, 232)";
  const option = (page: Page, name: string) =>
    page.getByRole("radio", { name });

  test("pins light or dark over the system preference and remembers it", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await expect(page.locator(".practice[data-ready=true]")).toBeAttached();
    await expect(option(page, "system")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("body")).toHaveCSS("background-color", LIGHT);

    await option(page, "dark").click();
    await expect(option(page, "dark")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("body")).toHaveCSS("background-color", DARK);

    // The editor keeps keyboard focus after the click.
    await waitForReady(page);
    await page.keyboard.press("2");
    await expect(page.getByTestId("showcmd")).toHaveText("2");

    await page.reload();
    await expect(option(page, "dark")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("body")).toHaveCSS("background-color", DARK);

    await option(page, "light").click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("body")).toHaveCSS("background-color", LIGHT);
  });

  test("system follows the system preference as it changes", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await option(page, "dark").click();
    await option(page, "system").click();
    await expect(page.locator("body")).toHaveCSS("background-color", LIGHT);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("body")).toHaveCSS("background-color", DARK);

    await page.reload();
    await expect(option(page, "system")).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  test("switches the theme for the page when site data is blocked", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // Browsers that block site data throw from the `localStorage` getter.
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await expect(page.locator(".practice[data-ready=true]")).toBeAttached();
    await expect(option(page, "system")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await option(page, "dark").click();
    await expect(option(page, "dark")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("body")).toHaveCSS("background-color", DARK);
    await waitForReady(page);
    await page.keyboard.press("2");
    await expect(page.getByTestId("showcmd")).toHaveText("2");
    expect(errors).toEqual([]);
  });

  test("shows a saved theme before any script bundle loads", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await page.evaluate(() => localStorage.setItem("theme", "dark"));
    // Without the bundles, only the inline head script can apply the theme.
    await page.route("**/_next/static/**/*.js", (route) => route.abort());
    await page.reload();
    await expect(page.locator("body")).toHaveCSS("background-color", DARK);
    await expect(page.locator('[data-value="dark"]')).toHaveCSS(
      "color",
      "rgb(95, 185, 80)",
    );
  });
});
