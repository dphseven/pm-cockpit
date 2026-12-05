import { test, expect } from "@playwright/test";

test.describe("Discovery Hub & Velocity Tracker", () => {
  test("logs discovery, updates cadence metrics, filters by persona/type/problem/search, and copies Gemini prompt", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/index.html#/discovery");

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

    // Open detail drawer and copy detail Gemini prompt
    await page.locator(".discovery-card").first().click();
    await expect(page.locator("#discovery-detail-modal")).not.toHaveClass(/hidden/);
    await expect(page.locator("#discovery-detail-raw")).toContainText("20 minutes before standup");
    await page.click("#btn-copy-gemini-detail");
    const detailClipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(detailClipboard).toContain("Title: Engineers lose context switching between Jira and docs");
    expect(detailClipboard).toContain("20 minutes before standup");
    await page.click("#btn-close-discovery-detail");

    // Reload and confirm localStorage persistence
    await page.reload();
    await expect(page.locator("#discovery-weekly-count")).toHaveText("2");
    await expect(page.locator(".discovery-card")).toHaveCount(2);
  });

  test("manages Interview Backlog and one-click Log Discovery pre-fills and completes session", async ({ page }) => {
    await page.goto("/index.html#/discovery");

    await page.click("#btn-add-backlog");
    await page.fill("#backlog-form-title", "Jordan Lee — VP Product");
    await page.selectOption("#backlog-form-persona", "Leader");
    await page.selectOption("#backlog-form-type", "Interview");
    await page.selectOption("#backlog-form-status", "Needs Scheduling");
    await page.fill("#backlog-form-problems", "Executive Visibility");
    await page.fill("#backlog-form-notes", "Ask about quarterly roadmap reviews.");
    await page.click("#btn-save-backlog");

    const backlogCard = page.locator(".discovery-backlog-card").first();
    await expect(backlogCard).toContainText("Jordan Lee — VP Product");
    await expect(backlogCard.locator("select")).toHaveValue("Needs Scheduling");

    // Click Log Discovery on backlog item
    await backlogCard.locator('button[data-backlog-action="log"]').click();
    await expect(page.locator("#discovery-edit-modal")).not.toHaveClass(/hidden/);
    await expect(page.locator("#discovery-form-title")).toHaveValue("Jordan Lee — VP Product");
    await expect(page.locator("#discovery-form-persona")).toHaveValue("Leader");
    await expect(page.locator("#discovery-form-problems")).toHaveValue("Executive Visibility");

    await page.fill("#discovery-form-summary", "Leaders want a 1-page quarterly outcome view.");
    await page.click("#btn-save-discovery");

    // Backlog item should now be Completed and Discovery entry added
    await expect(backlogCard.locator("select")).toHaveValue("Completed");
    await expect(page.locator(".discovery-card").first()).toContainText("Jordan Lee — VP Product");
  });
});
