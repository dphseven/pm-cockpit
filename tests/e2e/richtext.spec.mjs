import { test, expect } from "@playwright/test";
import { gotoReady } from "./helpers.mjs";

test.describe("Rich Text & HTML Sanitization", () => {
  test("sanitizeTodoHtml strips XSS vectors, unsafe URLs, and invalid media attributes", async ({ page }) => {
    await page.goto("/index.html");

    const results = await page.evaluate(async () => {
      const { sanitizeTodoHtml } = await import("/src/core/richText.js");

      return {
        scriptTag: sanitizeTodoHtml(`Hello <script>alert(1)</script><b>world</b>`),
        eventHandler: sanitizeTodoHtml(`<b onclick="alert(1)" style="color:red">Bold</b>`),
        unsafeLink: sanitizeTodoHtml(`<a href="javascript:alert(1)">Click</a>`),
        safeLink: sanitizeTodoHtml(`<a href="https://example.com" onclick="evil()">Docs</a>`),
        invalidMedia: sanitizeTodoHtml(`<img data-media-id="../etc/passwd" src="x" onerror="alert(1)">`),
        validMedia: sanitizeTodoHtml(`<img data-media-id="media_123.png" data-width="300" alt="Diagram" onclick="x()">`),
      };
    });

    expect(results.scriptTag).not.toContain("<script");
    expect(results.scriptTag).toContain("<b>world</b>");

    expect(results.eventHandler).toBe("<b>Bold</b>");

    expect(results.unsafeLink).toBe("Click");
    expect(results.unsafeLink).not.toContain("<a");

    expect(results.safeLink).toContain('href="https://example.com"');
    expect(results.safeLink).toContain('target="_blank"');
    expect(results.safeLink).toContain('rel="noopener noreferrer"');
    expect(results.safeLink).not.toContain("onclick");

    expect(results.invalidMedia).toBe("");

    expect(results.validMedia).toContain('data-media-id="media_123.png"');
    expect(results.validMedia).toContain('data-width="300"');
    expect(results.validMedia).not.toContain("onclick");
  });

  test("To-Do contentEditable converts '- ' into an unordered list and persists", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="todos"]');

    const rows = page.locator("#todos-tbody tr:has(.status-cycle)");
    const beforeCount = await rows.count();
    await page.click("#btn-new-intent");
    await expect(rows).toHaveCount(beforeCount + 1);
    const editable = rows.first().locator('[contenteditable="true"]').first();
    await editable.click();
    await editable.type("- ");
    await editable.type("Bullet item");
    await expect(editable.locator("ul li")).toContainText("Bullet item");
    await editable.blur();

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/todos");
        const todos = await res.json();
        return Array.isArray(todos) && todos.some((t) => t.html?.includes("<ul>") && t.html?.includes("Bullet item"));
      })
      .toBe(true);
  });

  test("To-Do contentEditable converts '1. ' to ordered list, indents on Tab, and links pasted URLs", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html");
    await page.click('.nav-item[data-view="todos"]');

    const rows = page.locator("#todos-tbody tr:has(.status-cycle)");
    const beforeCount = await rows.count();
    await page.click("#btn-new-intent");
    await expect(rows).toHaveCount(beforeCount + 1);
    const editable = rows.first().locator('[contenteditable="true"]').first();
    await editable.click();
    await editable.type("1. ");
    await editable.type("Step one");
    await editable.press("Enter");
    await editable.type("Sub step");
    await editable.press("Tab");

    await expect(editable.locator("ol li")).toHaveCount(2);
    await expect(editable.locator("ol ul, ol ol")).toBeVisible();

    // Paste an https:// URL over selected text to turn it into a safe link
    await editable.evaluate((el) => {
      const p = document.createElement("div");
      p.textContent = "Read spec";
      el.appendChild(p);
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);

      const dt = new DataTransfer();
      dt.setData("text/plain", "https://example.com/spec");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });

    const link = editable.locator('a[href="https://example.com/spec"]');
    await expect(link).toHaveText("Read spec");
  });
});
