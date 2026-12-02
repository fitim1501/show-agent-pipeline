import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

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
    env: {
      PROCESS_PANEL_PORT: "4317",
      CODEX_HOME: fileURLToPath(new URL("./test-results/agent-history/codex", import.meta.url)),
      CLAUDE_CONFIG_DIR: fileURLToPath(new URL("./test-results/agent-history/claude", import.meta.url)),
    },
    url: baseURL,
  },
});
