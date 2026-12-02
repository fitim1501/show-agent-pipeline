# Process Panel

Process Panel is a local Windows browser app for inspecting agent instructions and skills in a selected repository.

## Run locally

From the repository root in PowerShell, with Node.js 24 installed:

```powershell
cd cases/process-panel
npm ci
npm run build
npm start
```

Open the address printed by the server. The default is `http://127.0.0.1:4173`. Set `PROCESS_PANEL_PORT` before starting the server to use a different port.

Enter an absolute repository path and select Codex or Claude Code. Leave **Working directory** blank to scan from the repository root, or enter a relative or absolute path within that repository. Scan the repository, then use the search, filters and graph controls to navigate the Instruction Map. Select a source or Declared Link to inspect its Markdown and line. Use **Rescan repository** after changing files.

## Scan coverage

- Codex discovery includes `AGENTS.override.md`, `AGENTS.md`, configured fallback filenames, and `.agents/skills/` from the repository root to the working directory. It also checks Codex home for user instructions and `~/.agents/skills/` for user skills. `CODEX_HOME` can override the Codex home directory. Same-name skills remain separate.
- Claude Code discovery includes project `CLAUDE.md` variants, default `AGENTS.md` fallback, local rules and skills, and user and managed Windows sources. `CLAUDE_CONFIG_DIR` can override the Claude Code user configuration directory. Conditional rules show their file patterns. Known skill precedence follows the client's documented location rules.
- Declared Links include recognized direct skill-tool calls, local Markdown links, explicit skill file paths, and Claude Code Markdown imports. Recognized numbered actions and direct calls connected by “then” carry their stated order. Missing and ambiguous references appear under **Scan coverage**.
- The map is a static reading of selected local files. Coverage excludes client plugin inventories, runtime settings and activation, remote files, and linked documents outside scanned project and agent locations. An unlinked skill has no discovered Declared Links. Source snapshots and scan results remain in memory and are cleared when the server exits.

Discovery behavior follows the [Codex instruction documentation](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [Codex skill documentation](https://learn.chatgpt.com/docs/build-skills), [Claude Code memory documentation](https://code.claude.com/docs/en/memory), and [Claude Code skill documentation](https://code.claude.com/docs/en/skills).

## Verify

`npm test` builds the app and runs the Playwright browser checks using Microsoft Edge.
