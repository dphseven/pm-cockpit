import { test, expect } from "@playwright/test";
import { createNewNote, gotoReady } from "./helpers.mjs";

test.describe("Advanced Workflows (Media, @todo Extraction, Raw JSON & Clear)", () => {
  test("Notes @todo extraction pulls action items into To-Dos", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html");
    await page.click('.nav-item[data-view="notes"]');

    await createNewNote(page);
    await page.fill("#note-title-input", "Legal Sync");
    const editor = page.locator("#note-rich-editor");
    await editor.click();
    await editor.type("@todo Follow up with legal");

    await page.click("#btn-process-todos");

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/todos");
        const todos = await res.json();
        return Array.isArray(todos) && todos.some((t) => (t.html || "").includes("Follow up with legal"));
      })
      .toBe(true);
  });

  test("Notes image paste stores media in IndexedDB and opens/closes lightbox", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html");
    await page.click('.nav-item[data-view="notes"]');
    await createNewNote(page);

    const editor = page.locator("#note-rich-editor");
    await editor.click();

    await editor.evaluate(async (el) => {
      // 1x1 transparent PNG
      const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], "pixel.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });

    const pastedImg = editor.locator("img[data-media-id]");
    await expect(pastedImg).toBeVisible();

    await pastedImg.hover();
    await page.click('#note-img-overlay button[data-img-action="zoom"]');
    await expect(page.locator("#media-lightbox-modal")).not.toHaveClass(/hidden/);

    await page.keyboard.press("Escape");
    await expect(page.locator("#media-lightbox-modal")).toHaveClass(/hidden/);
  });

  test("Raw JSON modal validates errors and applies updated intent.json", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html#/intent");
    await expect(page.locator("#intent-list")).not.toBeEmpty();

    await page.keyboard.press("Control+k");
    await page.fill("#cmd-input", "View / Edit Raw intent.json");
    await page.locator("#cmd-list .cmd-item", { hasText: "View / Edit Raw intent.json" }).click();

    await expect(page.locator("#json-modal")).not.toHaveClass(/hidden/);

    // Invalid JSON shows error
    await page.fill("#raw-json-textarea", "{ invalid json");
    await page.click("#btn-apply-raw-json");
    await expect(page.locator("#raw-json-error")).not.toBeEmpty();

    // Valid JSON applies and updates intent list
    await page.fill(
      "#raw-json-textarea",
      JSON.stringify({
        operatingFocus: "Q4 Focus",
        intents: [{ id: "raw-1", title: "Applied From Raw JSON", horizon: "now", status: "on-track", epics: [], links: [] }],
      })
    );
    await page.click("#btn-apply-raw-json");

    await expect(page.locator("#json-modal")).toHaveClass(/hidden/);
    await expect(page.locator("#intent-list")).toContainText("Applied From Raw JSON");
  });

  test("Settings Clear Cached Issues empties stored Jira issues", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await request.put("/api/collection/jira", {
      data: {
        config: { baseUrl: "https://jira.mock.local" },
        issues: [{ key: "PM-999", summary: "Stale Issue" }],
        lastSyncedAt: "2026-12-01T00:00:00.000Z",
        syncSource: "api",
      },
    });

    await page.goto("/index.html");
    await page.click('.nav-item[data-view="settings"]');
    await page.click('.settings-tab[data-settings-tab="dev"]');
    await page.click("#btn-jira-cmd-clear");

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/jira");
        const data = await res.json();
        return Array.isArray(data.issues) ? data.issues.length : -1;
      })
      .toBe(0);
  });
});
