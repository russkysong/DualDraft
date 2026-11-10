---
name: dualdraft-setup
description: Run DualDraft one-time workspace setup from the questionnaire into _config/
---

# DualDraft setup

Read `setup/questionnaire.md` and ask every question in **one pass** (the user
may answer in a single message).

After answers:

1. Write `_config/project.md` and `_config/dev-environment.md` (replace any `{{PLACEHOLDER}}` tokens).
2. Grep the repo for remaining `{{` placeholders.
3. Confirm setup complete and suggest `status` or starting `01-plan`.

Follow `skills/dualdraft-workspace/SKILL.md` for hard rules (Codeberg, proprietary, privacy).
