# DualDraft legal STRESS + name/role fidelity — 20260910

**Engine:** https://dualdraft.pages.dev/api/translate
**Generated:** 2026-09-10T09:53:25.801Z (UTC)

## Latency

| Metric | ms |
|--------|----|
| p50 | 2378 |
| p95 | 61424 |
| max | 61424 |
| floor/sentence-split rows | 2 |
| floor-path p50 | 61424 |

## Name/role fidelity (avg **84**/100)

| Dir | ms | fid | route | flags |
|-----|----|-----|-------|-------|
| kr→en | 2558 | 100 | 1/0/0 | MISSING_DIGITS:8 |
| kr→ru | 29206 | 100 | 0/0/1 | FLOOR_USED, DEGRADED, MISSING_DIGITS:8 |
| kr→jp | 2351 | 73 | 1/0/0 | MISSING_NAME:미래데이터 |
| en→kr | 2208 | 100 | 1/0/0 | none |
| en→ru | 61424 | 69 | 0/0/1 | FLOOR_USED, DEGRADED, AMOUNT_DRIFT, MISSING_DIGITS:14, ROLE_PAIR:disclosing/receiving, ROLE_COLLAPSE |
| en→jp | 2534 | 84 | 1/0/0 | ROLE_PAIR:disclosing/receiving |
| ru→kr | 60942 | 0 | - | HTTP_502, {"error":{"code":"all_engines_failed","message":"The translation engine is unavailable right now. Try again shortly."}} |
| ru→en | 2241 | 100 | 1/0/0 | none |
| ru→jp | 2129 | 100 | 1/0/0 | none |
| jp→kr | 2378 | 100 | 1/0/0 | none |
| jp→en | 2153 | 100 | 1/0/0 | MISSING_DIGITS:6 |
| jp→ru | 2176 | 82 | 1/0/0 | MISSING_DIGITS:6, MISSING_NAME:東京 |

httpFails=1. Failures (HTTP / critical / fid<50): **2**

## Fixture sizes

- en `en-nda-long`: 905 chars
- kr `kr-service-long`: 370 chars
- ru `ru-supply-long`: 791 chars
- jp `jp-lease-long`: 353 chars
