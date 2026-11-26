# DualDraft — Setup Questionnaire

Configure the production system once. Answers are written into `_config/` files.
Per-run details (task slug, feature name) are collected at pipeline start, not here.

Ask every question in one pass. The user may answer in a single message.

## Questions

1. **Primary maintainer name** — who owns this repo? Default: `russkysong`.

2. **Canonical git remote** — where is source hosted? Default: `https://codeberg.org/russkysong/dualdraft.git`.

3. **Production URL** — where is the app hosted? Default: `https://dualdraft.pages.dev/app/`.

4. **Default dev ports** — Vite app port and wrangler API port. Default: `23187` and `23189`.

5. **Translation engine preference** — primary engine for local dev. Default: `DeepL` (requires `.dev.vars` key + unlock passphrase). Alternative: `fallback-only` (no key, tests Cloudflare AI path).

6. **Deploy on verify pass** — should `04-ship` auto-deploy after verify, or always ask? Default: `ask`.

## Derived fields (do not ask separately)

- `_config/project.md` ← Q1, Q2, Q3
- `_config/dev-environment.md` ← Q4, Q5
- `stages/04-ship/CONTEXT.md` deploy checkpoint ← Q6

## After answers

1. Replace `{{PLACEHOLDER}}` tokens in `_config/project.md` and `_config/dev-environment.md`.
2. Grep the repo for remaining `{{` placeholders.
3. Confirm setup complete and suggest `status` or starting `01-plan`.
