# DualDraft agent workspace (Path 3 — developers)

**Pre-release** ICM workspace for **maintaining the DualDraft codebase** in Cursor
or similar coding agents. Translators should use the
[**AI agent kit**](ai-agent-kit.md) (Path 2) instead.

All paths: [`choose-your-path.md`](choose-your-path.md)

## Who this is for

| Use | Path |
|-----|------|
| Translate documents | [App](https://dualdraft.pages.dev/app/) — Path 1 |
| Review drafts in your AI agent | [`ai-agent-kit.md`](ai-agent-kit.md) — Path 2 |
| Edit `src/`, deploy, format spec | **This doc** — Path 3 |

Not yet published to Cursor Marketplace — local install and internal testing only.

## What you get

| Component | Location |
|-----------|----------|
| Layer 0 (public) | `AGENTS.md` — path picker + public hard rules |
| Layer 0 (owner local) | `AGENTS.private.md` — full house rules / triggers (gitignored) |
| Task routing (public) | `CONTEXT.md` — pointers to Path 2/3 |
| Task routing (owner local) | `CONTEXT.private.md` / `program.private.md` (gitignored) |
| Maintainer skills | `skills/dualdraft-*/SKILL.md` |
| Slash commands | `commands/dualdraft-*.md` |
| Cursor plugin manifest | `.cursor-plugin/plugin.json` (v0.1.0) |
| Repo rule (no plugin) | `.cursor/rules/dualdraft.mdc` |
| Path 2 translator skill | `.cursor/skills/dualdraft-translator/` |

Clone this repo and open it in your editor. Skills teach agents how to follow
the `01-plan` → `04-ship` pipeline without loading the entire codebase into
context.

## Local plugin install

### Cursor

1. Clone: `https://codeberg.org/russkysong/dualdraft.git`
2. Install the plugin from the **repository root** (path that contains
   `.cursor-plugin/plugin.json` and `skills/`).
3. Open the cloned repo as your workspace.

Exact UI steps depend on your Cursor version; use “Install plugin from path” or
equivalent when available.

### Without external plugin

The repo alone is enough for basic use: `.cursor/rules/dualdraft.mdc` prefers
`AGENTS.private.md` when present, otherwise public `AGENTS.md`. Owner trigger
keywords **`setup`** and **`status`** live in the private layer.

## Trigger keywords

| Keyword | Action |
|---------|--------|
| `setup` | Run `setup/questionnaire.md` → write `_config/` |
| `status` | Scan `stages/*/output/` pipeline state |

## Maintainer skills

| Skill | When |
|-------|------|
| `dualdraft-workspace` | Any repo task; ICM routing |
| `dualdraft-format` | DOCX layout, markers, format-spec |
| `dualdraft-engine` | Translation, proxy, batching |
| `dualdraft-ship` | Build, deploy, 04-ship |

Routing table with Skill column: owner `CONTEXT.private.md` when present; otherwise this doc + `skills/`.

These are **not** the same as the AI agent kit in `consumer/ai-agent-kit/`.

## Testing

```bash
npm run validate:agent
```

Before any public launch, run scenarios in [`agent-test-scenarios.md`](agent-test-scenarios.md)
and log results in `stages/03-verify/output/agent-workspace-test-log.md`.

## License

Proprietary — same as the DualDraft application (`LICENSE`). Do not
redistribute or open-source the agent workspace without permission.

## Canonical remote

**Codeberg only:** https://codeberg.org/russkysong/dualdraft
