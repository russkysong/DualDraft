# 04-ship — Build and deploy

Build production artifacts and deploy when verification passed.

## Inputs

| Source | File/Location | Section/Scope | Why |
|--------|--------------|---------------|-----|
| Verification | `../03-verify/output/` | Overall result | Must be PASS |
| Dev env | `../../_config/dev-environment.md` | Commands section | Build/deploy commands |
| Project | `../../_config/project.md` | Production URL | Deploy target |
| Skills | `../../skills/dualdraft-ship/` | `SKILL.md` | Build/deploy gate and checklist |

## Process

1. Confirm `03-verify` artifact shows overall PASS. If FAIL, return to implement.
2. Run `npm run build:site`.
3. If deploy requested (see `_config` or human): `npm run deploy`.
4. Record build output paths and deploy URL in `output/[slug]-ship.md`.

## Checkpoints

| After Step | Agent Presents | Human Decides |
|------------|---------------|---------------|
| 2 | Build success + artifact paths | Deploy now or stop |

## Outputs

| Artifact | Location | Format |
|----------|----------|--------|
| Ship log | `output/[slug]-ship.md` | Markdown: commands run, URLs, timestamp |
