import { test, expect } from "@playwright/test";

test.describe("Discovery to Intent Lineage & Atomic Promotion", () => {
  test("promotes an Idea atomically, hides converted items from active queues, supports zero-write lineage navigation, and re-opens Problems", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");

    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/index.html#/ideas");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    // Default Ideas queue shows idea-sample-1 and Show Promoted (0)
    await expect(page.locator("#ideas-list")).toContainText("Interactive role-permission preview matrix");
    await expect(page.locator("#btn-toggle-show-promoted")).toHaveText("Show Promoted (0)");

    // Promote idea-sample-1 via atomic POST /api/commands/promote-idea
    const [promoteResp] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/commands/promote-idea") && res.request().method() === "POST"
      ),
      page.locator('[data-idea-promote="idea-sample-1"]').first().click(),
    ]);
    expect(promoteResp.status()).toBe(201);
    const promoteBody = await promoteResp.json();
    const createdIntentId = promoteBody.intent.id;

    // Promoted Idea disappears from default active queue and Show Promoted (1) updates
    await expect(page.locator("#ideas-list")).not.toContainText("Interactive role-permission preview matrix");
    await expect(page.locator("#btn-toggle-show-promoted")).toHaveText("Show Promoted (1)");

    // Linked Problem prob-sample-1 is automatically hidden from default Problems queue
    await page.click('.nav-item[data-view="opportunities"]');
    await expect(page.locator("#opp-list")).not.toContainText("Unclear role permissions during workspace onboarding");
    await expect(page.locator("#btn-toggle-show-addressed")).toHaveText("Show Addressed (2)");

    // Open newly promoted Intent and inspect chronological Upstream Lineage
    await page.click('.nav-item[data-view="intent"]');
    await page.locator(".intent-card", { hasText: "Interactive role-permission preview matrix" }).click();
    await expect(page.locator("#field-id")).toHaveValue(createdIntentId);
    const intentLineage = page.locator("#field-lineage-timeline");
    await expect(intentLineage).toContainText("Upstream Lineage");
    await expect(intentLineage).toContainText("Onboarding friction interview with new admin");
    await expect(intentLineage).toContainText("Supports");
    await expect(intentLineage).toContainText("@PM");
    await expect(intentLineage).toContainText("Unclear role permissions during workspace onboarding");
    await expect(intentLineage).toContainText("Interactive role-permission preview matrix");

    // Verify strict chronological order (prob-sample-1 Dec 1 -> disc-sample-1 Dec 3 -> idea-sample-1 Dec 4 -> Intent today)
    const nodeTypes = await intentLineage
      .locator(".lineage-node .lineage-type-badge")
      .allInnerTexts();
    expect(nodeTypes.map((t) => t.trim())).toEqual(["Problem", "Discovery", "Solution", "Intent"]);

    // ZERO-WRITE-ON-READ INVARIANT: inspect historical lineage nodes & toggle filters without emitting mutations
    const mutatingRequests = [];
    const trackMutation = (req) => {
      const m = req.method();
      if (m === "POST" || m === "PATCH" || m === "PUT" || m === "DELETE") {
        mutatingRequests.push(`${m} ${req.url()}`);
      }
    };
    page.on("request", trackMutation);

    // Click Promoted Idea in Intent's Lineage Timeline -> opens Ideas view with Show Promoted enabled cleanly
    await intentLineage.locator('[data-lineage-open-type="idea"][data-lineage-open-id="idea-sample-1"]').click();
    await expect(page.locator("#view-title")).toHaveText("Solutions");
    await expect(page.locator("#btn-toggle-show-promoted")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#ideas-list")).toContainText("Interactive role-permission preview matrix");
    await expect(page.locator("#idea-detail-title")).toHaveValue("Interactive role-permission preview matrix");

    // Click Problem in Idea's Lineage Timeline -> opens Problems view with Show Addressed enabled cleanly
    await page
      .locator('#idea-detail-lineage [data-lineage-open-type="problem"][data-lineage-open-id="prob-sample-1"]')
      .click();
    await expect(page.locator("#view-title")).toHaveText("Problems & Opportunities");
    await expect(page.locator("#btn-toggle-show-addressed")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#opp-list")).toContainText("Unclear role permissions during workspace onboarding");
    await expect(page.locator("#opp-inspector")).toContainText("Addressed");
    await expect(page.locator("#opp-inspector")).toContainText("Interactive role-permission preview matrix");

    // Click Discovery in Problem's Lineage Timeline -> opens Discovery view + detail drawer
    await page
      .locator('#opp-inspector-lineage [data-lineage-open-type="discovery"][data-lineage-open-id="disc-sample-1"]')
      .click();
    await expect(page.locator("#view-title")).toHaveText("Discovery");
    await expect(page.locator("#discovery-detail-title")).toHaveText("Onboarding friction interview with new admin");
    await page.click("#btn-close-discovery-detail");

    // Toggle history buttons back off and on with zero writes
    await page.click('.nav-item[data-view="ideas"]');
    await page.click("#btn-toggle-show-promoted");
    await expect(page.locator("#btn-toggle-show-promoted")).toHaveAttribute("aria-pressed", "false");
    await page.click('.nav-item[data-view="opportunities"]');
    await page.click("#btn-toggle-show-addressed");
    await expect(page.locator("#btn-toggle-show-addressed")).toHaveAttribute("aria-pressed", "false");

    expect(mutatingRequests).toEqual([]);
    page.off("request", trackMutation);

    // Re-open Addressed Problem -> transitions to Validated and returns to active queue while preserving linked Intent
    await page.click("#btn-toggle-show-addressed");
    await page.locator('.opp-card[data-opp-id="prob-sample-1"]').click();
    const [reopenResp] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes("/api/collection/problems/items/prob-sample-1") &&
          res.request().method() === "PATCH"
      ),
      page.locator('[data-reopen-opp="prob-sample-1"]').click(),
    ]);
    expect(reopenResp.status()).toBe(200);
    await page.click("#btn-toggle-show-addressed"); // hide addressed again
    await expect(page.locator("#opp-list")).toContainText("Unclear role permissions during workspace onboarding");
    await expect(page.locator("#btn-toggle-show-addressed")).toHaveText("Show Addressed (1)");
    await expect(page.locator("#opp-inspector")).toContainText("Validated");
    await expect(page.locator("#opp-inspector")).toContainText("Interactive role-permission preview matrix");

    expect(consoleErrors, `Console errors: ${consoleErrors.join("; ")}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
  });

  test("promotes a standalone Idea (0 linked problems) and handles 409 Conflict cleanly", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/ideas");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    // 1. Standalone Idea with 0 linked problems
    await page.fill("#ideas-new-title", "Standalone Shortcut Palette");
    await page.fill("#ideas-new-desc", "Zero linked problems bet.");
    await page.click('#ideas-add-form button[type="submit"]');
    await expect(page.locator("#ideas-list")).toContainText("Standalone Shortcut Palette");

    const [standaloneResp] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/commands/promote-idea") && res.request().method() === "POST"
      ),
      page.locator("#idea-detail-promote-wrap [data-idea-promote]").click(),
    ]);
    expect(standaloneResp.status()).toBe(201);
    const standaloneData = await standaloneResp.json();
    expect(standaloneData.updatedProblems).toEqual([]);
    expect(standaloneData.intent.problemIds).toEqual([]);
    await expect(page.locator("#ideas-list")).not.toContainText("Standalone Shortcut Palette");

    // 2. Simulate 409 Conflict race condition on idea-sample-1 by modifying prob-sample-1 behind UI's back
    const probsRes = await request.get("/api/collection/problems");
    const probs = await probsRes.json();
    const prob1 = probs.find((p) => p.id === "prob-sample-1");
    const patchRes = await request.patch("/api/collection/problems/items/prob-sample-1", {
      data: {
        expectedUpdatedAt: prob1.updatedAt,
        summary: "Updated concurrently on disk",
      },
    });
    expect(patchRes.status()).toBe(200);

    const intentsBeforeRes = await request.get("/api/collection/intent");
    const intentsBeforeCount = (await intentsBeforeRes.json()).intents.length;

    const [conflictResp] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/commands/promote-idea") && res.request().method() === "POST"
      ),
      page.locator('[data-idea-promote="idea-sample-1"]').first().click(),
    ]);
    expect(conflictResp.status()).toBe(409);

    // Verify idea-sample-1 remains unpromoted and no orphan Intent was created
    await expect(page.locator("#ideas-list")).toContainText("Interactive role-permission preview matrix");
    const intentsAfterRes = await request.get("/api/collection/intent");
    const intentsAfterCount = (await intentsAfterRes.json()).intents.length;
    expect(intentsAfterCount).toBe(intentsBeforeCount);
  });

  test("Start Idea from a filtered Opportunity clears stale global search and selects the new Idea", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/opportunities");
    await expect(page.locator("body")).not.toHaveClass(/cockpit-loading/);

    // Simulate searching in Opportunities before clicking "+ Start Idea"
    await page.fill("#intent-search", "onboarding");
    await expect(page.locator("#opp-list")).toContainText("Unclear role permissions during workspace onboarding");

    await page.locator('[data-start-idea="prob-sample-1"]').click();

    await expect(page.locator("#view-title")).toHaveText("Solutions");
    await expect(page.locator("#intent-search")).toHaveValue("");
    await expect(page.locator("#ideas-list")).toContainText(
      "Solution: Unclear role permissions during workspace onboarding"
    );
    await expect(page.locator("#idea-detail-title")).toHaveValue(
      "Solution: Unclear role permissions during workspace onboarding"
    );
  });
});
