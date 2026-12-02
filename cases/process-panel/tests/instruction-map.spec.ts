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
    let finishSourceRequest = () => {};
    const waitingForClose = new Promise<void>((finish) => { finishSourceRequest = finish; });
    await page.route("**/api/source", async (route) => {
      await waitingForClose;
      await route.continue();
    }, { times: 1 });
    const delayedSource = page.waitForResponse("**/api/source");
    await page.getByRole("button", { name: "Open Declared Link to grilling" }).click();
    try {
      await expect(page.getByRole("status")).toContainText("Opening source");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("region", { name: "Source evidence" })).toHaveCount(0);
    } finally {
      finishSourceRequest();
    }
    await delayedSource;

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
      ".agents/skills/third/SKILL.md": "---\nname: third\n---",
      ".agents/skills/grouped/SKILL.md": '---\nname: grouped\n---\n\nCall the Skill tool for "first" and "second" then "third".',
      ".agents/skills/paragraphs/SKILL.md": '---\nname: paragraphs\n---\n\nFirst, call the Skill tool for "first".\n\nThen, call the Skill tool for "second".',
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
    await sources.getByRole("button", { name: "grouped", exact: true }).click();
    await expect(inspector.getByRole("button", { name: "Open Declared Link to first" })).toContainText("Step 1");
    await expect(inspector.getByRole("button", { name: "Open Declared Link to second" })).toContainText("Step 1");
    await expect(inspector.getByRole("button", { name: "Open Declared Link to third" })).toContainText("Step 2");
    await sources.getByRole("button", { name: "paragraphs", exact: true }).click();
    await expect(inspector.getByRole("button", { name: "Open Declared Link to first" })).toContainText("Step 1");
    await expect(inspector.getByRole("button", { name: "Open Declared Link to second" })).toContainText("Step 2");
    await page.getByRole("button", { name: /^Scan coverage/ }).click();
    await expect(page.getByRole("list", { name: "Scan issues" }).getByText(/missing\.md/)).toBeVisible();

    await sources.getByRole("combobox", { name: /^Show/ }).selectOption("unlinked");
    const checks = sources.getByRole("button", { name: "check", exact: true });
    await expect(checks).toHaveCount(2);
    await checks.first().click();
    await expect(inspector.getByText("Precedence unknown for this name")).toBeVisible();
    await expect(inspector.getByText("No Declared Links found.")).toBeVisible();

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

test("Claude Code follows explicit text imports and reports unreadable or out-of-scope sources", async ({ page }) => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), "process-panel-imports-"));
  const repository = join(fixtureRoot, "project");
  try {
    const files = {
      "project/CLAUDE.md": [
        "# Local imports",
        "See @README and @package.json.",
        "- Design notes @Design\\ Docs/guide.md",
        "- Outside @../external.md",
        "- Binary @binary.dat",
        'Examples: `@ignored.md` and "@quoted.md".',
      ].join("\n"),
      "project/README": "# Project overview",
      "project/package.json": '{ "name": "fixture-project" }',
      "project/Design Docs/guide.md": "# Design conventions",
      "project/binary.dat": Buffer.from([0, 1, 2, 255]),
      "external.md": "# Outside the selected repository",
    };
    for (const [path, contents] of Object.entries(files)) {
      const file = join(fixtureRoot, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, contents);
    }

    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByRole("combobox", { name: "Agent" }).selectOption("claude-code");
    await page.getByRole("button", { name: "Scan repository" }).click();
    const sources = page.getByRole("complementary", { name: "Map search and filters" });
    const inspector = page.getByRole("complementary", { name: "Selected source" });
    await sources.getByRole("button", { name: "CLAUDE.md", exact: true }).filter({ hasText: "Project" }).click();
    await expect(inspector.getByRole("button", { name: "Open Declared Link to README" })).toContainText("Line 2");
    await expect(inspector.getByRole("button", { name: "Open Declared Link to package.json" })).toContainText("Line 2");
    await expect(inspector.getByRole("button", { name: "Open Declared Link to guide.md" })).toContainText("Line 3");
    await sources.getByRole("button", { name: "package.json" }).click();
    await expect(inspector.getByText("instruction · Project reference")).toBeVisible();
    await inspector.getByRole("button", { name: "Open source" }).click();
    const source = page.getByRole("region", { name: "Source evidence" });
    await expect(source.getByText('{ "name": "fixture-project" }')).toBeVisible();
    await source.getByRole("button", { name: "Close source" }).click();
    await page.getByRole("button", { name: /^Scan coverage/ }).click();
    const issues = page.getByRole("list", { name: "Scan issues" });
    await expect(issues.getByRole("listitem").filter({ hasText: "external.md" })).toContainText("outside the scanned local directories");
    await expect(issues.getByRole("listitem").filter({ hasText: "binary.dat" })).toContainText("not supported text");
    await expect(issues.getByText(/ignored\.md|quoted\.md/)).toHaveCount(0);
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

test("qualified Claude Code commands resolve to the nested skill and the short command resolves to the root", async ({ page }) => {
  const repository = await mkdtemp(join(tmpdir(), "process-panel-commands-"));
  try {
    const files = {
      "CLAUDE.md": [
        "# Deployment instructions",
        'Call the Skill tool for "apps/web:deploy".',
        "Run /deploy.",
        "Invoke `/apps/web:deploy`.",
      ].join("\n"),
      ".claude/skills/deploy/SKILL.md": "---\nname: deploy\ndescription: Root deployment.\n---\n",
      "apps/web/.claude/skills/deploy/SKILL.md": "---\nname: deploy\ndescription: Web deployment.\n---\n",
    };
    for (const [path, contents] of Object.entries(files)) {
      const file = join(repository, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, contents);
    }
    await page.goto("/");
    await page.getByLabel("Repository path").fill(repository);
    await page.getByRole("combobox", { name: "Agent" }).selectOption("claude-code");
    await page.getByLabel("Working directory").fill("apps/web");
    await page.getByRole("button", { name: "Scan repository" }).click();

    const sources = page.getByRole("complementary", { name: "Map search and filters" });
    const inspector = page.getByRole("complementary", { name: "Selected source" });
    const deploySkills = sources.getByRole("button", { name: "deploy", exact: true });
    await expect(deploySkills).toHaveCount(2);
    await deploySkills.first().click();
    await expect(inspector.getByText("Root deployment.")).toBeVisible();
    await expect(inspector.getByText("/deploy", { exact: true })).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Open Declared Link from CLAUDE.md" })).toHaveText("From CLAUDE.mdLine 3");
    await deploySkills.last().click();
    await expect(inspector.getByText("Web deployment.")).toBeVisible();
    await expect(inspector.getByText("/apps/web:deploy", { exact: true })).toBeVisible();
    const nestedLinks = inspector.getByRole("button", { name: "Open Declared Link from CLAUDE.md" });
    await expect(nestedLinks).toHaveCount(2);
    await expect(nestedLinks.first()).toContainText("Line 2");
    await expect(nestedLinks.last()).toContainText("Line 4");
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});
