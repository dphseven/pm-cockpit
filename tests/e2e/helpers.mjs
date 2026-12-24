import { expect } from "@playwright/test";

/**
 * Navigates to a route and waits until initial hydration removes `cockpit-loading`.
 * @param {import("@playwright/test").Page} page
 * @param {string} route
 */
export async function gotoReady(page, route = "/index.html") {
  await page.goto(route);
  await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);
}

/**
 * Clicks `#btn-new-intent` in the Notes view and waits for `POST /api/notes`
 * to finish and `#note-title-input` to receive focus before returning.
 * Prevents typing into the previously selected note while creation is in flight.
 * @param {import("@playwright/test").Page} page
 */
export async function createNewNote(page) {
  const [resp] = await Promise.all([
    page.waitForResponse((res) => res.url().includes("/api/notes") && res.request().method() === "POST"),
    page.click("#btn-new-intent"),
  ]);
  expect(resp.ok()).toBe(true);
  await expect(page.locator("#note-title-input")).toBeFocused();
  return resp;
}

/**
 * Waits for a PATCH response matching the given URL substring.
 * @param {import("@playwright/test").Page} page
 * @param {string} pathFragment
 */
export function waitForPatch(page, pathFragment) {
  return page.waitForResponse(
    (res) => res.url().includes(pathFragment) && res.request().method() === "PATCH"
  );
}
