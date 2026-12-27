import { test, expect } from "@playwright/test";
import { gotoReady } from "./helpers.mjs";

function getLocalToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

test.describe("This Week Dashboard E2E", () => {
  test("renders live cross-plane data, filters via search, navigates on click, and tracks completion progress", async ({
    page,
    request,
  }) => {
    const today = getLocalToday();
    await request.post("/api/dev/reset");

    // Seed a starred P0 to-do and a starred non-P0 to-do (should be excluded)
    const p0Res = await request.post("/api/collection/todos/items", {
      data: {
        text: "Ship quarterly deck",
        html: "Ship quarterly deck",
        starred: true,
        priority: "P0",
        status: "todo",
        targetDate: today,
      },
    });
    expect(p0Res.ok()).toBe(true);

    await request.post("/api/collection/todos/items", {
      data: {
        text: "Non-urgent note cleanup",
        html: "Non-urgent note cleanup",
        starred: true,
        priority: "P1",
        status: "todo",
        targetDate: today,
      },
    });

    // Seed a starred meeting note for today
    const noteRes = await request.put("/api/notes/tw-exec-review", {
      data: {
        content: `# Exec Review Sync\n\nAgenda items\n\n<!-- cockpit-meta: ${JSON.stringify({
          id: "tw-exec-review",
          date: today,
          starred: true,
        })} -->\n`,
      },
    });
    expect(noteRes.ok()).toBe(true);

    // Seed a Discovery backlog item in Notes Captured status
    const discRes = await request.get("/api/collection/discovery");
    const discovery = await discRes.json();
    discovery.backlog = [
      ...(discovery.backlog || []),
      {
        id: "bk-tw-captured",
        title: "Synthesize admin interview",
        topic: "Permissions",
        persona: "PM",
        type: "Interview",
        status: "Notes Captured",
        scheduledDate: today,
      },
    ];
    const putDisc = await request.put("/api/collection/discovery", { data: discovery });
    expect(putDisc.ok()).toBe(true);

    // Load default view (#/this-week)
    await gotoReady(page, "/index.html");
    await expect(page).toHaveURL(/#\/this-week$/);
    await expect(page.locator("#view-title")).toHaveText("This Week");

    // Verify 6 widgets filling the 3×3 grid (3 double-height active + 3 reserved)
    await expect(page.locator("#this-week-grid .tw-widget")).toHaveCount(6);
    await expect(page.locator("#this-week-grid .tw-widget-reserved")).toHaveCount(3);

    // Verify To-Dos widget only includes starred P0
    const todosWidget = page.locator("#tw-widget-todos");
    await expect(todosWidget).toContainText("Ship quarterly deck");
    await expect(todosWidget).not.toContainText("Non-urgent note cleanup");

    // Verify Key Meetings widget shows today's starred note with Today tag
    const meetingsWidget = page.locator("#tw-widget-meetings");
    await expect(meetingsWidget).toContainText("Exec Review Sync");
    await expect(meetingsWidget.locator(".tw-today-tag")).toHaveText("Today");

    // Verify Discovery widget shows both HITL items with Notes Captured first
    const discoveryWidget = page.locator("#tw-widget-discovery");
    await expect(discoveryWidget).toContainText("Synthesize admin interview");
    await expect(discoveryWidget).toContainText("Notes Captured");
    await expect(discoveryWidget).toContainText("Needs Scheduling");
    const firstDiscRow = discoveryWidget.locator("tbody tr").first();
    await expect(firstDiscRow).toContainText("Notes Captured");

    // Global search filters across all 3 widgets simultaneously
    const searchInput = page.locator("#intent-search");
    await searchInput.fill("Exec Review");
    await expect(meetingsWidget).toContainText("Exec Review Sync");
    await expect(todosWidget.locator("tbody tr")).toHaveCount(0);
    await expect(discoveryWidget.locator("tbody tr")).toHaveCount(0);
    await searchInput.fill("");
    await expect(todosWidget).toContainText("Ship quarterly deck");

    // Click Key Meeting row -> opens that exact note in Notes view
    await meetingsWidget.locator('tbody tr[data-tw-action="open-note"]').first().click();
    await expect(page.locator("#view-notes")).toHaveClass(/active/);
    await expect(page.locator("#note-title-input")).toHaveValue("Exec Review Sync");

    // Return to This Week -> click Discovery row -> opens Discovery view and highlights card (no modal)
    await page.click('.nav-item[data-view="this-week"]');
    await discoveryWidget.locator('tbody tr[data-tw-action="open-discovery-item"]').first().click();
    await expect(page.locator("#view-discovery")).toHaveClass(/active/);
    const discCard = page.locator('#discovery-backlog-list .discovery-backlog-card[data-backlog-id="bk-tw-captured"]');
    await expect(discCard).toHaveClass(/discovery-backlog-highlight/);
    await expect(page.locator("#backlog-modal")).toBeHidden();

    // Navigate to To-Dos via widget row, verify highlight (not edit mode), mark the P0 done in the UI, and return to This Week
    await page.click('.nav-item[data-view="this-week"]');
    await todosWidget.locator('tbody tr[data-tw-action="open-todo"]').first().click();
    await expect(page.locator("#view-todos")).toHaveClass(/active/);
    const todoRow = page.locator("#todos-tbody tr", { hasText: "Ship quarterly deck" });
    await expect(todoRow).toHaveClass(/todo-row-highlight/);
    await expect(todoRow.locator('[contenteditable="true"]')).not.toBeFocused();
    await todoRow.locator(".status-cycle").click(); // todo -> doing
    await expect(todoRow.locator(".status-cycle")).toHaveText("Doing");
    await todoRow.locator(".status-cycle").click(); // doing -> done

    await page.click('.nav-item[data-view="this-week"]');
    await expect(todosWidget.locator(".tw-progress-bar")).toHaveAttribute("style", /width:\s*100%/);
    await expect(todosWidget.locator("tbody tr.is-done")).toHaveCount(1);

    // Click the done todo in This Week -> switches filter to Done and highlights the row
    await todosWidget.locator('tbody tr[data-tw-action="open-todo"].is-done').first().click();
    await expect(page.locator("#view-todos")).toHaveClass(/active/);
    await expect(page.locator('[data-todo-status="done"]')).toHaveClass(/active/);
    const doneRow = page.locator("#todos-tbody tr", { hasText: "Ship quarterly deck" });
    await expect(doneRow).toHaveClass(/todo-row-highlight/);
  });
});
