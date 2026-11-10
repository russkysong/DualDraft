# DualDraft legal STRESS + name/role fidelity — 20260906

> **Historical** — snapshot from 2026-09-06. See `docs/legal-stress-fidelity-20260909.md` for the current live stress note.


**Engine:** https://c808234d.dualdraft.pages.dev/api/translate
**Commit:** efa1a81
**Generated:** 2026-09-06T09:34:41.698Z (UTC)

## Latency

| Metric | ms |
|--------|----|
| p50 | 3325 |
| p95 | 57173 |
| max | 57173 |
| floor/sentence-split rows | 4 |
| floor-path p50 | 55312 |

## Name/role fidelity (avg **81**/100)

| Dir | ms | fid | route | flags |
|-----|----|-----|-------|-------|
| kr→en | 2835 | 100 | 1/0/0 | MISSING_DIGITS:8 |
| kr→ru | 25926 | 29 | 0/0/1 | FLOOR_USED, DEGRADED, MISSING_DIGITS:8, MISSING_NAME:한빛, MISSING_NAME:미래데이터, ROLE_PAIR:partyA/partyB |
| kr→jp | 25470 | 29 | 0/0/1 | FLOOR_USED, DEGRADED, MISSING_NAME:한빛, MISSING_NAME:미래데이터, ROLE_PAIR:partyA/partyB |
| en→kr | 55312 | 100 | 0/0/1 | FLOOR_USED, DEGRADED, AMOUNT_DRIFT, MISSING_DIGITS:30|14 |
| en→ru | 39897 | 100 | 0/1/0 | none |
| en→jp | 57173 | 100 | 0/0/1 | FLOOR_USED, DEGRADED, AMOUNT_DRIFT, MISSING_DIGITS:14 |
| ru→kr | 2813 | 63 | 1/0/0 | MISSING_NAME:ВостокТрейд, MISSING_NAME:СеверПром |
| ru→en | 2005 | 100 | 1/0/0 | none |
| ru→jp | 2825 | 82 | 1/0/0 | MISSING_NAME:СеверПром |
| jp→kr | 3325 | 82 | 1/0/0 | MISSING_DIGITS:90, MISSING_NAME:ブルーノート |
| jp→en | 2355 | 100 | 1/0/0 | MISSING_DIGITS:6 |
| jp→ru | 2627 | 82 | 1/0/0 | MISSING_DIGITS:6, MISSING_NAME:東京 |

httpFails=0. Failures (HTTP / critical / fid<50): **4**

## Fixture sizes

- en `en-nda-long`: 905 chars
- kr `kr-service-long`: 370 chars
- ru `ru-supply-long`: 791 chars
- jp `jp-lease-long`: 353 chars
