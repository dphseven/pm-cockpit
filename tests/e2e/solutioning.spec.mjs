import { test, expect } from "@playwright/test";

test.describe("Solutioning Visualization Plane & 4 UI Variants", () => {
  test("cycles all 4 variants with arrows, inspects lineage, links/unlinks, and opens native plane", async ({
    page,
    request,
  }) => {
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await request.post("/api/dev/reset");
    await page.goto("/index.html#/todos");

    await page.click('.nav-item[data-view="solutioning"]');
    await expect(page.locator("#view-title")).toHaveText("Solutioning");
    await expect(page.locator("#view-solutioning")).toHaveClass(/active/);

    // Variant 1: Flow Board
    await expect(page.locator("#sol-variant-counter")).toHaveText("Variant 1/4");
    await expect(page.locator("#sol-variant-name")).toHaveText("Flow Board");
    await expect(page.locator("#sol-flow-board")).toBeVisible();

    // Select an Idea node -> Inspector opens and persists across variant cycling
    await page.click('#sol-flow-board [data-sol-node-key="idea:idea-sample-1"]');
    await expect(page.locator("#sol-inspector")).not.toHaveClass(/hidden/);
    await expect(page.locator("#sol-inspector")).toContainText("Interactive role-permission preview matrix");

    // Variant 2: Opportunity Solution Tree
    await page.click("#sol-next-variant");
    await expect(page.locator("#sol-variant-counter")).toHaveText("Variant 2/4");
    await expect(page.locator("#sol-variant-name")).toHaveText("Opportunity Solution Tree");
    await expect(page.locator("#sol-ost-shell")).toBeVisible();
    await expect(page.locator("#sol-inspector")).not.toHaveClass(/hidden/);

    // Variant 3: Freeform Node Canvas
    await page.click("#sol-next-variant");
    await expect(page.locator("#sol-variant-counter")).toHaveText("Variant 3/4");
    await expect(page.locator("#sol-variant-name")).toHaveText("Freeform Node Canvas");
    await expect(page.locator("#sol-canvas-shell")).toBeVisible();
    await expect(page.locator("#sol-inspector")).not.toHaveClass(/hidden/);

    // Variant 4: Funnel & Evidence Matrix
    await page.click("#sol-next-variant");
    await expect(page.locator("#sol-variant-counter")).toHaveText("Variant 4/4");
    await expect(page.locator("#sol-variant-name")).toHaveText("Funnel & Evidence Matrix");
    await expect(page.locator("#sol-matrix-shell")).toBeVisible();
    await expect(page.locator("#sol-inspector")).not.toHaveClass(/hidden/);

    // Cycle back with left arrow
    await page.click("#sol-prev-variant");
    await expect(page.locator("#sol-variant-name")).toHaveText("Freeform Node Canvas");

    // Link prob-sample-2 to idea-sample-1 from the Inspector
    await page.selectOption("#sol-insp-link-select", "problem:prob-sample-2");
    await page.click("#sol-insp-link-btn");

    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/ideas");
        const ideas = await res.json();
        const idea = ideas.find((i) => i.id === "idea-sample-1");
        return idea?.problemIds || [];
      })
      .toContain("prob-sample-2");

    // Unlink prob-sample-2 from idea-sample-1
    await page.click('[data-sol-unlink="idea:idea-sample-1|problem:prob-sample-2"]');
    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/ideas");
        const ideas = await res.json();
        const idea = ideas.find((i) => i.id === "idea-sample-1");
        return idea?.problemIds || [];
      })
      .not.toContain("prob-sample-2");

    // Open in native Ideas plane
    await page.click("#sol-open-native");
    await expect(page.locator("#view-title")).toHaveText("Ideas");
    await expect(page.locator("#ideas-list")).toContainText("Interactive role-permission preview matrix");

    expect(pageErrors).toEqual([]);
  });

  test("supports direct hash route #/solutioning and filter modes", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await page.goto("/index.html#/solutioning");

    await expect(page.locator("#view-title")).toHaveText("Solutioning");
    await page.click('#sol-filter-mode [data-sol-filter="gaps"]');
    await expect(page.locator('#sol-filter-mode [data-sol-filter="gaps"]')).toHaveClass(/active/);
    await page.click('#sol-filter-mode [data-sol-filter="all"]');
    await expect(page.locator('#sol-filter-mode [data-sol-filter="all"]')).toHaveClass(/active/);
  });
});
