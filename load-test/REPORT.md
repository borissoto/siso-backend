# k6 load-test report

## Status

**Not executed in this environment (2026-12-09).** No performance measurements are reported.

- `k6` is not installed.
- Docker Compose cannot connect to the Docker Desktop Linux engine.
- The Compose-backed `GET /api/v1/organizations/:orgId/stats` preflight requires `mat_view_org_stats`. No migration defining that materialized view was found in this repository; a fresh database may therefore fail the preflight before load begins.

## Test profile

`k6-script.js` creates 100 test users and 10 organizations through the API, distributes the users across those organizations, and creates a news item and election per organization. The workload ramps to 5,000 VUs over two minutes, holds for ten minutes, then ramps down over two minutes:

| Scenario | Peak VUs | Workload |
| --- | ---: | --- |
| read | 4,000 | News feed, organization stats, news detail |
| write | 750 | News reactions and read batches |
| critical | 250 | Idempotent election vote requests |

Each VU waits one second between requests. The critical scenario reuses a stable `Idempotency-Key` per member and staggers its first request to reduce simultaneous duplicate submissions.

## Thresholds

- Load `http_req_duration` p95: `< 500 ms`
- Load `http_req_failed` rate: `< 1%`
- Load HTTP 5xx rate: `0%`
- Maximum app-process CPU: `< 70%` of one CPU core
- Maximum active database connections: `< 100`
- Minimum Redis cache hit ratio: `> 80%`

CPU, database connections, and Redis cache hit ratio are sampled from Prometheus over the ten-minute 5,000-VU plateau, after the two-minute ramp-up. Database connections are summed across app instances before taking the maximum. CPU is process CPU, not Docker cgroup CPU.

## Run and artifacts

Use a disposable local Compose database. The script defaults to the API container's published port 3000 rather than Nginx port 80: the Compose Nginx configuration limits each source IP to 10 requests/second, which would reject this single-host load test before it measures application capacity.

```powershell
docker compose --env-file .env -f docker/docker-compose.yml up -d --wait
k6 run --out json=load-test/report.json load-test/k6-script.js
```

Optional local loopback overrides:

```powershell
$env:BASE_URL = "http://127.0.0.1:3000"
$env:PROMETHEUS_URL = "http://127.0.0.1:9090"
k6 run --out json=load-test/report.json load-test/k6-script.js
```

The script writes `load-test/report.html` at completion. `report.json` is the raw k6 time-series output. Replace this report's status and add the measured p95, failure/5xx rates, CPU, database connection maximum, Redis cache hit ratio, and any threshold failures after a successful run. Do not treat a setup or stats-view preflight failure as a performance result.
