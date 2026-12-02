# Agent instructions

## Repository purpose and layout

This repository is an Agent Kit: a shared home for agent skills, settings, and development workflows across projects. The root holds shared resources; `cases/<case-name>/` holds each case's materials, glossary, and decisions. The current case is `cases/process-panel/`.

- `.agents/skills/`: shared skills; read the relevant `SKILL.md` before applying a skill.
- `docs/agents/`: shared issue-tracking, triage, and domain-documentation conventions; read the relevant guide when working in that area.
- `GLOSSARY-MAP.md`: find each case's glossary here.
- `cases/process-panel/`: the process-panel case; keep its materials and implementation in this directory.

Postman CLI is installed and can be used for API engineering work.

Write project documentation and agent instructions in English, including glossaries and ADRs. Use the same domain terms in documentation and code. Communicate with the user in Russian unless they request another language.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues for fitim1501/show-agent-pipeline. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the standard triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Use a separate domain context for each case. See `docs/agents/domain.md`.
