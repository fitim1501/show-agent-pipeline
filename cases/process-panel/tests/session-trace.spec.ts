import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const historyRoot = fileURLToPath(new URL("../test-results/agent-history/", import.meta.url));

test("a saved Codex session links an observed file read to the current map", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-trace-"));
  try {
    const skillDirectory = join(repository, ".agents", "skills");
    const skill = join(skillDirectory, "grilling", "SKILL.md");
    await fixture(skill, "---\nname: grilling\n---\n# Interview the user\n");
    await fixture(join(skillDirectory, "domain-modeling", "SKILL.md"), "---\nname: domain-modeling\n---\n");
    await fixture(join(skillDirectory, "grill-with-docs", "SKILL.md"),
      '---\nname: grill-with-docs\n---\n\nCall the Skill tool twice, for "grilling" and "domain-modeling".\n\n[Reference guide](guide.md)');
    await fixture(join(skillDirectory, "grill-with-docs", "guide.md"), "# Reference guide");
    const record = (type: string, payload: object) => ({ timestamp: "2026-01-01T12:00:00Z", type, payload });
    await fixture(join(historyRoot, "codex", "sessions", "2026", "01", "01", "rollout-sample.jsonl"), jsonl([
      record("session_meta", { id: "codex-trace-sample", cwd: repository }),
      record("event_msg", { type: "task_started", turn_id: "turn-1" }),
      record("response_item", { type: "function_call", name: "functions.exec_command", call_id: "read-file", arguments: JSON.stringify({ cmd: `Get-Content -LiteralPath '${skill}'` }) }),
      record("response_item", { type: "function_call_output", call_id: "read-file", output: "Wall time: 0.2 seconds\nProcess exited with code 0\nOutput:\n# Review a plan\n" }),
      record("event_msg", { type: "task_complete", turn_id: "turn-1" }),
    ]));

    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByRole("button", { name: "Scan repository" }).click();
    const panel = page.getByRole("region", { name: "Execution Trace" });
    await panel.getByRole("button", { name: "Load saved sessions" }).click();
    await panel.getByRole("button", { name: /codex-trace-sample/ }).click();
    await expect(panel.getByText("Compared with the current Instruction Map.")).toBeVisible();
    await expect(page.getByLabel("Inspect grilling in the map (observed in session)")).toBeVisible();
    const events = panel.getByRole("list", { name: "Observed Events" });
    await expect(events.getByRole("listitem").locator("strong")).toHaveText(["Turn started", "File read", "Tool result", "Turn completed"]);
    const read = panel.getByRole("listitem").filter({ hasText: "File read" });
    await expect(read).toContainText("grilling");
    await read.getByRole("button", { name: "Open evidence at line 3" }).click();
    await expect(panel.getByRole("region", { name: "Session evidence" })).toContainText('"call_id":"read-file"');
    await panel.getByRole("button", { name: "Close evidence" }).click();
    await expect(read.getByText("Result at line 4")).toBeVisible();
    await read.getByRole("button", { name: "Inspect observed transition from line 3 to line 4" }).click();
    const transition = panel.getByRole("region", { name: "Observed transition evidence" });
    await expect(transition.getByText('"type":"function_call"', { exact: false })).toBeVisible();
    await expect(transition.getByText('"type":"function_call_output"', { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(transition).toHaveCount(0);
    await expect(panel.getByText("domain-modeling · Insufficient data")).toBeVisible();
    await expect(panel.getByRole("region", { name: "Declared step evidence" }).getByText(/guide\.md/)).toHaveCount(0);
    const sources = page.getByRole("complementary", { name: "Map search and filters" });
    await sources.getByRole("button", { name: "grilling", exact: true }).click();
    await panel.getByRole("region", { name: "Selected node trace evidence" }).getByRole("button", { name: /File read/ }).click();
    await expect(panel.getByRole("region", { name: "Session evidence" })).toContainText('"call_id":"read-file"');
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});

test("a saved Claude Code session distinguishes a read, confirmed activation, and unknown outcomes", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-claude-trace-"));
  try {
    const skillPath = join(repository, ".claude", "skills", "sketch", "SKILL.md");
    await fixture(skillPath, "---\nname: sketch\ndescription: Sketch a plan.\n---\n");
    const sessionId = "00000000-0000-4000-8000-000000000001";
    const base = { sessionId, cwd: repository, timestamp: "2026-01-02T10:00:00Z" };
    const message = (type: "assistant" | "user", uuid: string, content: string | object[], details = {}) =>
      ({ ...base, type, uuid, message: { role: type, content }, ...details });
    await fixture(join(historyRoot, "claude", "projects", "encoded-folder", `${sessionId}.jsonl`), jsonl([
      message("user", "prompt", "/sketch"),
      message("assistant", "read", [{ type: "tool_use", id: "read-1", name: "Read", input: { file_path: skillPath } }]),
      message("user", "read-result", [{ type: "tool_result", tool_use_id: "read-1", content: "1: Sketch a plan" }], { sourceToolAssistantUUID: "read" }),
      message("assistant", "activation", [{ type: "tool_use", id: "skill-1", name: "Skill", input: { skill: "sketch" } }]),
      message("user", "activation-result", [{ type: "tool_result", tool_use_id: "skill-1", content: "Launching skill: sketch" }]),
      message("assistant", "missing", [{ type: "tool_use", id: "skill-2", name: "Skill", input: { skill: "sketch" } }]),
    ]) + "\n{bad record");
    const otherSession = "00000000-0000-4000-8000-000000000002";
    await fixture(join(historyRoot, "claude", "projects", "encoded-folder", `${otherSession}.jsonl`), jsonl([
      { ...message("user", "other-prompt", "Another session"), sessionId: otherSession, cwd: `${repository}-outside` },
    ]));

    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByRole("combobox", { name: "Agent" }).selectOption("claude-code");
    await page.getByRole("button", { name: "Scan repository" }).click();
    const panel = page.getByRole("region", { name: "Execution Trace" });
    await panel.getByRole("button", { name: "Load saved sessions" }).click();
    await panel.getByRole("button", { name: new RegExp(sessionId) }).click();
    await expect(panel.getByRole("button", { name: new RegExp(otherSession) })).toHaveCount(0);
    await expect(panel.getByText("Compared with the current Instruction Map.")).toBeVisible();
    await expect(panel.getByText(/malformed records, starting at line 7/)).toBeVisible();
    const events = panel.getByRole("list", { name: "Observed Events" }).getByRole("listitem");
    await expect(events.locator("strong")).toHaveText([
      "User message", "File read", "Tool result", "Skill activation", "Tool result", "Skill request",
    ]);
    await expect(events.last().getByText("Outcome unknown")).toBeVisible();
    await expect(events.last().getByRole("button", { name: /Inspect observed transition/ })).toHaveCount(0);
    await events.filter({ hasText: "Skill activation" }).getByRole("button", { name: /Inspect observed transition/ }).click();
    const transition = panel.getByRole("region", { name: "Observed transition evidence" });
    await expect(transition.getByText('"id":"skill-1"', { exact: false })).toBeVisible();
    await expect(transition.getByText('"tool_use_id":"skill-1"', { exact: false })).toBeVisible();
    await transition.getByRole("button", { name: "Close evidence" }).click();
    await events.filter({ hasText: "Skill activation" }).getByRole("button", { name: "Result at line 5" }).click();
    await expect(panel.getByRole("region", { name: "Session evidence" })).toContainText('"tool_use_id":"skill-1"');
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});

async function fixture(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

function jsonl(records: object[]) {
  return records.map((record) => JSON.stringify(record)).join("\n");
}
