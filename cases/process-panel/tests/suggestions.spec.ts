import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fork } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../", import.meta.url));
const address = "http://127.0.0.1:4319";

async function startPanel(repository: string, apiKey: string) {
  const messages: unknown[] = [];
  const server = fork("src/server/api.ts", {
    cwd: project,
    execArgv: ["--import", "./tests/fixtures/openai.ts"],
    env: {
      ...process.env,
      PROCESS_PANEL_PORT: "4319",
      OPENAI_API_KEY: apiKey,
      PROCESS_PANEL_OPENAI_MODEL: "fixture-model",
      USERPROFILE: repository,
      HOME: repository,
      CODEX_HOME: repository,
    },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  server.on("message", (message) => messages.push(message));
  try {
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.on("exit", (code) => reject(new Error(`Process Panel exited with code ${code}`)));
      server.stdout?.once("data", () => resolve());
    });
  } catch (error) {
    server.kill();
    throw error;
  }
  return {
    messages,
    async close() {
      if (server.exitCode !== null || server.signalCode !== null) return;
      await new Promise<void>((resolve) => {
        server.once("exit", () => resolve());
        server.kill();
      });
    },
  };
}

async function createRepository(repository: string) {
  const files = {
    "AGENTS.md": "See [.agents/skills/model-terms/SKILL.md](.agents/skills/model-terms/SKILL.md). Private instruction.",
    ".agents/skills/review-plan/SKILL.md": "---\nname: review-plan\ndescription: Review the plan.\n---\nPrivate workflow.",
    ".agents/skills/model-terms/SKILL.md": "---\nname: model-terms\ndescription: Clarify domain language.\n---",
  };
  for (const [path, contents] of Object.entries(files)) {
    const file = join(repository, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
}

async function openMap(page: Page, repository: string) {
  await page.goto(address);
  await page.getByLabel("Repository path").fill(repository);
  await page.getByRole("button", { name: "Scan repository" }).click();
  await expect(page.getByRole("searchbox", { name: "Search map" })).toBeVisible();
}

test("sends the reviewed task and descriptions after confirmation and labels suggestions as inference", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-suggestions-"));
  try {
    await createRepository(repository);
    const server = await startPanel(repository, "fixture-key");
    try {
      await openMap(page, repository);
      const task = "Review my release plan.\nCheck for ambiguous terms.";
      await page.getByRole("button", { name: "Suggest skills" }).click();
      await page.getByLabel("Task").fill("Draft task.");
      await page.getByRole("button", { name: "Preview request" }).click();
      await page.getByRole("button", { name: "Edit task" }).click();
      await page.getByLabel("Task").fill(task);
      await page.getByRole("button", { name: "Preview request" }).click();
      const preview = page.getByRole("region", { name: "OpenAI request preview" });
      await expect(preview.getByText(task)).toBeVisible();
      await expect(preview.getByText("Review the plan.")).toBeVisible();
      await expect(preview.getByText("Clarify domain language.")).toBeVisible();
      expect(server.messages).toEqual([]);

      await preview.getByRole("button", { name: "Confirm and send to OpenAI" }).click();
      const recommendations = page.getByRole("region", { name: "Inferred skill suggestions" });
      await expect(recommendations.getByText("A review can expose gaps in the plan.")).toBeVisible();
      await expect(recommendations.getByText(/uncertainty.*no review criteria/i)).toBeVisible();
      await expect(recommendations.getByRole("listitem")
        .filter({ hasText: "A review can expose gaps in the plan." })
        .getByText(/review-plan[\\/]SKILL.md/)).toBeVisible();
      await expect(recommendations.getByRole("heading", { name: "Inferred Links" })).toBeVisible();
      await expect(recommendations.getByText("A review can reveal ambiguous terms.")).toBeVisible();
      await expect(recommendations.getByText(/uncertainty.*settled terminology/i)).toBeVisible();
      expect(server.messages).toHaveLength(1);
      const [{ request, authorization }] = server.messages as [{
        request: { model: string; input: string; tools?: unknown; store: boolean };
        authorization: string;
      }];
      expect(authorization).toBe("Bearer fixture-key");
      expect(request.model).toBe("fixture-model");
      expect(request.store).toBe(false);
      expect(request.tools).toBeUndefined();
      expect(JSON.parse(request.input)).toEqual({
        task,
        skills: expect.arrayContaining([
          { id: expect.stringMatching(/^\d+$/), description: "Review the plan." },
          { id: expect.stringMatching(/^\d+$/), description: "Clarify domain language." },
        ]),
      });
      expect(JSON.parse(request.input).skills).toHaveLength(2);
      expect(JSON.stringify(request)).not.toMatch(/fixture-key|Private workflow|Private instruction|SKILL.md|review-plan|model-terms/);

      await recommendations.getByRole("button", { name: "Show review-plan on map" }).first().click();
      const inspector = page.getByRole("complementary", { name: "Selected source" });
      await expect(inspector.getByRole("heading", { name: "review-plan", exact: true })).toBeVisible();
      await expect(inspector.getByRole("heading", { name: "Declared Links" })).toBeVisible();
      await expect(inspector.getByText("A review can reveal ambiguous terms.")).toHaveCount(0);
    } finally {
      await server.close();
    }
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});

for (const { key, warning, requests } of [
  { key: "fixture-key", warning: /OpenAI rate limit/, requests: 1 },
  { key: "", warning: /Set OPENAI_API_KEY/, requests: 0 },
]) {
  test(`can inspect Declared Link evidence ${key ? "after an OpenAI failure" : "without an API key"}`, async ({ page }) => {
    const repository = await mkdtemp(join(tmpdir(), "process-panel-suggestions-"));
    try {
      await createRepository(repository);
      const server = await startPanel(repository, key);
      try {
        await openMap(page, repository);
        await page.getByRole("button", { name: "Suggest skills" }).click();
        await page.getByLabel("Task").fill("Check the rate-limit recovery.");
        await page.getByRole("button", { name: "Preview request" }).click();
        await page.getByRole("button", { name: "Confirm and send to OpenAI" }).click();
        await expect(page.getByRole("alert")).toContainText(warning);
        await expect(page.getByText("Private provider diagnostic")).toHaveCount(0);
        await expect(page.getByLabel("Task")).toHaveValue("Check the rate-limit recovery.");
        expect(server.messages).toHaveLength(requests);

        const sources = page.getByRole("complementary", { name: "Map search and filters" });
        await sources.getByRole("searchbox", { name: "Search map" }).fill("AGENTS.md");
        await sources.getByRole("button", { name: "AGENTS.md", exact: true }).click();
        await page.getByRole("button", { name: "Open Declared Link to model-terms" }).click();
        await expect(page.getByRole("region", { name: "Source evidence" }).getByText(/Private instruction/)).toBeVisible();
      } finally {
        await server.close();
      }
    } finally {
      await rm(repository, { recursive: true, force: true });
    }
  });
}
