import { test, expect } from "@playwright/test";

test.describe("PM Cockpit Smoke Suite (Standalone)", () => {
  test("boots with zero console/page errors and loads PI calendar", async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const piCalResponsePromise = page.waitForResponse(
      (res) => res.url().includes("reference-data/pi-calendar.json") && res.status() === 200
    );

    await page.goto("/index.html");
    await piCalResponsePromise;

    await expect(page.locator("#view-title")).toHaveText("To-Dos");
    await expect(page.locator("#view-todos")).toHaveClass(/active/);
    await expect(page).toHaveURL(/#\/todos$/);

    expect(consoleErrors, `Console errors: ${consoleErrors.join("; ")}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
  });

  test("switches cleanly across all primary navigation views", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/index.html");

    const views = [
      { view: "todos", title: "To-Dos" },
      { view: "notes", title: "Notes" },
      { view: "roadmap", title: "Roadmap" },
      { view: "jira", title: "Jira" },
      { view: "settings", title: "Settings" },
      { view: "intent", title: "Intent" },
    ];

    for (const { view, title } of views) {
      await page.click(`.nav-item[data-view="${view}"]`);
      await expect(page.locator("#view-title")).toHaveText(title);
      await expect(page.locator(`#view-${view}`)).toHaveClass(/active/);
    }

    // Verify roadmap timeline rendered content
    await page.click('.nav-item[data-view="roadmap"]');
    await expect(page.locator("#roadmap-timeline-canvas")).not.toBeEmpty();

    expect(pageErrors).toEqual([]);
  });

  test("hash routing preserves view on reload and supports browser back/forward", async ({ page }) => {
    await page.goto("/index.html");
    await expect(page).toHaveURL(/#\/todos$/);

    await page.click('.nav-item[data-view="notes"]');
    await expect(page).toHaveURL(/#\/notes$/);
    await expect(page.locator("#view-notes")).toHaveClass(/active/);

    await page.click('.nav-item[data-view="settings"]');
    await expect(page).toHaveURL(/#\/settings\/appearance$/);
    await expect(page.locator("#view-settings")).toHaveClass(/active/);

    await page.reload();
    await expect(page).toHaveURL(/#\/settings\/appearance$/);
    await expect(page.locator("#view-settings")).toHaveClass(/active/);

    await page.goBack();
    await expect(page).toHaveURL(/#\/notes$/);
    await expect(page.locator("#view-notes")).toHaveClass(/active/);
  });

  test("switches across all settings tabs including About You", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="settings"]');

    const tabs = ["about", "data", "jira", "dev", "appearance"];
    for (const tab of tabs) {
      await page.click(`.settings-tab[data-settings-tab="${tab}"]`);
      await expect(page.locator(`.settings-tab[data-settings-tab="${tab}"]`)).toHaveClass(/active/);
      await expect(page.locator(`#settings-panel-${tab}`)).toHaveClass(/active/);
      await expect(page).toHaveURL(new RegExp(`#/settings/${tab}$`));
    }
  });

  test("switches and persists dark blue and green themes in Settings", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="settings"]');

    for (const theme of ["navy-emerald", "midnight-teal"]) {
      await page.click(`#settings-theme-group [data-theme-choice="${theme}"]`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator(`#settings-theme-group [data-theme-choice="${theme}"]`)).toHaveClass(/active/);
    }

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "midnight-teal");
    await expect(page.locator('#settings-theme-group [data-theme-choice="midnight-teal"]')).toHaveClass(/active/);
  });

  test("creates and cycles a to-do and persists to localStorage", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="todos"]');

    const realRows = page.locator("#todos-tbody tr:has(.status-cycle)");
    const initialCount = await realRows.count();
    await page.click("#btn-new-intent"); // "+ New To-Do" in todos view

    await expect(realRows).toHaveCount(initialCount + 1);

    const firstRow = realRows.first();
    const editable = firstRow.locator('[contenteditable="true"]').first();
    await editable.click();
    await editable.fill("Smoke test action item");
    await editable.blur();

    const statusBtn = firstRow.locator(".status-cycle");
    await expect(statusBtn).toHaveText("To-Do");
    await statusBtn.click();
    await expect(statusBtn).toHaveText("Doing");

    // Verify localStorage persistence
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pm_cockpit_todos_v1") || "{}"));
    expect(Array.isArray(stored.todos)).toBe(true);
    expect(stored.todos[0].status).toBe("doing");
    expect(stored.todos[0].html).toContain("Smoke test action item");

    // Reload and confirm persisted state
    await page.reload();
    await expect(page.locator("#view-title")).toHaveText("To-Dos");
    await expect(page.locator("#todos-tbody tr").first()).toContainText("Smoke test action item");
  });

  test("creates a meeting note and persists to localStorage", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="notes"]');

    await page.click("#btn-new-intent"); // "+ New Meeting" in notes view
    await expect(page.locator("#notes-editor-active")).toBeVisible();

    const titleInput = page.locator("#note-title-input");
    if (await titleInput.count()) {
      await titleInput.fill("Smoke Test Sync");
      await titleInput.blur();
    }

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pm_cockpit_notes_v1") || "{}"));
    expect(stored).toBeTruthy();
  });
});

