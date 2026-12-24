import { test, expect } from "@playwright/test";
import { createNewNote, gotoReady, waitForPatch } from "./helpers.mjs";

test.describe("Discovery Hub & Velocity Tracker", () => {
  test.beforeEach(async ({ request }) => {
    await request.post("/api/dev/reset");
    await request.put("/api/collection/discovery", {
      data: { entries: [], backlog: [] },
    });
  });

  test("logs discovery, updates cadence metrics, filters by persona/type/problem/search, and copies Gemini prompt", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    // Create a regular meeting note first and verify Log Discovery & Add To-Dos are hidden when not applicable
    await gotoReady(page, "/index.html#/notes");
    await createNewNote(page);
    await expect(page.locator("#btn-note-to-discovery")).toHaveClass(/hidden/);
    await expect(page.locator("#btn-process-todos")).toHaveClass(/hidden/);

    await gotoReady(page, "/index.html#/discovery");

    await expect(page.locator("#view-title")).toHaveText("Discovery");
    await expect(page.locator("#discovery-weekly-count")).toHaveText("0");

    // Open Quick Add modal via stream button
    await page.click("#btn-add-discovery");
    await page.fill("#discovery-form-title", "Engineers lose context switching between Jira and docs");
    await page.selectOption("#discovery-form-persona", "Engineer");
    await page.selectOption("#discovery-form-type", "Interview");
    await page.fill("#discovery-form-summary", "3 of 4 engineers copy-paste links manually every sprint.");
    await page.fill("#discovery-form-problems", "Context Switching, Manual Reporting");
    await page.fill("#discovery-form-tags", "q4, jira");
    await page.fill("#discovery-form-raw", "Quote: I spend 20 minutes before standup finding the right ticket.");
    await page.click("#btn-save-discovery");

    // Verify card & metrics updated
    await expect(page.locator("#discovery-weekly-count")).toHaveText("1");
    await expect(page.locator("#discovery-quarter-count")).toHaveText("1");
    await expect(page.locator("#discovery-stream-count")).toHaveText("1");
    const card = page.locator(".discovery-card").first();
    await expect(card).toContainText("Engineers lose context switching between Jira and docs");
    await expect(card).toContainText("Engineer");
    await expect(card).toContainText("Interview");

    // Add a second discovery item (PM / Telemetry)
    await page.click("#btn-new-intent");
    await page.fill("#discovery-form-title", "Drop-off at step 2 of onboarding funnel");
    await page.selectOption("#discovery-form-persona", "PM");
    await page.selectOption("#discovery-form-type", "Telemetry");
    await page.fill("#discovery-form-summary", "42% drop-off before workspace setup.");
    await page.fill("#discovery-form-problems", "Onboarding Friction");
    await page.click("#btn-save-discovery");

    // Weekly target (2/week) should now be met
    await expect(page.locator("#discovery-weekly-count")).toHaveText("2");
    await expect(page.locator("#discovery-weekly-status")).toHaveText("Target met ✓");

    // Filter by Persona = Engineer
    await page.click('#discovery-persona-filters .pill[data-persona="Engineer"]');
    await expect(page.locator("#discovery-stream-count")).toHaveText("1");
    await expect(page.locator(".discovery-card")).toHaveCount(1);

    // Copy Prompt for Gemini on filtered stream
    await page.click("#btn-copy-gemini-stream");
    const streamClipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(streamClipboard).toContain("Persona: Engineer");
    expect(streamClipboard).toContain("Engineers lose context switching between Jira and docs");
    expect(streamClipboard).not.toContain("Drop-off at step 2");

    // Clear filters & filter by clickable Problem chip
    await page.click("#btn-clear-discovery-filters");
    await expect(page.locator(".discovery-card")).toHaveCount(2);
    await page.locator('.discovery-problem-chip[data-problem="Onboarding Friction"]').click();
    await expect(page.locator(".discovery-card")).toHaveCount(1);
    await expect(page.locator(".discovery-card")).toContainText("Drop-off at step 2");

    // Clear problem chip and test instant text search
    await page.click("#btn-clear-discovery-problem");
    await page.fill("#intent-search", "standup");
    await expect(page.locator(".discovery-card")).toHaveCount(1);
    await expect(page.locator(".discovery-card")).toContainText("Engineers lose context");

    // Open detail drawer and verify rich-formatted raw notes + copy Gemini prompt + delete speed bump
    await page.locator(".discovery-card").first().click();
    await expect(page.locator("#discovery-detail-modal")).not.toHaveClass(/hidden/);
    await expect(page.locator("#discovery-detail-raw")).toContainText("20 minutes before standup");
    await page.click("#btn-copy-gemini-detail");
    const detailClipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(detailClipboard).toContain("Title: Engineers lose context switching between Jira and docs");
    expect(detailClipboard).toContain("20 minutes before standup");

    // Delete speed bump: Keep cancels, Delete removes
    await page.click("#btn-delete-discovery-detail");
    await expect(page.locator("#delete-discovery-modal")).not.toHaveClass(/hidden/);
    await page.click("#btn-keep-discovery");
    await expect(page.locator("#delete-discovery-modal")).toHaveClass(/hidden/);
    await expect(page.locator("#discovery-detail-modal")).not.toHaveClass(/hidden/);
    await page.click("#btn-close-discovery-detail");

    // Reload and confirm localStorage persistence
    await page.reload();
    await expect(page.locator("#discovery-weekly-count")).toHaveText("2");
    await expect(page.locator(".discovery-card")).toHaveCount(2);

    // Click This Week card to update weekly goal (2 -> 3)
    await page.click("#discovery-weekly-card");
    await expect(page.locator("#discovery-goal-modal")).not.toHaveClass(/hidden/);
    await page.fill("#discovery-goal-value", "3");
    await page.click("#btn-save-discovery-goal");
    await expect(page.locator("#discovery-weekly-target")).toHaveText("/ 3 target");
    await expect(page.locator("#discovery-weekly-status")).toHaveText("In progress");

    // Click Quarter card to update quarterly goal (25 -> 2 -> Target met)
    await page.click("#discovery-quarter-card");
    await expect(page.locator("#discovery-goal-modal")).not.toHaveClass(/hidden/);
    await page.fill("#discovery-goal-value", "2");
    await page.click("#btn-save-discovery-goal");
    await expect(page.locator("#discovery-quarter-target")).toHaveText("/ 2 target");
    await expect(page.locator("#discovery-quarter-status")).toHaveText("Target met ✓");

    // Delete via speed bump and verify count drops to 1
    await page.locator(".discovery-card").first().click();
    await page.click("#btn-delete-discovery-detail");
    await page.click("#btn-confirm-delete-discovery");
    await expect(page.locator("#discovery-detail-modal")).toHaveClass(/hidden/);
    await expect(page.locator(".discovery-card")).toHaveCount(1);
  });

  test("manages Interview Backlog and one-click Log Discovery pre-fills and completes session", async ({ page }) => {
    // Create a regular meeting note first and verify Log Discovery & Add To-Dos are hidden when not applicable
    await gotoReady(page, "/index.html#/notes");
    await createNewNote(page);
    await expect(page.locator("#btn-note-to-discovery")).toHaveClass(/hidden/);
    await expect(page.locator("#btn-process-todos")).toHaveClass(/hidden/);

    await gotoReady(page, "/index.html#/discovery");

    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Jordan Lee");
    await page.selectOption("#backlog-form-persona", "Leader");
    await page.fill("#backlog-form-topic", "VP Product Roadmap");
    await page.selectOption("#backlog-form-type", "Interview");
    await page.selectOption("#backlog-form-status", "Needs Scheduling");
    await page.fill("#backlog-form-status-notes", "Waiting on calendar reply");
    await page.locator("#backlog-form-problem-search").fill("onboarding");
    await page.locator("#backlog-problem-suggestions .idea-problem-suggestion").first().click();
    await page.fill("#backlog-form-notes", "Ask about quarterly roadmap reviews.");
    await page.click("#btn-save-backlog");

    const backlogCard = page.locator(".discovery-backlog-card").first();
    await expect(backlogCard).toContainText("Jordan Lee");
    await expect(backlogCard).toContainText("VP Product Roadmap");
    await expect(backlogCard.locator(".discovery-backlog-status-notes")).toHaveText("Waiting on calendar reply");
    await expect(backlogCard.locator(".discovery-backlog-pm")).toBeVisible();
    await expect(backlogCard.locator(".discovery-badge-persona")).toHaveCount(0);
    await expect(backlogCard.locator(".discovery-badge-type")).toHaveCount(0);
    await expect(backlogCard.locator(".discovery-badge-pm")).toHaveCount(0);
    await expect(backlogCard).not.toContainText("Ask about quarterly roadmap reviews.");

    // Click card to edit session in place
    await backlogCard.locator(".discovery-backlog-title").click();
    await expect(page.locator("#discovery-backlog-modal")).not.toHaveClass(/hidden/);
    await page.fill("#backlog-form-topic", "Quarterly Outcome View");
    await expect(page.locator("#backlog-form-status-notes")).toHaveValue("Waiting on calendar reply");
    await page.fill("#backlog-form-status-notes", "Confirmed slot via email");
    await page.click("#btn-save-backlog");
    await expect(page.locator(".discovery-backlog-card")).toHaveCount(1);
    await expect(backlogCard).toContainText("Quarterly Outcome View");
    await expect(backlogCard.locator(".discovery-backlog-status-notes")).toHaveText("Confirmed slot via email");

    const statusPill = backlogCard.locator('[data-backlog-action="cycle-status"]');
    await expect(statusPill).toHaveAttribute("data-status", "Needs Scheduling");

    // Cycle status: Needs Scheduling -> Scheduled -> Notes Captured
    await statusPill.click();
    await expect(statusPill).toHaveAttribute("data-status", "Scheduled");
    await statusPill.click();
    await expect(statusPill).toHaveAttribute("data-status", "Notes Captured");

    // Create Prep Note on scheduled date -> switches to Notes view & shows Log Discovery button
    await backlogCard.locator('button[data-backlog-action="prep-note"]').click();
    await expect(page.locator("#view-title")).toHaveText("Notes");
    await expect(page.locator("#btn-note-to-discovery")).not.toHaveClass(/hidden/);
    await expect(page.locator("#note-title-input")).toHaveValue("Interview: Jordan Lee — Quarterly Outcome View");
    await expect(page.locator("#note-rich-editor")).toContainText("Ask about quarterly roadmap reviews.");

    // Add live meeting notes and push straight to Log Discovery
    await page.locator("#note-rich-editor").click();
    await page.keyboard.type("\nKey quote: We need a single quarterly rollup.");
    await page.click("#btn-note-to-discovery");

    await expect(page.locator("#view-title")).toHaveText("Discovery");
    await expect(page.locator("#discovery-edit-modal")).not.toHaveClass(/hidden/);
    await expect(page.locator("#discovery-form-title")).toHaveValue("Jordan Lee — Quarterly Outcome View");
    await expect(page.locator("#discovery-form-persona")).toHaveValue("Leader");
    await expect(page.locator("#discovery-form-problems")).toHaveValue("prob-sample-1");
    await expect(page.locator("#discovery-form-raw")).toContainText(/We need a single quarterly rollup\./);

    await page.fill("#discovery-form-summary", "Leaders want a 1-page quarterly outcome view.");
    const [backlogPatch] = await Promise.all([
      waitForPatch(page, "/api/collection/discovery/backlog/"),
      page.click("#btn-save-discovery"),
    ]);
    expect(backlogPatch.status()).toBe(200);
    const backlogPatchBody = await backlogPatch.json();
    expect(backlogPatchBody.discoveryId).toBeTruthy();
    expect(backlogPatchBody.status).not.toBe("Analyzed");
    await expect(page.locator("#discovery-edit-modal")).toHaveClass(/hidden/);
    await expect(page.locator(".discovery-card").first()).toContainText("Jordan Lee — Quarterly Outcome View");

    // Re-open the linked Note via Notes view: View Discovery is shown, Log Discovery is suppressed
    await page.click('.nav-item[data-view="notes"]');
    await expect(page.locator("#view-title")).toHaveText("Notes");
    await page.locator(".note-card", { hasText: "Jordan Lee — Quarterly Outcome View" }).first().click();
    await expect(page.locator("#btn-note-view-discovery")).not.toHaveClass(/hidden/);
    await expect(page.locator("#btn-note-to-discovery")).toHaveClass(/hidden/);
    await page.click("#btn-note-view-discovery");
    await expect(page.locator("#view-title")).toHaveText("Discovery");
    await expect(page.locator("#discovery-detail-modal")).not.toHaveClass(/hidden/);
    await expect(page.locator("#discovery-detail-title")).toHaveText("Jordan Lee — Quarterly Outcome View");

    // Ingest Gemini analysis data -> marks linked backlog item Analyzed and hides ingestion UI
    await page.fill(
      "#discovery-analyzed-results",
      JSON.stringify({
        problems: [{ title: "Fragmented quarterly rollups", summary: "Need 1-page view", tags: ["reporting"], evidence: "single quarterly rollup" }],
        opportunities: [],
      })
    );
    const [analyzedPatch] = await Promise.all([
      waitForPatch(page, "/api/collection/discovery/backlog/"),
      page.click("#btn-ingest-analysis-data"),
    ]);
    expect(analyzedPatch.status()).toBe(200);
    const analyzedPatchBody = await analyzedPatch.json();
    expect(analyzedPatchBody.status).toBe("Analyzed");
    await expect(page.locator("#discovery-detail-analysis-wrap")).toHaveClass(/hidden/);
    await page.click("#btn-close-discovery-detail");

    // After the 1.2s grace period, the Analyzed item is suppressed from Upcoming
    await expect(page.locator(".discovery-backlog-card")).toHaveCount(0);
    await expect(page.locator("#discovery-backlog-count")).toHaveText("0");

    // Add another Upcoming session and verify Remove speedbump (Keep cancels, Remove deletes)
    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Temp Session");
    await page.click("#btn-save-backlog");
    await expect(page.locator(".discovery-backlog-card")).toHaveCount(1);
    await page.locator('.discovery-backlog-card button[data-backlog-action="delete"]').click();
    await expect(page.locator("#confirm-delete-modal")).not.toHaveClass(/hidden/);
    await page.click("#btn-confirm-delete-cancel");
    await expect(page.locator(".discovery-backlog-card")).toHaveCount(1);
    await page.locator('.discovery-backlog-card button[data-backlog-action="delete"]').click();
    await page.click("#btn-confirm-delete-ok");
    await expect(page.locator(".discovery-backlog-card")).toHaveCount(0);
  });

  test("preserves Note richtext structure in Log Discovery Raw Notes", async ({ page }) => {
    await page.goto("/");

    // Create a discovery note via Discovery backlog -> Prep Note
    await page.click('.nav-item[data-view="discovery"]');
    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Alex Rivera");
    await page.fill("#backlog-form-topic", "Richtext Preservation");
    await page.selectOption("#backlog-form-status", "Scheduled");
    await page.click("#btn-save-backlog");

    await page.locator('.discovery-backlog-card button[data-backlog-action="prep-note"]').first().click();
    await expect(page.locator("#view-title")).toHaveText("Notes");

    // Enter richtext (bold + bullet list) in the Note editor
    const noteEditor = page.locator("#note-rich-editor");
    await noteEditor.evaluate((el) => {
      el.innerHTML = "<p><strong>Key Insight:</strong> Users want formatting.</p><ul><li>Bullet one</li><li>Bullet two</li></ul>";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await page.click("#btn-note-to-discovery");
    await expect(page.locator("#discovery-edit-modal")).not.toHaveClass(/hidden/);
    const rawEditor = page.locator("#discovery-form-raw");
    await expect(rawEditor.locator("strong")).toHaveText("Key Insight:");
    await expect(rawEditor.locator("ul li")).toHaveCount(2);

    await page.click("#btn-save-discovery");
    await expect(page.locator("#discovery-edit-modal")).toHaveClass(/hidden/);

    // Open the saved discovery detail drawer and verify richtext is preserved
    await page.locator(".discovery-card", { hasText: "Alex Rivera — Richtext Preservation" }).first().click();
    await expect(page.locator("#discovery-detail-modal")).not.toHaveClass(/hidden/);
    const detailRaw = page.locator("#discovery-detail-raw");
    await expect(detailRaw.locator("strong")).toHaveText("Key Insight:");
    await expect(detailRaw.locator("ul li")).toHaveCount(2);
  });

  test("preserves rich-text bullet list from Prep Notes when creating a Prep Note", async ({ page }) => {
    await page.goto("/");
    await page.click('.nav-item[data-view="discovery"]');
    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "James Dean");
    await page.fill("#backlog-form-topic", "General Discovery");
    await page.selectOption("#backlog-form-status", "Scheduled");

    await page.locator("#backlog-form-notes").evaluate((el) => {
      el.innerHTML = "<ul><li>Question 1</li><li>Question 2</li><li>Question 3</li></ul>";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.click("#btn-save-backlog");

    const backlogCard = page.locator(".discovery-backlog-card", { hasText: "James Dean" }).first();
    await backlogCard.locator('button[data-backlog-action="prep-note"]').click();
    await expect(page.locator("#view-title")).toHaveText("Notes");

    const noteEditor = page.locator("#note-rich-editor");
    await expect(noteEditor.locator("ul li")).toHaveText(["Question 1", "Question 2", "Question 3"]);
    await expect(noteEditor).not.toContainText("<ul>");
    await expect(noteEditor).not.toContainText("<li>");
  });

  test("persists discovery note metadata (isDiscovery, backlogId) across page reload", async ({ page }) => {
    await page.goto("/");

    await page.click('.nav-item[data-view="discovery"]');
    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Olivia Statman");
    await page.fill("#backlog-form-topic", "UI Capabilities");
    await page.selectOption("#backlog-form-status", "Scheduled");
    await page.click("#btn-save-backlog");

    await page.locator('.discovery-backlog-card button[data-backlog-action="prep-note"]').first().click();
    await expect(page.locator("#view-title")).toHaveText("Notes");
    await expect(page.locator("#btn-note-to-discovery")).not.toHaveClass(/hidden/);

    // Reload and verify the note still shows Log Discovery
    await page.reload();
    await page.click('.nav-item[data-view="notes"]');
    await page.locator(".note-card", { hasText: "Olivia Statman" }).first().click();
    await expect(page.locator("#btn-note-to-discovery")).not.toHaveClass(/hidden/);
  });

  test("Settings About You Name saves cleanly, defaults Discovery/Backlog PM fields, and avoids clean-blur writes", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/settings/appearance");
    await page.click('.settings-tab[data-settings-tab="about"]');

    const nameInput = page.locator("#settings-about-name");
    await expect(nameInput).toHaveValue("PM");

    // Clean blur emits zero PATCH requests
    const patchUrls = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH") patchUrls.push(req.url());
    });
    await nameInput.focus();
    await nameInput.blur();
    expect(patchUrls).toEqual([]);

    // Update Name and wait for debounced/blur PATCH to /api/collection/profile
    const [patchResp] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/collection/profile") && res.request().method() === "PATCH"
      ),
      (async () => {
        await nameInput.fill("Alex Morgan");
        await nameInput.blur();
      })(),
    ]);
    expect(patchResp.status()).toBe(200);
    await expect(page.locator("#settings-about-status")).toHaveText("Saved ✓");

    // Reload and verify Name persists in Settings > About You
    await page.reload();
    await expect(page.locator("#settings-about-name")).toHaveValue("Alex Morgan");

    // Navigate to Discovery -> Log Discovery defaults PM to "Alex Morgan"
    await page.click('.nav-item[data-view="discovery"]');
    await page.click("#btn-add-discovery");
    await expect(page.locator("#discovery-form-pm")).toHaveValue("Alex Morgan");
    await page.click("#btn-close-discovery-edit");

    // Add Interview Session defaults PM to "Alex Morgan"
    await page.click("#btn-add-backlog");
    await expect(page.locator("#backlog-form-pm")).toHaveValue("Alex Morgan");
    await page.fill("#backlog-form-title", "Session for Alex");
    await page.click("#btn-save-backlog");

    // Add a second Interview Session with a different PM and verify Upcoming PM filter
    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Session for Jordan");
    await page.fill("#backlog-form-pm", "Jordan Lee");
    await page.click("#btn-save-backlog");

    await page.selectOption("#discovery-backlog-pm-filter", "Jordan Lee");
    await expect(page.locator("#discovery-backlog-list")).toContainText("Session for Jordan");
    await expect(page.locator("#discovery-backlog-list")).not.toContainText("Session for Alex");
    await page.selectOption("#discovery-backlog-pm-filter", "all");
    await expect(page.locator("#discovery-backlog-list")).toContainText("Session for Alex");

    // Create a discovery entry with blank PM and verify editing it keeps PM blank
    await page.click("#btn-add-discovery");
    await page.fill("#discovery-form-title", "Legacy Blank PM Entry");
    await page.fill("#discovery-form-pm", "");
    await page.click("#btn-save-discovery");
    await page.locator(".discovery-card", { hasText: "Legacy Blank PM Entry" }).first().click();
    await page.click("#btn-edit-discovery-detail");
    await expect(page.locator("#discovery-form-pm")).toHaveValue("");
  });

  test("converts an ad-hoc meeting note to discovery, persists, and links to an unlogged backlog item on log", async ({
    page,
  }) => {
    // 1. Seed an unlogged Discovery Backlog session
    await page.goto("/index.html#/discovery");
    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Customer A");
    await page.selectOption("#backlog-form-persona", "Engineer");
    await page.fill("#backlog-form-topic", "Export Workflow");
    await page.locator("#backlog-form-problem-search").fill("reporting");
    await page.locator("#backlog-problem-suggestions .idea-problem-suggestion").first().click();
    await page.click("#btn-save-backlog");
    await expect(page.locator("#discovery-backlog-list")).toContainText("Customer A");

    // 2. Create a regular meeting note (not scaffolded) and type notes
    await page.click('.nav-item[data-view="notes"]');
    await createNewNote(page);
    await expect(page.locator("#note-title-input")).toHaveValue("Untitled Meeting");
    await page.fill("#note-title-input", "Customer A Sync");
    await page.click("#note-rich-editor");
    await page.keyboard.type("Spoke about slow exports");

    await expect(page.locator("#btn-convert-to-discovery")).not.toHaveClass(/hidden/);
    await expect(page.locator("#btn-note-to-discovery")).toHaveClass(/hidden/);

    // 3. Convert to Discovery (1-click) -> prepends template, preserves existing text, swaps buttons
    const patchPromise = page.waitForResponse(
      (res) => res.url().includes("/api/notes/") && res.request().method() === "PATCH" && res.status() === 200
    );
    await page.click("#btn-convert-to-discovery");
    await patchPromise;

    await expect(page.locator("#note-rich-editor")).toContainText("Session Notes:");
    await expect(page.locator("#note-rich-editor")).toContainText("Spoke about slow exports");
    await expect(page.locator("#btn-convert-to-discovery")).toHaveClass(/hidden/);
    await expect(page.locator("#btn-note-to-discovery")).not.toHaveClass(/hidden/);

    // Reload and verify conversion persisted
    await page.reload();
    await page.locator(".note-card", { hasText: "Customer A Sync" }).first().click();
    await expect(page.locator("#btn-note-to-discovery")).not.toHaveClass(/hidden/);
    await expect(page.locator("#note-rich-editor")).toContainText("Spoke about slow exports");

    // 4. Log Discovery and link to the unlogged backlog item
    await page.click("#btn-note-to-discovery");
    await expect(page.locator("#discovery-form-backlog-group")).not.toHaveClass(/hidden/);
    const backlogOptValue = await page
      .locator("#discovery-form-backlog-select option", { hasText: "Customer A" })
      .getAttribute("value");
    await page.selectOption("#discovery-form-backlog-select", backlogOptValue);
    await expect(page.locator("#discovery-form-persona")).toHaveValue("Engineer");
    await expect(page.locator("#discovery-form-problems")).toHaveValue("prob-sample-2");

    await page.fill("#discovery-form-summary", "Exports take 4 minutes");
    await page.click("#btn-save-discovery");

    await expect(page.locator(".discovery-card").first()).toContainText("Customer A Sync");
    // Linked backlog item remains visible until analysis is ingested
    await expect(page.locator("#discovery-backlog-list")).toContainText("Customer A");
  });

  test("Add/Edit Interview Session uses Problem entity typeahead picker", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/discovery");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    await page.click("#btn-add-backlog");
    await expect(page.locator("#discovery-backlog-modal")).not.toHaveClass(/hidden/);
    await page.fill("#backlog-form-title", "Jamie Rivera");

    const searchInput = page.locator("#backlog-form-problem-search");
    await searchInput.focus();
    await expect(page.locator("#backlog-problem-suggestions")).not.toHaveClass(/hidden/);
    await searchInput.fill("onboarding");
    await page.locator("#backlog-problem-suggestions .idea-problem-suggestion").first().click();

    await expect(page.locator("#backlog-form-problems-chips .idea-problem-chip")).toHaveCount(1);
    await expect(page.locator("#backlog-form-problems-chips")).toContainText("Unclear role permissions during workspace onboarding");

    await page.click("#btn-save-backlog");
    await expect(page.locator("#discovery-backlog-modal")).toHaveClass(/hidden/);

    // Re-open the saved session and verify the linked problem chip persists, then unlink it
    await page.locator(".discovery-backlog-card", { hasText: "Jamie Rivera" }).locator(".discovery-backlog-title").click();
    await expect(page.locator("#backlog-form-problems-chips .idea-problem-chip")).toHaveCount(1);
    await page.locator("#backlog-form-problems-chips [data-remove-backlog-problem]").click();
    await expect(page.locator("#backlog-form-problems-chips .idea-problem-chip")).toHaveCount(0);
  });

  test("Customer Persona field hides for Telemetry and Competitive Discovery Types", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/discovery");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    await page.click("#btn-add-discovery");
    const personaGroup = page.locator("#discovery-form-persona").locator("..");
    await expect(personaGroup).not.toHaveClass(/hidden/);

    await page.selectOption("#discovery-form-type", "Telemetry");
    await expect(personaGroup).toHaveClass(/hidden/);

    await page.selectOption("#discovery-form-type", "Competitive");
    await expect(personaGroup).toHaveClass(/hidden/);

    await page.selectOption("#discovery-form-type", "Telemetry");
    await page.fill("#discovery-form-title", "Drop-off spike at step 2");
    await page.fill("#discovery-form-summary", "38% drop-off in funnel telemetry.");
    await page.click("#btn-save-discovery");

    const card = page.locator(".discovery-card", { hasText: "Drop-off spike at step 2" });
    await expect(card).toBeVisible();
    await expect(card.locator(".discovery-badge-type")).toHaveText("Telemetry");
    await expect(card.locator(".discovery-badge-persona")).toHaveCount(0);
  });
});
