# DualDraft legal STRESS + name/role fidelity — 20260913

**Engine:** https://dualdraft.pages.dev/api/translate
**Generated:** 2026-09-13T09:03:26.029Z (UTC)

## Latency

| Metric | ms |
|--------|----|
| p50 | 2646 |
| p95 | 46658 |
| max | 46658 |
| floor/sentence-split rows | 3 |
| floor-path p50 | 42788 |

## Name/role fidelity (avg **94**/100)

| Dir | ms | fid | route | flags |
|-----|----|-----|-------|-------|
| kr→en | 2469 | 100 | 1/0/0 | MISSING_DIGITS:8 |
| kr→ru | 34599 | 100 | 0/0/1 | FLOOR_USED, DEGRADED, MISSING_DIGITS:15000000|8|7 |
| kr→jp | 2646 | 100 | 1/0/0 | none |
| en→kr | 46658 | 100 | 0/0/1 | FLOOR_USED, DEGRADED |
| en→ru | 3222 | 100 | 1/0/0 | none |
| en→jp | 2065 | 100 | 1/0/0 | none |
| ru→kr | 1738 | 63 | 1/0/0 | MISSING_NAME:ВостокТрейд, MISSING_NAME:СеверПром |
| ru→en | 1847 | 100 | 1/0/0 | none |
| ru→jp | 42788 | 84 | 0/0/1 | FLOOR_USED, DEGRADED, MISSING_DIGITS:3450000, ROLE_PAIR:supplier/buyer |
| jp→kr | 2747 | 100 | 1/0/0 | MISSING_DIGITS:1200000|90 |
| jp→en | 1845 | 100 | 1/0/0 | MISSING_DIGITS:6 |
| jp→ru | 2433 | 82 | 1/0/0 | MISSING_DIGITS:6, MISSING_NAME:東京 |

httpFails=0. Failures (HTTP / critical / fid<50): **0**

## Fixture sizes

- en `en-nda-long`: 905 chars
- kr `kr-service-long`: 370 chars
- ru `ru-supply-long`: 791 chars
- jp `jp-lease-long`: 353 chars
