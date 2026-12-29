import { test, expect } from "@playwright/test";
import { gotoReady } from "./helpers.mjs";

test.describe("Roadmap Plane E2E", () => {
  test("switches timeframe spans, custom range modes, shift buttons, and display toggles", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    await request.post("/api/collection/intent/items", {
      data: {
        title: "Active Alpha Initiative",
        status: "on-track",
        product: "Core Platform",
        start: "2027-01-10",
        end: "2027-04-15",
        epics: [{ key: "PLAT-101", summary: "API Foundation", start: "2027-01-15", end: "2027-02-28" }],
      },
    });
    await request.post("/api/collection/intent/items", {
      data: {
        title: "Completed Legacy Migration",
        status: "done",
        product: "Reporting",
        start: "2026-11-01",
        end: "2026-12-20",
      },
    });

    await gotoReady(page, "/index.html#/roadmap");
    const canvas = page.locator("#roadmap-timeline-canvas");
    await expect(canvas).toContainText("Active Alpha Initiative");
    await expect(canvas).toContainText("Completed Legacy Migration");

    // Toggle Show Done off -> Completed intent hides
    await page.click("#btn-rm-tl-done");
    await expect(page.locator("#btn-rm-tl-done")).toHaveAttribute("aria-pressed", "false");
    await expect(canvas).not.toContainText("Completed Legacy Migration");
    await page.click("#btn-rm-tl-done");
    await expect(page.locator("#btn-rm-tl-done")).toHaveAttribute("aria-pressed", "true");
    await expect(canvas).toContainText("Completed Legacy Migration");

    // Toggle By Product/Theme grouping
    await page.click("#btn-rm-tl-group-product");
    await expect(page.locator("#btn-rm-tl-group-product")).toHaveAttribute("aria-pressed", "true");
    await expect(canvas).toContainText("Core Platform");
    await expect(canvas).toContainText("Reporting");

    // Toggle Compact mode
    await page.click("#btn-rm-tl-compressed");
    await expect(page.locator("#btn-rm-tl-compressed")).toHaveAttribute("aria-pressed", "true");

    // Toggle Epics sub-rows
    await page.click("#btn-rm-tl-epics");
    await expect(page.locator("#btn-rm-tl-epics")).toHaveAttribute("aria-pressed", "true");
    await expect(canvas).toContainText("PLAT-101");

    // Switch timeframe spans & shift controls
    await page.click('#roadmap-tl-spans .seg-btn[data-span="now-next"]');
    await expect(page.locator('#roadmap-tl-spans .seg-btn[data-span="now-next"]')).toHaveClass(/active/);
    await page.click('#roadmap-tl-spans .seg-btn[data-span="short-term"]');
    await expect(page.locator('#roadmap-tl-spans .seg-btn[data-span="short-term"]')).toHaveClass(/active/);
    await page.click("#btn-rm-tl-next");
    await page.click("#btn-rm-tl-prev");
    await page.click("#btn-rm-tl-today");

    // Open Custom range popover and switch modes
    await page.click("#btn-rm-tl-custom");
    const customBar = page.locator("#roadmap-custom-bar");
    await expect(customBar).not.toHaveClass(/hidden/);
    await page.click('#roadmap-custom-mode .seg-btn[data-mode="month"]');
    await expect(page.locator('#roadmap-custom-mode .seg-btn[data-mode="month"]')).toHaveClass(/active/);
    await page.click('#roadmap-custom-mode .seg-btn[data-mode="date"]');
    await expect(page.locator("#rm-custom-date-inputs")).not.toHaveClass(/hidden/);
  });

  test("quick-adds an intent from the Roadmap popover and persists via HTTP Port", async ({ page, request }) => {
    await request.post("/api/dev/reset");
    await gotoReady(page, "/index.html#/roadmap");

    await page.click("#btn-rm-add");
    await expect(page.locator("#roadmap-add-popover")).not.toHaveClass(/hidden/);
    await page.fill("#rm-add-title", "Billing API v2 Migration");
    await page.fill("#rm-add-start", "PI 26.8");
    await page.fill("#rm-add-end", "PI 27.1");
    await page.fill("#rm-add-why", "Unblock enterprise invoicing");
    await page.click('#roadmap-add-popover button[type="submit"]');

    await expect(page.locator("#roadmap-timeline-canvas")).toContainText("Billing API v2 Migration");
    await expect
      .poll(async () => {
        const res = await request.get("/api/collection/intent");
        const data = await res.json();
        return (data.intents || []).some(
          (i) => i.title === "Billing API v2 Migration" && i.why === "Unblock enterprise invoicing"
        );
      })
      .toBe(true);
  });

  test("enables vertical scrolling inside roadmap frame when rows exceed viewport height", async ({
    page,
    request,
  }) => {
    await request.post("/api/dev/reset");
    for (let i = 1; i <= 16; i += 1) {
      await request.post("/api/collection/intent/items", {
        data: {
          title: `Scroll Test Initiative ${i}`,
          status: "on-track",
          product: "Core Platform",
          start: "2027-01-10",
          end: "2027-04-15",
        },
      });
    }

    await page.setViewportSize({ width: 1280, height: 600 });
    await gotoReady(page, "/index.html#/roadmap");

    const canvas = page.locator("#roadmap-timeline-canvas");
    await expect(canvas).toContainText("Scroll Test Initiative 16");

    const scrollMetrics = await canvas.evaluate((el) => {
      const wrap = el.querySelector(".rm-gantt-wrap");
      el.scrollTop = el.scrollHeight;
      return {
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
        wrapHeight: wrap ? wrap.getBoundingClientRect().height : 0,
        wrapScrollHeight: wrap ? wrap.scrollHeight : 0,
      };
    });

    expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
    expect(scrollMetrics.scrollTop).toBeGreaterThan(0);
    expect(scrollMetrics.wrapHeight).toBeGreaterThanOrEqual(scrollMetrics.wrapScrollHeight - 2);
  });
});
