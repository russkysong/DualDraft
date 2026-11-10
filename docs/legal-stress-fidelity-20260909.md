# DualDraft legal STRESS + name/role fidelity — 20260909

**Commit:** 05ccb70 (prod at run time)
**Engine:** https://dualdraft.pages.dev/api/translate
**Generated:** 2026-09-09T07:42:05.846Z (UTC)

## Latency

| Metric | ms |
|--------|----|
| p50 | 3004 |
| p95 | 48779 |
| max | 48779 |
| floor/sentence-split rows | 3 |
| floor-path p50 | 41563 |

## Name/role fidelity (avg **88**/100)

| Dir | ms | fid | route | flags |
|-----|----|-----|-------|-------|
| kr→en | 2517 | 100 | 1/0/0 | MISSING_DIGITS:8 |
| kr→ru | 22417 | 100 | 0/0/1 | FLOOR_USED, DEGRADED, MISSING_DIGITS:8 |
| kr→jp | 2031 | 100 | 1/0/0 | none |
| en→kr | 2295 | 100 | 1/0/0 | none |
| en→ru | 41563 | 69 | 0/0/1 | FLOOR_USED, DEGRADED, AMOUNT_DRIFT, MISSING_DIGITS:14, ROLE_PAIR:disclosing/receiving, ROLE_COLLAPSE |
| en→jp | 48779 | 100 | 0/0/1 | FLOOR_USED, DEGRADED, AMOUNT_DRIFT, MISSING_DIGITS:14 |
| ru→kr | 37699 | 0 | - | HTTP_502, {"error":{"code":"all_engines_failed","message":"The translation engine is unavailable right now. Try again shortly."}} |
| ru→en | 2395 | 100 | 1/0/0 | none |
| ru→jp | 2075 | 100 | 1/0/0 | none |
| jp→kr | 3043 | 100 | 1/0/0 | MISSING_DIGITS:1200000|90 |
| jp→en | 2060 | 100 | 1/0/0 | MISSING_DIGITS:6 |
| jp→ru | 3004 | 82 | 1/0/0 | MISSING_DIGITS:6, MISSING_NAME:東京 |

httpFails=1. Failures (HTTP / critical / fid<50): **3**

## Fixture sizes

- en `en-nda-long`: 905 chars
- kr `kr-service-long`: 370 chars
- ru `ru-supply-long`: 791 chars
- jp `jp-lease-long`: 353 chars
