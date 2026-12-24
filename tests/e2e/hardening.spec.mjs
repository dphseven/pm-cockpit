import { test, expect } from "@playwright/test";
import { createNewNote, gotoReady } from "./helpers.mjs";

test.describe("Phase 3 Command Port Hardening", () => {
  test("clean view switches and blurs trigger zero write requests", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    const writes = [];
    page.on("request", (req) => {
      const m = req.method();
      if (m === "POST" || m === "PATCH" || m === "PUT" || m === "DELETE") {
        writes.push(`${m} ${req.url()}`);
      }
    });

    await page.goto("/index.html#/intent");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    // Blur inspector title without editing, then switch across views
    await page.locator("#field-title").focus();
    await page.locator("#field-title").blur();
    await page.click('.nav-item[data-view="notes"]');
    await expect(page.locator("#view-title")).toHaveText("Notes");
    await page.locator("#note-title-input").focus();
    await page.locator("#note-title-input").blur();
    await page.click('.nav-item[data-view="todos"]');
    await expect(page.locator("#view-title")).toHaveText("To-Dos");
    await page.click('.nav-item[data-view="intent"]');
    await expect(page.locator("#view-title")).toHaveText("Intent");

    expect(writes).toEqual([]);
  });

  test("409 Conflict on to-do PATCH rolls back optimistic UI and shows conflict toast", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/todos");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    // Create a to-do first
    const rows = page.locator("#todos-tbody tr:has(.status-cycle)");
    const beforeCount = await rows.count();
    await page.click("#btn-new-intent");
    await expect(rows).toHaveCount(beforeCount + 1);
    const statusPill = rows.first().locator(".status-cycle");
    await expect(statusPill).toHaveAttribute("data-status", "todo");

    // Intercept PATCH with 409 Conflict
    await page.route("**/api/collection/todos/items/*", (route) => {
      if (route.request().method() === "PATCH") {
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Version conflict",
            code: "CONFLICT",
            currentUpdatedAt: "2026-12-09T20:00:00Z",
          }),
        });
      }
      return route.continue();
    });

    await statusPill.click();

    await expect(page.locator("#cockpit-command-toast")).toContainText("Could not save — reload latest state");
    // Optimistic cycle ("doing") must roll back to "todo"
    await expect(statusPill).toHaveAttribute("data-status", "todo");
  });

  test("deleting a note soft-deletes it via DELETE /api/notes/<slug>", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html#/notes");

    await createNewNote(page);
    await expect(page.locator("#note-title-input")).toHaveValue("Untitled Meeting");
    await page.fill("#note-title-input", "Note To Soft Delete");
    await page.click('.nav-item[data-view="todos"]');
    await page.click('.nav-item[data-view="notes"]');

    await page.click("#btn-delete-note");
    await expect(page.locator("#confirm-delete-modal")).not.toHaveClass(/hidden/);
    await Promise.all([
      page.waitForResponse((res) => res.url().includes("/api/notes/") && res.request().method() === "DELETE"),
      page.click("#btn-confirm-delete-ok"),
    ]);

    const res = await request.get("/api/notes");
    const list = await res.json();
    expect(Array.isArray(list) && list.some((n) => n.title === "Note To Soft Delete")).toBe(false);
  });
});
