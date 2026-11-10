# Floor-path party name / role anchors — 20260906

> **Historical** — snapshot from 2026-09-06. See `docs/legal-stress-fidelity-20260909.md` for the current live stress note.


**Commit:** 7ec8aca
**Deploy:** https://4c9d4af2.dualdraft.pages.dev (production)

## Problem

Legal STRESS on efa1a81 averaged 81/100. Worst floor dirs kr→ru and kr→jp scored 29 (MISSING_NAME + ROLE_PAIR).

## Fix

1. Protect digit.digit decimals in splitSentenceUnits.
2. repairMissingPartyAnchors re-injects party names + opposed roles on floor/LLM/sentence-split paths.
3. Amount / prior-notice guards unchanged.

## Before / after fidelity

| Dir | Before (live efa1a81) | After (floor repair unit) |
|-----|----------------------|---------------------------|
| kr→ru | 29 | 100 |
| kr→jp | 29 | 100 |

Live stress after deploy hit Workers AI all_engines_failed (prior deploy also). Unit tests pass. Re-run stress when AI recovers.
