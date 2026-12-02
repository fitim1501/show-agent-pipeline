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

Enter an absolute repository path and select Codex or Claude Code. Leave **Working directory** blank to scan from the repository root, or enter a relative or absolute path within that repository. Scan the repository, then use the search, filters and graph controls to navigate the Instruction Map. Select a source or Declared Link to inspect its text and line. Use **Rescan repository** after changing files.

## Skill suggestions

To enable OpenAI skill suggestions, set the API key in the PowerShell session that runs the server. The following command prompts for the key without displaying it. The model setting is optional and defaults to `gpt-4o-mini`. Select a model that supports Structured Outputs.

```powershell
$env:OPENAI_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'OpenAI API key' -AsSecureString)).Password
$env:PROCESS_PANEL_OPENAI_MODEL = 'gpt-4o-mini'
npm start
```

After scanning, open **Suggest skills**, enter a task, and select **Preview request**. Review the task and skill descriptions and select **Confirm and send to OpenAI**. The server sends the previewed text with request-specific identifiers for matching skills. Source names, origins, paths, and file bodies stay in Process Panel. The suggestion panel displays rationale, uncertainty, and local source context for recommendations and Inferred Links. Select a skill there to inspect it on the Instruction Map. Map and session inspection are available without an API key.

## Scan coverage

- Codex discovery includes `AGENTS.override.md`, `AGENTS.md`, configured fallback filenames, and `.agents/skills/` from the repository root to the working directory. It also checks Codex home for user instructions and `~/.agents/skills/` for user skills. `CODEX_HOME` can override the Codex home directory. Same-name skills remain separate.
- Claude Code discovery includes project `CLAUDE.md` variants, default `AGENTS.md` fallback, local rules and skills, and user and managed Windows sources. `CLAUDE_CONFIG_DIR` can override the Claude Code user configuration directory. Conditional rules show their file patterns. Known skill precedence follows the client's documented location rules.
- Declared Links include recognized direct skill-tool calls, local Markdown links, explicit skill file paths, and Claude Code text imports such as `@README`. The map resolves nested Claude Code commands such as `/apps/web:deploy` among discovered skills. Recognized numbered actions and “first” and “then” directives carry their stated order. Missing, unsupported, and ambiguous references appear under **Scan coverage**.
- The map is a static reading of selected local files. Coverage excludes client plugin inventories, runtime settings and activation, remote files, and linked documents outside scanned project and agent locations. An unlinked skill has no discovered Declared Links. Source snapshots and scan results remain in memory and are cleared when the server exits.

Discovery behavior follows the [Codex instruction documentation](https://learn.chatgpt.com/docs/agent-configuration/agents-md), [Codex skill documentation](https://learn.chatgpt.com/docs/build-skills), [Claude Code memory documentation](https://code.claude.com/docs/en/memory), and [Claude Code skill documentation](https://code.claude.com/docs/en/skills).

## Execution Trace

After a scan, choose **Load saved sessions**, then select a session. The app reads Codex JSONL rollouts from `sessions` and `archived_sessions` under `CODEX_HOME` (default `%USERPROFILE%\.codex`). It reads Claude Code JSONL transcripts from `projects` under `CLAUDE_CONFIG_DIR` (default `%USERPROFILE%\.claude`). Recorded working directories determine repository membership. The app reads history locally and leaves both agents idle.

Observed Events follow the saved file's record order. Open an event's evidence to see its transcript line. Open an observed transition to inspect the request and result together when the client's tool identifier links them. Successful reads of recognized files highlight their matching map nodes. A successful Claude Code `Skill` request with a linked result records a skill activation. A selected highlighted node exposes its matching trace evidence. Codex skill telemetry and other storage formats are outside this reader's coverage.

The native records in these formats do not supply the complete historical instruction and skill files, so the overlay identifies comparisons with the current Instruction Map. Declared steps with missing evidence are marked **Insufficient data**. Coverage notices describe gaps such as unreadable files, malformed records, compaction, and unmatched tool results. Discovery checks up to 1,000 files and reads up to 256 KiB of metadata per file. Opening a trace reads its first 16 MiB. Transcript evidence stays in local app memory and is visible in the browser to the person using the app.

## Verify

`npm test` builds the app and runs the Playwright browser checks using Microsoft Edge.
