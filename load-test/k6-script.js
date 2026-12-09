import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Gauge, Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const PROMETHEUS_URL = (__ENV.PROMETHEUS_URL || 'http://127.0.0.1:9090').replace(/\/+$/, '');
const USER_COUNT = 100;
const ORGANIZATION_COUNT = 10;
const PASSWORD_PREFIX = 'K6-load-test-2026-';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE_URL)) {
  throw new Error('BASE_URL must point to a local Docker Compose API (localhost or 127.0.0.1).');
}
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(PROMETHEUS_URL)) {
  throw new Error('PROMETHEUS_URL must point to local Prometheus (localhost or 127.0.0.1).');
}

const loadHttp5xxRate = new Rate('load_http_5xx_rate');
const loadHttpDuration = new Trend('load_http_req_duration', true);
const backendCpuPercent = new Gauge('backend_cpu_percent');
const dbConnectionsActive = new Gauge('db_connections_active');
const redisCacheHitRatio = new Gauge('redis_cache_hit_ratio');
const duration = [
  { duration: '2m', target: 4000 },
  { duration: '10m', target: 4000 },
  { duration: '2m', target: 0 },
];

export const options = {
  setupTimeout: '15m',
  teardownTimeout: '2m',
  scenarios: {
    read: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: duration,
      gracefulRampDown: '30s',
      exec: 'read',
    },
    write: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 750 },
        { duration: '10m', target: 750 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
      exec: 'write',
    },
    critical: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 250 },
        { duration: '10m', target: 250 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
      exec: 'critical',
    },
  },
  thresholds: {
    'http_req_duration{phase:load}': ['p(95)<500'],
    'http_req_failed{phase:load}': ['rate<0.01'],
    load_http_req_duration: ['p(95)<500'],
    load_http_5xx_rate: ['rate==0'],
    backend_cpu_percent: ['max<70'],
    db_connections_active: ['max<100'],
    redis_cache_hit_ratio: ['min>0.8'],
    checks: ['rate>0.99'],
  },
};

function workloadRequest(method, path, body, user, name, extraHeaders) {
  const headers = {
    ...JSON_HEADERS,
    Authorization: `Bearer ${user.accessToken}`,
    'X-Organization-Id': user.organizationId,
    ...(extraHeaders || {}),
  };
  const response = http.request(
    method,
    `${BASE_URL}${path}`,
    body === undefined ? null : JSON.stringify(body),
    {
      headers,
      timeout: '30s',
      tags: { phase: 'load', name },
    },
  );
  loadHttpDuration.add(response.timings.duration, { name });
  loadHttp5xxRate.add(response.status >= 500, { name });
  check(response, {
    [`${name} returned a 2xx response`]: (result) =>
      result.status >= 200 && result.status < 300,
  });
  return response;
}

function jsonResponse(response, action) {
  try {
    return response.json();
  } catch (error) {
    fail(`${action} returned invalid JSON: ${error}`);
  }
}

function setupRequest(method, path, body, user, organizationId, name, expectedStatuses) {
  const response = http.request(
    method,
    `${BASE_URL}${path}`,
    body === undefined ? null : JSON.stringify(body),
    {
      headers: {
        ...JSON_HEADERS,
        ...(user ? { Authorization: `Bearer ${user.accessToken}` } : {}),
        ...(organizationId ? { 'X-Organization-Id': organizationId } : {}),
      },
      timeout: '30s',
      tags: { phase: 'setup', name },
    },
  );
  if (!expectedStatuses.includes(response.status)) {
    fail(`${name} failed with HTTP ${response.status}: ${response.body}`);
  }
  return jsonResponse(response, name);
}

