import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:4317";

export default defineConfig({
  testDir: "./tests",
  use: {
    ...devices["Desktop Edge"],
    channel: "msedge",
    baseURL,
  },
  webServer: {
    command: "npm start",
    env: { PROCESS_PANEL_PORT: "4317" },
    url: baseURL,
  },
});
