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

    const waitForTodoPatch = () =>
      page.waitForResponse(
        (res) => res.url().includes("/api/collection/todos/items/") && res.request().method() === "PATCH"
      );

    const prioBtn = row.locator(".priority-cycle");
    const initialPrio = (await prioBtn.textContent())?.trim();
    await Promise.all([waitForTodoPatch(), prioBtn.click()]);
    const nextPrio = (await prioBtn.textContent())?.trim();
    expect(nextPrio).not.toBe(initialPrio);

    await Promise.all([waitForTodoPatch(), row.locator(".star-toggle").click()]);
    await expect(row.locator(".star-toggle")).toHaveClass(/is-starred/);

    await Promise.all([waitForTodoPatch(), row.locator(".blocked-toggle").click()]);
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
  });

  test("Offline / Read-Only banner appears when initial collection GET fails with 500", async ({ page }) => {
    await page.route("**/api/collection/todos", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"db down"}' })
    );

    await page.goto("/index.html");
    await expect(page.locator("#offline-readonly-banner")).not.toHaveClass(/hidden/);
  });

  test("To-Do status filter toggles between Pending (non-done) and Done", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/todos");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    const filterBtns = page.locator("#todo-status-filters .seg-btn");
    await expect(filterBtns).toHaveText(["Pending", "Done"]);
    await expect(page.locator('#todo-status-filters .seg-btn[data-todo-status="pending"]')).toHaveClass(/active/);

    // Create two to-dos: one stays doing, one cycles to done
    const rows = page.locator("#todos-tbody tr:has(.status-cycle)");
    const beforeCount = await rows.count();
    await page.click("#btn-new-intent");
    await expect(rows).toHaveCount(beforeCount + 1);
    await rows.first().locator(".todo-editor").fill("Pending doing task");
    await rows.first().locator(".todo-editor").blur();
    const pendingRow = page.locator("#todos-tbody tr", { hasText: "Pending doing task" });
    // Click status once: todo -> doing
    await pendingRow.locator(".status-cycle").click();
    await expect(pendingRow.locator(".status-cycle")).toHaveAttribute("data-status", "doing");

    // Create another to-do and cycle it to done (todo -> doing -> done)
    await page.click("#btn-new-intent");
    await expect(rows).toHaveCount(beforeCount + 2);
    await rows.first().locator(".todo-editor").fill("Completed done task");
    await rows.first().locator(".todo-editor").blur();
    const doneRow = page.locator("#todos-tbody tr", { hasText: "Completed done task" });
    await doneRow.locator(".status-cycle").click();
    await expect(doneRow.locator(".status-cycle")).toHaveAttribute("data-status", "doing");
    await doneRow.locator(".status-cycle").click();
    await expect(doneRow.locator(".status-cycle")).toHaveAttribute("data-status", "done");

    // Wait for the 1.2s pendingDoneIds grace window to expire so done item leaves Pending
    await expect(page.locator("#todos-tbody")).not.toContainText("Completed done task", { timeout: 5000 });
    await expect(page.locator("#todos-tbody")).toContainText("Pending doing task");

    // Switch to Done filter: shows only done items
    await page.click('#todo-status-filters .seg-btn[data-todo-status="done"]');
    await expect(page.locator("#todos-tbody")).toContainText("Completed done task");
    await expect(page.locator("#todos-tbody")).not.toContainText("Pending doing task");
  });

  test("Notes editor removes leading bullet point on Backspace at start of item", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/notes");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    await page.click("#btn-new-intent");
    const editor = page.locator("#note-rich-editor");
    await editor.click();
    // Clear any existing content and type "- First item"
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("- First item");

    await expect(editor.locator("ul > li")).toHaveCount(1);
    await expect(editor.locator("ul > li")).toHaveText("First item");

    // Move caret to start of "First item" and press Backspace
    await page.keyboard.press("Home");
    await page.keyboard.press("Backspace");

    await expect(editor.locator("ul")).toHaveCount(0);
    await expect(editor).toContainText("First item");

    // Now test multi-item list: "- Alpha" + Enter + "Beta", then Backspace at start of "Alpha"
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("- Alpha");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Beta");
    await expect(editor.locator("ul > li")).toHaveCount(2);

    // Move caret to start of first <li> ("Alpha")
    await editor.evaluate((el) => {
      const firstLi = el.querySelector("ul > li");
      const range = document.createRange();
      range.setStart(firstLi.firstChild, 0);
      range.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await page.keyboard.press("Backspace");

    await expect(editor.locator("ul > li")).toHaveCount(1);
    await expect(editor.locator("ul > li")).toHaveText("Beta");
    await expect(editor).toContainText("Alpha");
  });

  test("Notes editor supports headings, underline/strikethrough, auto-link paste, and paste sanitization", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/notes");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    await page.click("#btn-new-intent");
    const editor = page.locator("#note-rich-editor");
    await editor.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");

    // 1. Headings (#, ##, ###)
    await page.keyboard.type("# Heading One");
    await page.keyboard.press("Enter");
    await page.keyboard.type("## Heading Two");
    await page.keyboard.press("Enter");
    await expect(editor.locator("h1")).toHaveText("Heading One");
    await expect(editor.locator("h2")).toHaveText("Heading Two");

    // 2. Underline (Ctrl+U) & Strikethrough (Ctrl+Shift+X)
    await page.keyboard.press("Control+u");
    await page.keyboard.type("Underlined");
    await page.keyboard.press("Control+u");
    await page.keyboard.type(" ");
    await page.keyboard.press("Control+Shift+x");
    await page.keyboard.type("Struck");
    await page.keyboard.press("Control+Shift+x");
    await expect(editor.locator("u")).toHaveText("Underlined");
    await expect(editor.locator("s, strike")).toHaveText("Struck");

    // 3. Auto-link plain pasted URL without selection
    await editor.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "https://example.com/docs");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(editor.locator('a[href="https://example.com/docs"]')).toHaveText("https://example.com/docs");

    // 4. Sanitize pasted HTML (strips disallowed tags/styles, preserves <b>)
    await editor.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/html", '<span style="color:red">Clean</span> <b>Bold</b><script>alert(1)</script>');
      dt.setData("text/plain", "Clean Bold");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(editor).toContainText("Clean Bold");
    await expect(editor.locator("span")).toHaveCount(0);
    await expect(editor.locator("script")).toHaveCount(0);
    await expect(editor.locator("b")).toHaveText("Bold");
  });
});
