import { expect, test } from "@playwright/test";

test("landing to dashboard via search", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("air");
  await page.getByRole("combobox", { name: "Search a city" }).first().fill("delhi");
  await page.getByRole("option", { name: /Delhi/ }).first().click();
  await expect(page).toHaveURL(/\/city\/delhi/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Delhi", { ignoreCase: true });
});

test("scale switch updates the dashboard URL", async ({ page }) => {
  await page.goto("/city/delhi");
  await page.getByRole("button", { name: "India" }).click();
  await expect(page).toHaveURL(/scale=in/);
  await page.getByRole("button", { name: "US" }).click();
  await expect(page).toHaveURL(/scale=us/);
});

test("range switch works", async ({ page }) => {
  await page.goto("/city/delhi");
  await page.getByRole("button", { name: "1y", exact: true }).click();
  await expect(page).toHaveURL(/range=1y/);
});

test("compare with three cities", async ({ page }) => {
  await page.goto("/compare?cities=delhi,mumbai");
  await page.getByLabel(/add/i).selectOption("london");
  await page.getByRole("button", { name: /add city|add/i }).click();
  await expect(page).toHaveURL(/cities=delhi,mumbai,london/);
  await expect(page.getByText("London").first()).toBeVisible();
});

test("map loads with control panel", async ({ page }) => {
  await page.goto("/map");
  await expect(page.getByLabel(/pollutant/i)).toBeVisible();
  await expect(page.getByLabel(/time/i).or(page.getByRole("slider"))).toBeVisible();
});

test("video pause toggle works", async ({ page }) => {
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /pause background/i }).first();
  await toggle.click();
  await expect(page.getByRole("button", { name: /play background/i }).first()).toBeVisible();
});
