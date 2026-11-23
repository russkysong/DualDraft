---
name: dualdraft-autoresearch
description: DualDraft keep-or-discard quality ratchet adapted from Karpathy autoresearch — program.md, immutable eval, experiment loop on extract/engine code.
---

# DualDraft autoresearch

Use when the human wants overnight/autonomous **quality research** on DualDraft (extract, language detect, PDF join, TXT split, engine batching) — not a one-off bugfix and not LLM training.

## Load

1. `program.private.md` (repo root, local) — human-owned loop contract. Follow it.
2. `scripts/eval/autoresearch-eval.mts` — **do not edit**. Metric is `val_score` (lower is better).

## Method (Karpathy, adapted)

Three roles:

| Role | DualDraft file | Who edits |
|------|----------------|-----------|
| Research org | `program.private.md` | Human |
| Sandbox | `src/`, `functions/` | Agent, one idea per commit |
| Physics / metric | `scripts/eval/autoresearch-eval.mts` | Nobody in the loop |

Loop: edit → commit → `npm run autoresearch:eval > run.log 2>&1` → grep `val_score` → keep if lower, else `git reset --hard HEAD~1`. Log `results.tsv` (untracked). Never log document body. Never call production translate.

Do not clone [karpathy/autoresearch](https://github.com/karpathy/autoresearch) into this repo. Canonical remote stays Codeberg. No GPU train.py.

## Verify

```bash
npm run autoresearch:eval
```

Must print a `val_score:` line and no extract of user text.
