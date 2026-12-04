// k6 load test for README §18 "Load test: 200 concurrent users on slot grid, 20 concurrent holds
// on one court". Run against a STAGING project only (never production):
//
//   k6 run -e SUPABASE_URL=https://xyz.supabase.co -e ANON_KEY=... \
//          -e SPORT_ID=<badminton id> -e COURT_ID=<court id> -e DATE=2026-11-02 \
//          -e USER_TOKENS=<jwt1,jwt2,...20 test-customer access tokens> scripts/load/slot-grid.k6.js
//
// Pass criteria: p95 grid < 800 ms, no 5xx, and exactly one hold succeeds per contested slot.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

const url = __ENV.SUPABASE_URL;
const anonKey = __ENV.ANON_KEY;
const tokens = (__ENV.USER_TOKENS || '').split(',').filter(Boolean);
const holdsWon = new Counter('holds_won');

export const options = {
  scenarios: {
    grid: {
      executor: 'constant-vus',
      exec: 'grid',
      vus: 200,
      duration: '2m',
    },
    contested_hold: {
      executor: 'per-vu-iterations',
      exec: 'hold',
      vus: Math.max(tokens.length, 1),
      iterations: 1,
      startTime: '30s',
    },
  },
  thresholds: {
    'http_req_duration{scenario:grid}': ['p(95)<800'],
    'http_req_failed{scenario:grid}': ['rate<0.01'],
    holds_won: ['count==1'],
  },
};

const headers = (token) => ({
  'Content-Type': 'application/json',
  apikey: anonKey,
  Authorization: `Bearer ${token || anonKey}`,
});

export function grid() {
  const res = http.post(
    `${url}/rest/v1/rpc/get_availability`,
    JSON.stringify({ _sport_id: __ENV.SPORT_ID, _date: __ENV.DATE }),
    { headers: headers() },
  );
  check(res, { 'grid 200': (r) => r.status === 200 });
}

// Every test customer races for the same 10:00 slot; the database must accept exactly one.
export function hold() {
  const token = tokens[(__VU - 1) % tokens.length];
  const res = http.post(
    `${url}/rest/v1/rpc/hold_booking`,
    JSON.stringify({
      _resource_id: __ENV.COURT_ID,
      _starts_at: `${__ENV.DATE}T10:00:00+05:30`,
      _ends_at: `${__ENV.DATE}T11:00:00+05:30`,
    }),
    { headers: headers(token) },
  );
  if (res.status === 200) holdsWon.add(1);
  check(res, {
    'hold accepted or slot_unavailable': (r) =>
      r.status === 200 || (r.status === 400 && String(r.body).includes('slot_unavailable')),
  });
}
