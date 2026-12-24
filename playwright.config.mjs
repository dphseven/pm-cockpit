import { defineConfig } from "@playwright/test";

const pythonCmd = process.platform === "win32" ? "py" : "python3";

export default defineConfig({
  testDir: "./tests",
  testIgnore: ["**/unit/**"],
  workers: 1,
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    channel: process.env.CI ? undefined : "chrome",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `${pythonCmd} dev_server.py --port 4173 --data-dir .dev-data/playwright --reset`,
    url: "http://127.0.0.1:4173/health",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
