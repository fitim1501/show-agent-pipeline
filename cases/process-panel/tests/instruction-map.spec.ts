import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

test("opens the evidence for both declared calls from grill-with-docs", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-map-"));
  try {
    const files = {
      ".agents/skills/grill-with-docs/SKILL.md": [
        "---", "name: grill-with-docs", "description: Sharpen a plan.", "---", "",
        'Call the Skill tool twice, for "grilling" and "domain-modeling".',
      ].join("\n"),
      ".agents/skills/grilling/SKILL.md": "---\nname: grilling\ndescription: Interview the user.\n---\n",
      ".agents/skills/domain-modeling/SKILL.md": "---\nname: domain-modeling\ndescription: Clarify domain terms.\n---\n",
    };
    for (const [path, text] of Object.entries(files)) {
      const file = join(repository, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }

    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByRole("button", { name: "Scan repository" }).click();
    await page.getByRole("searchbox", { name: "Search map" }).fill("grill-with-docs");
    await page.getByRole("button", { name: /^grill-with-docs$/ }).click();

    for (const skill of ["grilling", "domain-modeling"]) {
      await page.getByRole("button", { name: `Open Declared Link to ${skill}` }).click();
      const source = page.getByRole("region", { name: "Source evidence" });
      await expect(source.getByText(/grill-with-docs[\\/]SKILL.md/)).toBeVisible();
      await expect(source.getByText("Line 6", { exact: true })).toBeVisible();
      await expect(source.getByText('Call the Skill tool twice, for "grilling" and "domain-modeling".')).toBeVisible();
      await source.getByRole("button", { name: "Close source" }).click();
    }
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});

test("distinguishes explicit step order, duplicate skill paths, and gaps after scanning", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-scope-"));
  try {
    const files = {
      "AGENTS.md": '# Repository instructions\n\n1. [Documentation](docs/guide.md)\n2. [Missing guide](docs/missing.md)',
      "docs/guide.md": "# Team guide",
      "packages/web/AGENTS.override.md": "# Web instructions",
      "packages/web/AGENTS.md": "# Overridden instructions",
      ".agents/skills/sequence/SKILL.md": [
        "---", "name: sequence", "---", "", "1. Call the Skill tool for \"first\".", "2. Call the Skill tool for \"second\".",
      ].join("\n"),
      ".agents/skills/first/SKILL.md": "---\nname: first\n---",
      ".agents/skills/second/SKILL.md": "---\nname: second\n---",
      ".agents/skills/check/SKILL.md": "---\nname: check\n---",
      "packages/web/.agents/skills/check/SKILL.md": "---\nname: check\n---",
    };
    for (const [path, text] of Object.entries(files)) {
      const file = join(repository, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }

    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByLabel("Working directory").fill("packages/web");
    await page.getByRole("button", { name: "Scan repository" }).click();
    const sources = page.getByRole("complementary", { name: "Map search and filters" });
    const inspector = page.getByRole("complementary", { name: "Selected source" });
    await expect(sources.getByRole("button", { name: "AGENTS.override.md", exact: true })).toBeVisible();
    await expect(sources.getByRole("button", { name: "AGENTS.md", exact: true }).filter({ hasText: "Project" })).toHaveCount(1);
    await sources.getByRole("button", { name: "AGENTS.md", exact: true }).filter({ hasText: "Project" }).click();
    const guideLink = inspector.getByRole("button", { name: "Open Declared Link to guide.md" });
    await expect(guideLink).toContainText("Line 3");
    await expect(guideLink).not.toContainText("Step");

    await sources.getByRole("button", { name: "sequence", exact: true }).click();
    await expect(inspector.getByRole("button", { name: "Open Declared Link to first" })).toContainText("Step 1");
    await expect(inspector.getByRole("button", { name: "Open Declared Link to second" })).toContainText("Step 2");
    await page.getByRole("button", { name: /^Scan coverage/ }).click();
    await expect(page.getByRole("list", { name: "Scan issues" }).getByText(/missing\.md/)).toBeVisible();

    await sources.getByRole("combobox", { name: /^Show/ }).selectOption("unlinked");
    const checks = sources.getByRole("button", { name: "check", exact: true });
    await expect(checks).toHaveCount(2);
    await checks.first().click();
    await expect(inspector.getByText("Precedence unknown for this name")).toBeVisible();
    await expect(inspector.getByText("No discovered explicit links.")).toBeVisible();

    await writeFile(join(repository, "packages/web", ".agents", "skills", "check", "SKILL.md"),
      "---\nname: browser-check\ndescription: Updated scoped skill.\n---");
    await page.getByRole("button", { name: "Rescan repository" }).click();
    await expect(sources.getByRole("button", { name: "browser-check", exact: true })).toBeVisible();
    await expect(checks).toHaveCount(1);
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});

test("Claude Code uses the working directory to choose project instructions and rule scope", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-claude-"));
  try {
    const files = {
      "AGENTS.md": "# Fallback project instructions",
      "packages/web/CLAUDE.md": "# Frontend instructions",
      ".claude/rules/shared/reviews.md": "# Always-on review instructions",
      ".claude/rules/frontend.md": "---\npaths: [packages/web/**/*.ts]\n---\n# Frontend-only rules",
    };
    for (const [path, text] of Object.entries(files)) {
      const file = join(repository, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }

    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByRole("combobox", { name: /^Agent/ }).selectOption("claude-code");
    await page.getByRole("button", { name: "Scan repository" }).click();
    const sources = page.getByRole("complementary", { name: "Map search and filters" });
    await expect(sources.getByRole("button", { name: "AGENTS.md", exact: true })).toBeVisible();
    await expect(sources.getByRole("button", { name: "reviews.md" })).toBeVisible();
    await expect(sources.getByRole("button", { name: "CLAUDE.md", exact: true }).filter({ hasText: "Project" })).toHaveCount(0);
    await sources.getByRole("button", { name: "frontend.md", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Selected source" }).getByText("Conditional rule", { exact: false })).toBeVisible();

    await page.getByLabel("Working directory").fill("packages/web");
    await page.getByRole("button", { name: "Rescan repository" }).click();
    await expect(sources.getByRole("button", { name: "CLAUDE.md", exact: true }).filter({ hasText: "Project" })).toBeVisible();
    await expect(sources.getByRole("button", { name: "AGENTS.md", exact: true })).toHaveCount(0);
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});
