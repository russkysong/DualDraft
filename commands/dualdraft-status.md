---
name: dualdraft-status
description: Show DualDraft ICM pipeline status from stages/*/output/
---

# DualDraft status

Scan `stages/*/output/` and render:

```
Pipeline Status: dualdraft

  [01-plan]  ------>  [02-implement]  ------>  [03-verify]  ------>  [04-ship]
     STATE                  STATE                  STATE                STATE
```

Mark each stage **COMPLETE** when `output/` has files other than `.gitkeep`.
List filenames per stage. Otherwise mark **EMPTY**.

Owner checkouts: the private layer's **`status`** trigger does the same.
