# Domain Docs

## Before exploring a case

Read `GLOSSARY-MAP.md` at the repository root and the relevant case's `GLOSSARY.md` if it exists. Read relevant shared decisions in `docs/adr/` and case-specific decisions in `cases/<case-name>/docs/adr/` if they exist.

Each case has its own domain context. Create its glossary when the first domain term is resolved, and its ADR directory when the first decision warrants an ADR. Update the map when adding a case.

## Use the glossary's vocabulary

Use the relevant case glossary's terms consistently in code, issues, and documentation. If a concept is missing, reconsider the terminology or note the gap for the `domain-modeling` skill.

## Flag ADR conflicts

If a proposed change contradicts an existing ADR, surface the conflict explicitly.
