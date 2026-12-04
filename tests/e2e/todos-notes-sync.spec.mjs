import { test, expect } from "@playwright/test";

test.describe("To-Dos, Notes & Folder Sync", () => {
  test("To-Do priority cycling, star, and blocked toggles persist to localStorage", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="todos"]');

    await page.click("#btn-new-intent");
    const row = page.locator("#todos-tbody tr:has(.status-cycle)").first();

    const prioBtn = row.locator(".priority-cycle");
    const initialPrio = (await prioBtn.textContent())?.trim();
    await prioBtn.click();
    const nextPrio = (await prioBtn.textContent())?.trim();
    expect(nextPrio).not.toBe(initialPrio);

    await row.locator(".star-toggle").click();
    await expect(row.locator(".star-toggle")).toHaveClass(/is-starred/);

    await row.locator(".blocked-toggle").click();
    await expect(row.locator(".blocked-toggle")).toHaveClass(/is-blocked/);

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pm_cockpit_todos_v1") || "{}"));
    expect(stored.todos[0].priority).toBe(nextPrio);
    expect(stored.todos[0].starred).toBe(true);
    expect(stored.todos[0].blocked).toBe(true);
  });

  test("Notes bulk import creates meetings and rescheduling moves note date", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="notes"]');

    await page.click("#btn-import-meetings-open");
    await expect(page.locator("#import-meetings-modal")).not.toHaveClass(/hidden/);

    await page.fill("#notes-import-date", "2026-12-10");
    await page.fill("#notes-import-input", "Standup; Architecture Review");
    await page.click("#btn-import-meetings");

    await expect(page.locator("#import-meetings-modal")).toHaveClass(/hidden/);
    await expect(page.locator("#notes-days-container")).toContainText("Standup");
    await expect(page.locator("#notes-days-container")).toContainText("Architecture Review");

    // Reschedule the currently selected note to a new date
    await page.locator("#note-reschedule-date").evaluate((el) => {
      el.value = "2026-12-18";
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pm_cockpit_notes_v1") || "{}"));
    const moved = (stored.notes || []).find((n) => n.date === "2026-12-18");
    expect(moved).toBeTruthy();
  });

  test("Folder reconnect banner appears when expected folder is disconnected and can be dismissed", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("pm_cockpit_folder_expected", "my-cockpit-data");
    });

    await page.goto("/index.html");
    const banner = page.locator("#folder-reconnect-banner");
    await expect(banner).not.toHaveClass(/hidden/);
    await expect(page.locator("#folder-reconnect-text")).toContainText("my-cockpit-data");

    await page.click("#btn-banner-dismiss");
    await expect(banner).toHaveClass(/hidden/);
  });
});
