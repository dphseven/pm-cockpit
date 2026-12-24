import { test, expect } from "@playwright/test";

test.describe("PM Cockpit Smoke Suite (Standalone)", () => {
  test("boots with zero console/page errors and loads Jira adapter", async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const adapterResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/adapters/jiraAdapter.js") && res.status() === 200
    );

    await page.goto("/index.html");
    await adapterResponsePromise;

    await expect(page.locator("#view-title")).toHaveText("This Week");
    await expect(page.locator("#view-this-week")).toHaveClass(/active/);
    await expect(page).toHaveURL(/#\/this-week$/);
    await expect(page.locator("#this-week-grid .tw-widget")).toHaveCount(9);
    await expect(page.locator("#this-week-grid .tw-widget-reserved")).toHaveCount(6);

    expect(consoleErrors, `Console errors: ${consoleErrors.join("; ")}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
  });

  test("switches cleanly across all primary navigation views", async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/index.html");

    const views = [
      { view: "this-week", title: "This Week" },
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
    await expect(page).toHaveURL(/#\/this-week$/);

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

    const tabs = ["about", "jira", "dev", "appearance"];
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

  test("creates and cycles a to-do and persists via HTTP Collection Port", async ({ page, request }) => {
    await request.post("/api/dev/reset");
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

    const targetRow = page.locator("#todos-tbody tr", { hasText: "Smoke test action item" });
    const statusBtn = targetRow.locator(".status-cycle");
    await expect(statusBtn).toHaveText("To-Do");
    await statusBtn.click();
    await expect(statusBtn).toHaveText("Doing");

    // Verify HTTP Collection Port persistence
    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/todos");
        const todos = await res.json();
        return Array.isArray(todos) && todos.some((t) => t.html?.includes("Smoke test action item") && t.status === "doing");
      })
      .toBe(true);

    // Reload and confirm persisted state
    await page.reload();
    await expect(page.locator("#view-title")).toHaveText("To-Dos");
    await expect(page.locator("#todos-tbody")).toContainText("Smoke test action item");
  });

  test("creates a meeting note and persists via /api/notes", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="notes"]');

    await page.click("#btn-new-intent"); // "+ New Meeting" in notes view
    await expect(page.locator("#notes-editor-active")).toBeVisible();
    await expect(page.locator("#note-title-input")).toHaveValue("Untitled Meeting");

    const titleInput = page.locator("#note-title-input");
    if (await titleInput.count()) {
      await titleInput.fill("Smoke Test Sync");
      await titleInput.blur();
    }

    await expect
      .poll(async () => {
        const res = await request.get("/api/notes");
        const notes = await res.json();
        return Array.isArray(notes) && notes.some((n) => n.title === "Smoke Test Sync");
      })
      .toBe(true);
  });

  test("converts existing line into bullet or numbered list without adding a line break", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="notes"]');
    await page.click("#btn-new-intent");

    const editor = page.locator("#note-rich-editor");
    await editor.click();
    await page.keyboard.type("123");
    await page.keyboard.press("Home");
    await page.keyboard.type("* ");

    await expect(editor.locator("ul > li")).toHaveCount(1);
    await expect(editor.locator("ul > li")).toHaveText("123");

    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("abc");
    await page.keyboard.press("Home");
    await page.keyboard.type("1. ");

    await expect(editor.locator("ol > li")).toHaveCount(1);
    await expect(editor.locator("ol > li")).toHaveText("abc");
  });

  test("persists note reordering across page refresh", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="notes"]');

    await page.click("#btn-import-meetings-open");
    await page.fill("#notes-import-input", "Alpha Sync; Beta Sync; Gamma Sync");
    await page.click("#btn-import-meetings");

    const todayTitles = () =>
      page.locator(".notes-day-group").first().locator(".note-card-title").allTextContents();

    await expect.poll(todayTitles).toEqual(["Alpha Sync", "Beta Sync", "Gamma Sync"]);

    const gammaCard = page.locator(".note-card", { hasText: "Gamma Sync" });
    const alphaCard = page.locator(".note-card", { hasText: "Alpha Sync" });
    await gammaCard.dragTo(alphaCard);

    await expect.poll(todayTitles).toEqual(["Gamma Sync", "Alpha Sync", "Beta Sync"]);

    // Dragging onto the bottom half of the last card places the note in the last position
    const betaCard = page.locator(".note-card", { hasText: "Beta Sync" });
    const betaBox = await betaCard.boundingBox();
    expect(betaBox).toBeTruthy();
    await gammaCard.dragTo(betaCard, {
      targetPosition: { x: Math.floor(betaBox.width / 2), y: Math.max(1, Math.floor(betaBox.height - 4)) },
    });

    await expect.poll(todayTitles).toEqual(["Alpha Sync", "Beta Sync", "Gamma Sync"]);

    await page.reload();
    await page.click('.nav-item[data-view="notes"]');
    await expect.poll(todayTitles).toEqual(["Alpha Sync", "Beta Sync", "Gamma Sync"]);
  });
});

test.describe("PM Cockpit Smoke Suite (HTTP Port & /api/env)", () => {
  test("applies /api/env overrides, renders Ideas, and promotes an Idea to Intent", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await request.put("/api/collection/jira", { data: { config: {}, issues: [] } });
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.route("**/api/env", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          mode: "internal",
          envLabel: "Work Mode",
          jira: {
            proxyUrl: "/mock-jira-proxy",
            defaultBaseUrl: "https://jira.corp.internal",
          },
          capabilities: { folderSync: false, jiraSync: true },
        }),
      });
    });

    let jiraProxyTarget = null;
    await page.route("**/mock-jira-proxy", async (route) => {
      jiraProxyTarget = route.request().headers()["x-jira-target"] || null;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ issues: [] }),
      });
    });

    await page.goto("/index.html");
    await expect(page.locator("#cockpit-env-badge")).toHaveText("Work Mode");
    await expect(page.locator("#btn-connect-folder")).toHaveClass(/connected/);

    // Ideas plane + Promote to Intent
    await page.click('.nav-item[data-view="ideas"]');
    await page.fill("#ideas-new-title", "Smoke Test Idea");
    await page.click('#ideas-add-form button[type="submit"]');
    await expect(page.locator("#ideas-list")).toContainText("Smoke Test Idea");
    await page.locator("[data-idea-promote]").first().click();
    await expect(page.locator("#ideas-list")).not.toContainText("Smoke Test Idea");
    await expect(page.locator("#btn-toggle-show-promoted")).toContainText("Show Promoted (1)");
    await page.click("#btn-toggle-show-promoted");
    await expect(page.locator("#ideas-list")).toContainText("Smoke Test Idea");
    await expect(page.locator("#ideas-list")).toContainText("Promoted");

    await page.click('.nav-item[data-view="intent"]');
    await expect(page.locator("#intent-list")).toContainText("Smoke Test Idea");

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

  test("Problems & Opportunities Analyze with Gemini copies filtered prompt and opens Gemini", async ({ page, context, request }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await request.post("/api/dev/reset");
    await request.put("/api/collection/problems", {
      data: [
        {
          id: "prob-vis-1",
          title: "Duplicate export friction",
          summary: "Users cannot export filtered lists cleanly.",
          type: "Problem",
          origin: "Customer Discovery",
          status: "New",
          tags: ["export"],
          linkedDiscovery: [],
        },
        {
          id: "opp-hid-1",
          title: "Self-serve onboarding checklist",
          summary: "Guided setup for new admins.",
          type: "Opportunity",
          origin: "Customer Discovery",
          status: "New",
          tags: ["onboarding"],
          linkedDiscovery: [],
        },
      ],
    });

    await page.goto("/");
    await page.click('.nav-item[data-view="opportunities"]');
    await expect(page.locator("#opp-list .opp-card").nth(0).locator(".opp-origin-text")).toHaveText("Customer Problem");
    await expect(page.locator("#opp-list .opp-card").nth(1).locator(".opp-origin-text")).toHaveText("Customer Opportunity");
    await expect(page.locator("#opp-list .opp-card .opp-type-badge")).toHaveCount(0);
    await expect(page.locator("#opp-inspector .opp-origin-text")).toHaveText("Customer Problem");
    await page.selectOption("#opp-type-filter", "Customer Problem");
    await expect(page.locator("#opp-list .opp-card")).toHaveCount(1);

    await page.evaluate(() => {
      window.__openedUrls = [];
      window.open = (url) => {
        window.__openedUrls.push(url);
        return null;
      };
    });

    await page.click("#btn-copy-gemini-opps");
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toContain("Type: Customer Problem");
    expect(clipboardText).toContain("Duplicate export friction");
    expect(clipboardText).not.toContain("Self-serve onboarding checklist");

    const openedUrls = await page.evaluate(() => window.__openedUrls);
    expect(openedUrls).toEqual(["https://gemini.google.com/app"]);
  });
});
