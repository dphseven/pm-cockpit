import { test, expect } from "@playwright/test";

test.describe("To-Dos, Notes & Folder Sync", () => {
  test("To-Do priority cycling, star, and blocked toggles persist via HTTP Port", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="todos"]');

    const rows = page.locator("#todos-tbody tr:has(.status-cycle)");
    const beforeCount = await rows.count();
    await page.click("#btn-new-intent");
    await expect(rows).toHaveCount(beforeCount + 1);
    const row = rows.first();

    const prioBtn = row.locator(".priority-cycle");
    const initialPrio = (await prioBtn.textContent())?.trim();
    await prioBtn.click();
    const nextPrio = (await prioBtn.textContent())?.trim();
    expect(nextPrio).not.toBe(initialPrio);

    await row.locator(".star-toggle").click();
    await expect(row.locator(".star-toggle")).toHaveClass(/is-starred/);

    await row.locator(".blocked-toggle").click();
    await expect(row.locator(".blocked-toggle")).toHaveClass(/is-blocked/);

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/todos");
        const todos = await res.json();
        return Array.isArray(todos) && todos.some((t) => t.priority === nextPrio && t.starred === true && t.blocked === true);
      })
      .toBe(true);
  });

  test("Notes bulk import creates meetings and rescheduling moves note date", async ({ page, request }) => {
    await request.post("/api/dev/reset");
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

    await expect
      .poll(async () => {
        const idxRes = await request.get("/api/notes");
        const idx = await idxRes.json();
        for (const item of idx) {
          const nRes = await request.get(`/api/notes/${item.slug}`);
          const note = await nRes.json();
          if (note.content?.includes('"date":"2026-12-18"')) return true;
        }
        return false;
      })
      .toBe(true);
  });

  test("Offline / Read-Only banner and sync badge appear when /api/env fails", async ({ page }) => {
    await page.route("**/api/env", (route) => route.fulfill({ status: 404, body: "{}" }));

    await page.goto("/index.html");
    const banner = page.locator("#offline-readonly-banner");
    await expect(banner).not.toHaveClass(/hidden/);
    await expect(page.locator("#offline-readonly-text")).toContainText("Offline / Read-Only");
    await expect(page.locator("#sync-status-badge")).toHaveText("Offline / Read-Only");
  });

  test("Offline / Read-Only banner appears when initial collection GET fails with 500", async ({ page }) => {
    await page.route("**/api/collection/todos", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"db down"}' })
    );

    await page.goto("/index.html");
    await expect(page.locator("#offline-readonly-banner")).not.toHaveClass(/hidden/);
    await expect(page.locator("#sync-status-badge")).toHaveText("Offline / Read-Only");
  });
});
