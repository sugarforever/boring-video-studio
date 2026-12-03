# CLAUDE.md

Guidance for AI coding agents (Claude Code, and compatible tools) working in
this repository.

## Agent skills

### Issue tracker

Issues and specs live as Markdown files under `.scratch/<feature-slug>/`.
See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, each label string equal to its name
(`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`,
`wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: `GLOSSARY-MAP.md` at the repo root lists each context's
`GLOSSARY.md`; ADRs live in `docs/adr/`
(created lazily by `/domain-modeling`, not upfront).
See `docs/agents/domain.md`.