export function setup() {
  const runId = `${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  const password = `${PASSWORD_PREFIX}${runId}!`;
  const users = [];

  for (let index = 0; index < USER_COUNT; index += 1) {
    const ci = `K6${runId.replace(/[^a-z0-9]/gi, '').slice(-20)}${String(index).padStart(3, '0')}`;
    setupRequest(
      'POST',
      '/api/v1/auth/register',
      { ci, nombreCompleto: `k6 load user ${index}`, password },
      null,
      null,
      'register-user',
      [201],
    );
    const tokens = setupRequest(
      'POST',
      '/api/v1/auth/login',
      { ci, password },
      null,
      null,
      'login-user',
      [200],
    );
    users.push({
      index,
      ci,
      accessToken: tokens.accessToken,
      organizationId: null,
      memberId: null,
      voteKey: `k6-${runId}-${index}-vote`,
    });
  }

  const organizations = [];
  for (let index = 0; index < ORGANIZATION_COUNT; index += 1) {
    const owner = users[index];
    const organization = setupRequest(
      'POST',
      '/api/v1/organizations',
      {
        nombre: `k6 load organization ${runId}-${index}`,
        sigla: `K6${runId.slice(-6)}${String(index).padStart(2, '0')}`,
        tipo: 'ASOCIACION',
        departamento: 'La Paz',
        municipio: 'La Paz',
        personeriaUrl: 'https://example.test/personeria.pdf',
        estatutoUrl: 'https://example.test/estatuto.pdf',
        reglamentoUrl: 'https://example.test/reglamento.pdf',
      },
      owner,
      null,
      'create-organization',
      [201],
    );
    organizations.push({ id: organization.id, ownerIndex: index });
  }

  for (const organization of organizations) {
    const owner = users[organization.ownerIndex];
    const statsResponse = http.get(
      `${BASE_URL}/api/v1/organizations/${organization.id}/stats`,
      {
        headers: {
          Authorization: `Bearer ${owner.accessToken}`,
          'X-Organization-Id': organization.id,
        },
        timeout: '30s',
        tags: { phase: 'setup', name: 'stats-view-preflight' },
      },
    );
    if (statsResponse.status !== 200) {
      fail(
        `Stats preflight failed for ${organization.id} with HTTP ${statsResponse.status}. ` +
          'Ensure mat_view_org_stats exists and has been refreshed before the load stage.',
      );
    }
  }

  for (let organizationIndex = 0; organizationIndex < organizations.length; organizationIndex += 1) {
    const organization = organizations[organizationIndex];
    const owner = users[organization.ownerIndex];
    const membersResponse = setupRequest(
      'GET',
      `/api/v1/organizations/${organization.id}/members?limit=100`,
      undefined,
      owner,
      organization.id,
      'list-organization-members',
      [200],
    );
    const ownerMember = membersResponse.items.find((member) => member.ci === owner.ci);
    if (!ownerMember) fail(`Could not find owner membership for ${organization.id}`);
    owner.organizationId = organization.id;
    owner.memberId = ownerMember.id;

    const memberIndices = [organizationIndex];
    for (let memberIndex = 0; memberIndex < 9; memberIndex += 1) {
      memberIndices.push(10 + organizationIndex * 9 + memberIndex);
    }
    for (const userIndex of memberIndices) {
      const user = users[userIndex];
      if (userIndex !== organizationIndex) {
        const member = setupRequest(
          'POST',
          `/api/v1/organizations/${organization.id}/members`,
          {
            ci: user.ci,
            nivelId: ownerMember.nivelId,
            rol: 'MIEMBRO',
            audioConsentimientoUrl: 'https://example.test/audio-consent',
          },
          owner,
          organization.id,
          'create-organization-member',
          [201],
        );
        user.memberId = member.id;
      }
      user.organizationId = organization.id;
    }

    const newsResponse = setupRequest(
      'POST',
      `/api/v1/organizations/${organization.id}/news`,
      {
        tipo: 'COMUNICADO',
        titulo: `k6 load news ${runId}-${organizationIndex}`,
        contenido: 'Synthetic content used only by the local k6 load test.',
        categoria: 'Institucional',
        urgente: false,
      },
      owner,
      organization.id,
      'create-news',
      [201],
    );
    organization.newsId = newsResponse.noticia.id;

    const election = setupRequest(
      'POST',
      `/api/v1/organizations/${organization.id}/elections`,
      { nombre: `k6 load election ${runId}-${organizationIndex}` },
      owner,
      organization.id,
      'create-election',
      [201],
    );
    organization.electionId = election.id;
    setupRequest(
      'POST',
      `/api/v1/elections/${election.id}/convocation`,
      { titulo: 'k6 candidates', candidatos: ['k6-candidate'] },
      owner,
      organization.id,
      'create-convocation',
      [201],
    );
    const table = setupRequest(
      'POST',
      `/api/v1/elections/${election.id}/tables`,
      { nombre: 'k6 table' },
      owner,
      organization.id,
      'open-election-table',
      [201],
    );
    organization.mesaId = table.id;
    organization.candidatoId = 'k6-candidate';

    for (const userIndex of memberIndices) {
      const user = users[userIndex];
      user.newsId = organization.newsId;
      user.electionId = organization.electionId;
      user.mesaId = organization.mesaId;
      user.candidatoId = organization.candidatoId;
    }
  }

  return {
    loadStartedAt: Date.now(),
    users,
  };
}

function currentUser(data) {
  return data.users[(__VU - 1) % data.users.length];
}

export function read(data) {
  const user = currentUser(data);
  const selection = Math.floor(Math.random() * 3);
  if (selection === 0) {
    workloadRequest(
      'GET',
      `/api/v1/news?limit=20&organizacionId=${user.organizationId}`,
      undefined,
      user,
      'GET /api/v1/news',
    );
  } else if (selection === 1) {
    workloadRequest(
      'GET',
      `/api/v1/organizations/${user.organizationId}/stats`,
      undefined,
      user,
      'GET /api/v1/organizations/:id/stats',
    );
  } else {
    workloadRequest(
      'GET',
      `/api/v1/news/${user.newsId}`,
      undefined,
      user,
      'GET /api/v1/news/:id',
    );
  }
  sleep(1);
}

export function write(data) {
  const user = currentUser(data);
  if (Math.random() < 0.5) {
    workloadRequest(
      'POST',
      `/api/v1/news/${user.newsId}/reaction`,
      { tipo: Math.random() < 0.5 ? '👍' : '❤️' },
      user,
      'POST /api/v1/news/:id/reaction',
    );
  } else {
    workloadRequest(
      'POST',
      '/api/v1/news/read-batch',
      { noticiaIds: [user.newsId] },
      user,
      'POST /api/v1/news/read-batch',
    );
  }
  sleep(1);
}

export function critical(data) {
  if (__ITER === 0) sleep(((__VU - 1) % 3) * 0.7);
  const user = currentUser(data);
  workloadRequest(
    'POST',
    `/api/v1/elections/${user.electionId}/votes`,
    { mesaId: user.mesaId, candidatoId: user.candidatoId },
    user,
    'POST /api/v1/elections/:id/votes',
    { 'Idempotency-Key': user.voteKey },
  );
  sleep(1);
}

function prometheusRange(query, start, end, metricName) {
  const url =
    `${PROMETHEUS_URL}/api/v1/query_range?query=${encodeURIComponent(query)}` +
    `&start=${start}&end=${end}&step=15s`;
  const response = http.get(url, {
    timeout: '30s',
    tags: { phase: 'verification', name: `prometheus-${metricName}` },
  });
  if (response.status !== 200) {
    fail(`Prometheus query for ${metricName} failed with HTTP ${response.status}`);
  }

  let payload;
  try {
    payload = response.json();
  } catch (error) {
    fail(`Prometheus returned invalid JSON for ${metricName}: ${error}`);
  }
  if (payload.status !== 'success') {
    fail(`Prometheus query for ${metricName} did not succeed`);
  }

  const values = [];
  for (const series of payload.data.result) {
    for (const sample of series.values) {
      const value = Number(sample[1]);
      if (Number.isFinite(value)) values.push(value);
    }
  }
  if (values.length === 0) fail(`Prometheus returned no samples for ${metricName}`);
  return values;
}

export function teardown(data) {
  const start = Math.floor((data.loadStartedAt + 2 * 60_000) / 1000);
  const end = Math.floor((data.loadStartedAt + 12 * 60_000) / 1000);
  const cpu = prometheusRange(
    'sum by (instance) (rate(process_cpu_user_seconds_total{job="siso-api"}[1m]) + rate(process_cpu_system_seconds_total{job="siso-api"}[1m])) * 100',
    start,
    end,
    'backend-cpu',
  );
  const connections = prometheusRange(
    'sum(db_connections_active{job="siso-api"})',
    start,
    end,
    'db-connections',
  );
  const cacheHits = prometheusRange(
    'redis_cache_hit_ratio{job="siso-api"}',
    start,
    end,
    'redis-cache-hit-ratio',
  );

  backendCpuPercent.add(Math.max(...cpu));
  dbConnectionsActive.add(Math.max(...connections));
  redisCacheHitRatio.add(Math.min(...cacheHits));
}

function display(value, digits, suffix) {
  return Number.isFinite(value) ? `${value.toFixed(digits)}${suffix}` : 'not measured';
}

export function handleSummary(data) {
  const metrics = data.metrics;
  const latency = metrics.load_http_req_duration
    ? metrics.load_http_req_duration.values
    : {};
  const failed = metrics['http_req_failed{phase:load}']
    ? metrics['http_req_failed{phase:load}'].values.rate
    : NaN;
  const errorRate = metrics.load_http_5xx_rate
    ? metrics.load_http_5xx_rate.values.rate
    : NaN;
  const cpu = metrics.backend_cpu_percent ? metrics.backend_cpu_percent.values.max : NaN;
  const db = metrics.db_connections_active ? metrics.db_connections_active.values.max : NaN;
  const cache = metrics.redis_cache_hit_ratio ? metrics.redis_cache_hit_ratio.values.min : NaN;
  const rows = [
    ['Load p95 latency', display(latency['p(95)'], 2, ' ms')],
    ['HTTP failed rate', display(failed * 100, 3, '%')],
    ['HTTP 5xx rate', display(errorRate * 100, 3, '%')],
    ['Backend CPU max per app process', display(cpu, 2, '% of one core')],
    ['Active database connections max', display(db, 0, '')],
    ['Redis cache hit ratio min', display(cache * 100, 2, '%')],
  ];
  const tableRows = rows
    .map(([label, value]) => `<tr><th>${label}</th><td>${value}</td></tr>`)
    .join('');
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>SISO k6 load test</title>
<style>body{font:16px system-ui,sans-serif;max-width:900px;margin:3rem auto;padding:0 1rem;color:#18212b}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccd3da;padding:.7rem;text-align:left}th{width:55%;background:#f3f6f8}</style></head>
<body><h1>SISO k6 load test</h1>
<p>Measured workload: weighted read/write/critical scenarios at up to 5,000 VUs.</p>
<table><tbody>${tableRows}</tbody></table>
<p>Resource metrics are sampled from Prometheus during the ten-minute 5,000-VU plateau, after the two-minute ramp-up.</p>
</body></html>`;

  return {
    'load-test/report.html': html,
    stdout: JSON.stringify({ rows }, null, 2),
  };
}
