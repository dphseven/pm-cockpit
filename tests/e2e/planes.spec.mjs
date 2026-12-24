import { test, expect } from "@playwright/test";
import { createNewNote, gotoReady } from "./helpers.mjs";

test.describe("Plane Workflows & Command Palette", () => {
  test("Intent edits flush immediately on view switch and persist via HTTP Port", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html#/intent");

    await page.click("#btn-new-intent");
    await expect(page.locator("#field-title")).toHaveValue("New PM Intent");
    await page.fill("#field-title", "Ship E2E Test Suite");
    await page.fill("#field-why", "Catch regressions across refactored modules");

    // Immediately switch away before the 600ms debounce timer fires
    await page.click('.nav-item[data-view="todos"]');
    await expect(page.locator("#view-title")).toHaveText("To-Dos");

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/intent");
        const stored = await res.json();
        const match = (stored.intents || []).find((i) => i.title === "Ship E2E Test Suite");
        return match?.why || "";
      })
      .toBe("Catch regressions across refactored modules");
  });

  test("Command Palette opens with Ctrl+K and switches views", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html#/intent");
    await expect(page.locator("#intent-list")).not.toBeEmpty();

    await page.keyboard.press("Control+k");
    await expect(page.locator("#cmd-modal")).not.toHaveClass(/hidden/);

    await page.fill("#cmd-input", "Go to Roadmap");
    await page.locator("#cmd-list .cmd-item", { hasText: "Go to Roadmap" }).click();

    await expect(page.locator("#cmd-modal")).toHaveClass(/hidden/);
    await expect(page.locator("#view-title")).toHaveText("Roadmap");
    await expect(page.locator("#view-roadmap")).toHaveClass(/active/);
  });

  test("Jira plane syncs mocked issues via CockpitEnv.jira.fetch", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await request.put("/api/collection/jira", {
      data: {
        config: {
          baseUrl: "https://jira.mock.local",
          token: "mock-token",
          jql: "project = PM",
        },
        issues: [],
        lastSyncedAt: "",
        syncSource: "",
      },
    });
    await page.addInitScript(() => {
      window.CockpitEnv = {
        mode: "internal",
        jira: {
          fetch: async () => ({
            ok: true,
            status: 200,
            statusText: "OK",
            json: async () => ({
              issues: [
                {
                  key: "PM-101",
                  fields: {
                    summary: "Mocked Epic Issue",
                    issuetype: { name: "Epic" },
                    status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
                    assignee: { displayName: "Tester" },
                    priority: { name: "High" },
                    fixVersions: [{ name: "PI 26.8" }],
                  },
                },
              ],
            }),
          }),
        },
      };
    });

    await page.goto("/index.html#/intent");
    await expect(page.locator("#intent-list")).not.toBeEmpty();
    await page.keyboard.press("Control+k");
    await page.fill("#cmd-input", "Sync Jira");
    await page.locator("#cmd-list .cmd-item", { hasText: "Sync Jira" }).click();

    await expect(page.locator("#view-title")).toHaveText("Jira");
    await expect(page.locator("#view-jira")).toContainText("PM-101");
    await expect(page.locator("#view-jira")).toContainText("Mocked Epic Issue");
  });

  test("Jira sync failure updates status indicator without page errors", async ({ page, request }) => {
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await request.post("/api/dev/reset");
    await request.put("/api/collection/jira", {
      data: {
        config: { baseUrl: "https://jira.mock.local", token: "bad", jql: "project = PM" },
        issues: [],
        lastSyncedAt: "",
        syncSource: "",
      },
    });
    await page.addInitScript(() => {
      window.CockpitEnv = {
        mode: "internal",
        jira: {
          fetch: async () => ({ ok: false, status: 401, statusText: "Unauthorized" }),
        },
      };
    });

    await page.goto("/index.html#/intent");
    await expect(page.locator("#intent-list")).not.toBeEmpty();
    await page.keyboard.press("Control+k");
    await page.fill("#cmd-input", "Sync Jira");
    await page.locator("#cmd-list .cmd-item", { hasText: "Sync Jira" }).click();

    await expect(page.locator("#jira-fetch-error")).toContainText(/Fetch failed \(HTTP 401 Unauthorized\)/);
    expect(pageErrors).toEqual([]);
  });

  test("Epic assignment enforces 1-Intent-to-N-Epics ownership and syncs Jira spans", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html#/intent");
    await expect(page.locator("#intent-list")).not.toBeEmpty();

    const result = await page.evaluate(async () => {
      const { store } = await import("/src/core/state.js");
      const { createIntentItem } = await import("/src/planes/intent/intentStore.js");
      const { assignEpicToIntent, syncJiraEpicsToIntents } = await import("/src/planes/intent/intentInspector.js");

      const intA = await createIntentItem({ id: `int-a-${Date.now()}`, title: "Intent A", epics: [] });
      const intB = await createIntentItem({ id: `int-b-${Date.now()}`, title: "Intent B", epics: [] });

      await assignEpicToIntent(intA.id, { key: "PM-500", summary: "Old", start: "", end: "" });
      await assignEpicToIntent(intB.id, { key: "PM-500", summary: "Old", start: "", end: "" });

      store.jiraState.issues = [
        { key: "PM-500", summary: "Updated Summary", start: "PI 26.8", end: "PI 26.9" },
      ];
      await syncJiraEpicsToIntents();

      return {
        aEpics: store.state.intents.find((i) => i.id === intA.id)?.epics,
        bEpics: store.state.intents.find((i) => i.id === intB.id)?.epics,
      };
    });

    expect(result.aEpics).toEqual([]);
    expect(result.bEpics).toEqual([
      { key: "PM-500", summary: "Updated Summary", start: "PI 26.8", end: "PI 26.9" },
    ]);
  });

  test("Notes edits flush immediately on view switch and persist via /api/notes", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html");
    await page.click('.nav-item[data-view="notes"]');

    await createNewNote(page);
    await expect(page.locator("#note-title-input")).toHaveValue("Untitled Meeting");
    await page.fill("#note-title-input", "Flushed Sync Note");
    await page.locator("#note-rich-editor").click();
    await page.locator("#note-rich-editor").type("Captured before switching");

    // Switch away immediately before autosave debounce fires
    await page.click('.nav-item[data-view="todos"]');
    await expect(page.locator("#view-title")).toHaveText("To-Dos");

    await expect
      .poll(async () => {
        const idxRes = await request.get("/api/notes");
        const idx = await idxRes.json();
        const found = idx.find((n) => n.title === "Flushed Sync Note");
        if (!found) return "";
        const nRes = await request.get(`/api/notes/${found.slug}`);
        const note = await nRes.json();
        return note.content || "";
      })
      .toContain("Captured before switching");
  });

  test("Roadmap renders intents with PI spans on the timeline canvas", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await request.put("/api/collection/intent", {
      data: {
        intents: [
          {
            id: "rm-1",
            title: "Roadmap Timeline Item",
            product: "Core",
            horizon: "now",
            status: "on-track",
            start: "PI 26.8",
            end: "PI 26.9",
            epics: [],
            links: [],
          },
        ],
      },
    });
    await page.goto("/index.html#/roadmap");
    await expect(page.locator("#roadmap-timeline-canvas")).toContainText("Roadmap Timeline Item");
  });

  test("Intent filters by horizon/status, groups by product and stage, and deletes with confirmation", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    await request.post("/api/collection/intent/items", {
      data: {
        title: "Alpha Growth Initiative",
        status: "on-track",
        sdlcStage: "dev-test",
        product: "Growth",
        start: "2027-01-15",
        end: "2027-03-15",
      },
    });
    await request.post("/api/collection/intent/items", {
      data: {
        title: "Beta Risk Item",
        status: "at-risk",
        sdlcStage: "ideation",
        product: "Platform",
        start: "2027-04-15",
        end: "2027-06-15",
      },
    });

    await gotoReady(page, "/index.html#/intent");
    const list = page.locator("#intent-list");
    await expect(list).toContainText("Alpha Growth Initiative");
    await expect(list).toContainText("Beta Risk Item");

    // Status pill filter
    await page.click('#status-filters .pill[data-status="at-risk"]');
    await expect(list).toContainText("Beta Risk Item");
    await expect(list).not.toContainText("Alpha Growth Initiative");
    await page.click('#status-filters .pill[data-status="all"]');

    // Grouping by Product/Theme and by Stage (mutually exclusive)
    await page.click("#btn-intent-group-product");
    await expect(page.locator("#btn-intent-group-product")).toHaveAttribute("aria-pressed", "true");
    await expect(list).toContainText("Growth");
    await expect(list).toContainText("Platform");

    await page.click("#btn-intent-group-stage");
    await expect(page.locator("#btn-intent-group-stage")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#btn-intent-group-product")).toHaveAttribute("aria-pressed", "false");
    await expect(list).toContainText("Dev/Test");
    await expect(list).toContainText("Ideation");

    // Compact toggle
    await page.click("#btn-intent-compact");
    await expect(page.locator("#btn-intent-compact")).toHaveAttribute("aria-pressed", "true");

    // Delete intent via confirm modal
    await list.locator(".intent-card", { hasText: "Beta Risk Item" }).click();
    await page.click("#btn-delete-intent");
    await expect(page.locator("#btn-confirm-delete-intent")).toBeVisible();
    await page.click("#btn-confirm-delete-intent");
    await expect(list).not.toContainText("Beta Risk Item");

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/intent");
        const data = await res.json();
        return (data.intents || []).some((i) => i.title === "Beta Risk Item");
      })
      .toBe(false);
  });
});
