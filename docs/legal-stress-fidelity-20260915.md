# DualDraft legal STRESS + name/role fidelity — 20260915

**Engine:** http://127.0.0.1:8787/api/translate
**Generated:** 2026-09-15T20:17:55.448Z (UTC)

## Latency

| Metric | ms |
|--------|----|
| p50 | 25560 |
| p95 | 30027 |
| max | 30027 |
| floor/sentence-split rows | 0 |
| floor-path p50 | n/a |

## Name/role fidelity (avg **97**/100)

| Dir | ms | fid | route | flags |
|-----|----|-----|-------|-------|
| kr→en | 22620 | 100 | 1/0/0 | MISSING_DIGITS:8 |
| kr→ru | 25560 | 100 | 1/0/0 | MISSING_DIGITS:14|8|7 |
| kr→jp | 22456 | 100 | 1/0/0 | none |
| en→kr | 23611 | 100 | 1/0/0 | none |
| en→ru | 29335 | 100 | 1/0/0 | none |
| en→jp | 23887 | 100 | 1/0/0 | none |
| ru→kr | 23590 | 82 | 1/0/0 | MISSING_NAME:Екатеринбург |
| ru→en | 23035 | 100 | 1/0/0 | none |
| ru→jp | 26454 | 82 | 1/0/0 | MISSING_NAME:СеверПром |
| jp→kr | 26807 | 100 | 1/0/0 | none |
| jp→en | 26827 | 100 | 1/0/0 | MISSING_DIGITS:6 |
| jp→ru | 30027 | 100 | 1/0/0 | MISSING_DIGITS:6 |

httpFails=0. Failures (HTTP / critical / fid<50): **0**

## Fixture sizes

- en `en-nda-long`: 905 chars
- kr `kr-service-long`: 370 chars
- ru `ru-supply-long`: 791 chars
- jp `jp-lease-long`: 353 chars