test.describe("PM Cockpit Smoke Suite (Simulated Wrapper Mode)", () => {
  test("loads assets from relative path, applies CockpitEnv overrides, and invokes hooks", async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // Serve a simulated wrapper page at /wrapper/index.html that loads ../styles.css and ../app.js
    await page.route("**/wrapper/index.html", async (route) => {
      const resp = await route.fetch({ url: "http://127.0.0.1:4173/index.html" });
      let html = await resp.text();
      html = html.replace('href="styles.css"', 'href="../styles.css"');
      html = html.replace(
        '<script defer src="app.js"></script>',
        `<script>
          window.__savedDomains = [];
          window.__onInitCalled = false;
          window.CockpitEnv = {
            mode: "internal",
            envLabel: "Work Mode",
            capabilities: { folderSync: false, jiraSync: true },
            jira: {
              proxyUrl: "/mock-jira-proxy",
              defaultBaseUrl: "https://jira.corp.internal"
            },
            storage: {
              loadState: function (domain) {
                if (domain === "todos") {
                  return {
                    todos: [{
                      id: "todo-ext-1",
                      status: "todo",
                      priority: "P0",
                      starred: true,
                      html: "Injected from wrapper",
                      targetDate: "",
                      blocked: false,
                      requestor: "Wrapper",
                      updatedAt: "2026-11-29T00:00:00.000Z"
                    }]
                  };
                }
                return null;
              },
              saveState: function (domain, data) {
                window.__savedDomains.push({ domain: domain, count: (data.todos || []).length });
              }
            },
            onInit: function (ctx) {
              window.__onInitCalled = Boolean(ctx && typeof ctx.switchView === "function" && typeof ctx.reloadAll === "function");
            }
          };
        </script>
        <script defer src="../app.js"></script>`
      );
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    });

    // Mock Jira proxy endpoint to verify X-Jira-Target routing
    let jiraProxyTarget = null;
    await page.route("**/mock-jira-proxy", async (route) => {
      jiraProxyTarget = route.request().headers()["x-jira-target"] || null;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ issues: [] }),
      });
    });

    const piCalPromise = page.waitForResponse(
      (res) => res.url() === "http://127.0.0.1:4173/reference-data/pi-calendar.json" && res.status() === 200
    );

    await page.goto("/wrapper/index.html");
    await piCalPromise;

    // UI & lifecycle hooks
    await expect(page.locator("#cockpit-env-badge")).toHaveText("Work Mode");
    await expect(page.locator("#btn-connect-folder")).toHaveClass(/hidden/);
    expect(await page.evaluate(() => window.__onInitCalled)).toBe(true);

    // Storage load/save hooks
    await page.click('.nav-item[data-view="todos"]');
    await expect(page.locator("#todos-tbody")).toContainText("Injected from wrapper");
    await page.click("#btn-new-intent");
    const saved = await page.evaluate(() => window.__savedDomains);
    expect(saved.some((entry) => entry.domain === "todos" && entry.count === 2)).toBe(true);

    // Jira proxy hook
    await page.click('.nav-item[data-view="settings"]');
    await page.click('.settings-tab[data-settings-tab="jira"]');
    await page.fill("#jira-token", "test-pat");
    await page.click('.nav-item[data-view="jira"]');
    await page.click("#btn-new-intent"); // "Sync Jira"
    await expect.poll(() => jiraProxyTarget).toContain("https://jira.corp.internal/rest/api/2/search");

    expect(consoleErrors, `Console errors: ${consoleErrors.join("; ")}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
  });
});
