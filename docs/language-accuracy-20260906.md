# DualDraft language accuracy evaluation — 2026-09-06

> **Historical** — snapshot from 2026-09-06. See `docs/legal-stress-fidelity-20260909.md` for the current live stress note.


**Engine:** https://dualdraft.pages.dev/api/translate
**Latest deploy:** https://5dfaf228.dualdraft.pages.dev (commit 0ffee5e)

## Long-legal availability

| Dir | Before | After |
|-----|--------|-------|
| kr→jp | often 502 | **3/3 (100%)** |
| jp→kr | often 502 | **3/3 (100%)** |
| kr→ru | often 502 | **3/3 (100%)** |
| jp→en | OK | **3/3 clean** |
| en→kr | OK | **3/3 clean** |

Accuracy eval httpFails=0 (was 5). smoke:live 12/12.

## Remaining risks

1. Floor/sentence-split can take 15–30s
2. Name fidelity / missing anchors
3. Floor may omit Arabic amounts
4. Sentence-split drafts can be choppier

## Critical protections still held

- jp→en amount magnitude preserved
- en→kr prior-notice not flipped to within
- invent ≥2× / 10× still rejected on LLM path
- Bible residual leftovers still hard-fail

## Commits

- 97f2762 soft repairs / residual
- f4581df mln + non-bible residual
- a8dd48a invent + 천만 repair
- b39fe27 year paren + crumb cap
- cc5f799 floor 35s budget
- 5d917de floor allowAlternate
- 0ffee5e sentence-split fallback
