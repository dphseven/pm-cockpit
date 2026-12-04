import { test, expect } from "@playwright/test";

test.describe("Jira Write-Flow Modals", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.__jiraRequests = [];
      window.localStorage.setItem(
        "pm_cockpit_jira_v1",
        JSON.stringify({
          config: {
            baseUrl: "https://jira.mock.local",
            apiMode: "v2-token",
            token: "mock-token",
            defaultProject: "PM",
            jql: "project = PM",
          },
          issues: [
            {
              key: "PM-201",
              summary: "Existing Epic",
              type: "Epic",
              status: "In Progress",
              statusCategory: "inprogress",
              assignee: "Tester",
              priority: "High",
              start: "PI 26.8",
              end: "PI 26.8",
              url: "https://jira.mock.local/browse/PM-201",
            },
          ],
          lastSyncedAt: "2026-12-04T00:00:00.000Z",
          syncSource: "api",
        })
      );

      window.CockpitEnv = {
        mode: "internal",
        jira: {
          fetch: async (url, opts = {}) => {
            const body = opts.body ? JSON.parse(opts.body) : null;
            window.__jiraRequests.push({ url, method: opts.method || "GET", body });

            if (url.endsWith("/issue") && opts.method === "POST") {
              return { ok: true, json: async () => ({ key: "PM-202" }) };
            }
            if (url.endsWith("/transitions") && (opts.method || "GET") === "GET") {
              return { ok: true, json: async () => ({ transitions: [{ id: "31", name: "Accepted" }] }) };
            }
            if (url.includes("/search")) {
              return { ok: true, json: async () => ({ issues: [] }) };
            }
            return { ok: true, json: async () => ({}) };
          },
        },
      };
    });
  });

  test("Create Epic modal submits POST /issue and closes", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="jira"]');

    await page.click("#btn-jira-create-epic");
    await expect(page.locator("#jira-create-modal")).not.toHaveClass(/hidden/);

    await page.fill("#jira-create-summary", "New Platform Epic");
    await page.fill("#jira-create-desc", "Epic description");
    await page.click("#btn-submit-jira-create");

    await expect(page.locator("#jira-create-modal")).toHaveClass(/hidden/);

    const requests = await page.evaluate(() => window.__jiraRequests);
    const createReq = requests.find((r) => r.url.endsWith("/rest/api/2/issue") && r.method === "POST");
    expect(createReq).toBeTruthy();
    expect(createReq.body.fields.summary).toBe("New Platform Epic");
    expect(createReq.body.fields.issuetype.name).toBe("Epic");
  });

  test("Update Epic Status modal transitions issue and posts comment", async ({ page }) => {
    await page.goto("/index.html");
    await page.click('.nav-item[data-view="jira"]');

    await page.click("#btn-jira-update-epic");
    await expect(page.locator("#jira-epic-status-modal")).not.toHaveClass(/hidden/);

    await page.selectOption("#jira-epic-select", "PM-201");
    await page.selectOption("#jira-epic-new-status", "Accepted");
    await page.fill("#jira-epic-comment", "Completed in PI 26.8");
    await page.click("#btn-submit-jira-epic-status");

    await expect(page.locator("#jira-epic-status-modal")).toHaveClass(/hidden/);

    const requests = await page.evaluate(() => window.__jiraRequests);
    const transPost = requests.find((r) => r.url.endsWith("/PM-201/transitions") && r.method === "POST");
    const commentPost = requests.find((r) => r.url.endsWith("/PM-201/comment") && r.method === "POST");
    expect(transPost?.body?.transition?.id).toBe("31");
    expect(commentPost?.body?.body).toBe("Completed in PI 26.8");
  });
});
