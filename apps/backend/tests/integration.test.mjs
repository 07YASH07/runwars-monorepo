/**
 * StrideClash backend integration tests.
 *
 * Starts the compiled backend (dist/server.js) against an ISOLATED database and
 * exercises auth, authorization, social, runs and Socket.IO end to end.
 *
 *   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/strideclash_test \
 *     node --test apps/backend/tests/integration.test.mjs
 *
 * Safety: refuses to run unless the database host is localhost/127.0.0.1, and
 * uses a throwaway LOCAL_DB_DIR so the repo's data/local-db.json is untouched.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const { io: ioClient } = require('socket.io-client');

const here = path.dirname(fileURLToPath(import.meta.url));
const DB_URL = process.env.TEST_DATABASE_URL || '';
if (!/^postgres(ql)?:\/\/[^@]+@(localhost|127\.0\.0\.1)(:\d+)?\//.test(DB_URL)) {
  throw new Error('TEST_DATABASE_URL must point at a localhost database. Refusing to run against anything else.');
}

const PORT = 3999 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'integration-test-secret-' + 'x'.repeat(32);
const ADMIN_KEY = 'integration-admin-key-0123456789';
const BUCKET = 'runwars-355df.firebasestorage.app';
const tmpStore = fs.mkdtempSync(path.join(os.tmpdir(), 'strideclash-test-'));
let server;
let serverLog = '';

async function api(method, url, { token, body, headers } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}

const uniq = () => Math.random().toString(36).slice(2, 8);
const storageUrl = (kind, uid, file = 'a.jpg') =>
  `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(`${kind}-images/${uid}/${file}`)}?alt=media&token=t`;

// Random arena per test run so leftover territories from earlier runs never overlap.
const BASE_LAT = -60 + Math.random() * 120;
const BASE_LNG = -170 + Math.random() * 340;
function route(n = 12, startTs = Date.now() - 600000, stepSec = 10) {
  // ~25 m per step around a small loop at running pace.
  return Array.from({ length: n }, (_, i) => ({
    latitude: BASE_LAT + Math.sin(i / n * 2 * Math.PI) * 0.0005,
    longitude: BASE_LNG + Math.cos(i / n * 2 * Math.PI) * 0.0005,
    timestamp: startTs + i * stepSec * 1000,
  }));
}

before(async () => {
  const entry = path.join(here, '..', 'dist', 'server.js');
  assert.ok(fs.existsSync(entry), 'Build the backend first (npm run build:backend).');
  server = spawn(process.execPath, [entry], {
    cwd: tmpStore, // no .env here, so dotenv loads nothing from the repo
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      PORT: String(PORT), DATABASE_URL: DB_URL, JWT_SECRET, ADMIN_SECRET_KEY: ADMIN_KEY,
      LOCAL_DB_DIR: tmpStore, FIREBASE_STORAGE_BUCKET: BUCKET,
      EXPO_PUSH_DISABLED: '1', // campaigns count push targets but never contact Expo in tests
      CORS_ORIGINS: 'https://web.test.example', // Phase 9: strict browser allow-list
    },
  });
  server.stdout.on('data', d => { serverLog += d; });
  server.stderr.on('data', d => { serverLog += d; });
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + '/health');
      if (r.status === 200) return;
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('Backend did not become healthy:\n' + serverLog.slice(-2000));
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise(r => server.once('exit', r));
    server.kill();
    await exited;
  }
  // Windows may hold the directory briefly after exit; retry, then give up quietly.
  try { fs.rmSync(tmpStore, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
});

// ─── Auth lifecycle ───────────────────────────────────────────────────────────

const alice = { email: `alice_${uniq()}@test.local`, password: 'pass1234', displayName: 'Alice Test' };
const bob = { email: `bob_${uniq()}@test.local`, password: 'pass5678', displayName: 'Bob Test' };
let A, B; // { token, id }

test('signup creates accounts and returns a token', async () => {
  for (const [who, creds] of [['A', alice], ['B', bob]]) {
    const r = await api('POST', '/api/auth/register', { body: creds });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(r.body.token && r.body.user.id);
    if (who === 'A') A = { token: r.body.token, id: r.body.user.id }; else B = { token: r.body.token, id: r.body.user.id };
  }
});

test('duplicate signup is rejected', async () => {
  const r = await api('POST', '/api/auth/register', { body: alice });
  assert.equal(r.status, 409);
});

test('signup validates input', async () => {
  assert.equal((await api('POST', '/api/auth/register', { body: { email: 'nope', password: 'pass1234', displayName: 'X Y' } })).status, 400);
  assert.equal((await api('POST', '/api/auth/register', { body: { email: `s_${uniq()}@t.local`, password: '123', displayName: 'Short Pw' } })).status, 400);
});

test('login works with correct password, fails otherwise', async () => {
  const ok = await api('POST', '/api/auth/login', { body: { email: alice.email.toUpperCase(), password: alice.password } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.id, A.id);
  const bad = await api('POST', '/api/auth/login', { body: { email: alice.email, password: 'wrong' } });
  assert.equal(bad.status, 401);
});

test('login never auto-creates accounts for unknown emails', async () => {
  const r = await api('POST', '/api/auth/login', { body: { email: `ghost_${uniq()}@test.local`, password: 'whatever1' } });
  assert.equal(r.status, 401);
});

test('/api/auth/me validates the session token', async () => {
  assert.equal((await api('GET', '/api/auth/me', { token: A.token })).body.user.id, A.id);
  assert.equal((await api('GET', '/api/auth/me')).status, 401);
});

// ─── Token security ───────────────────────────────────────────────────────────

test('missing, garbage, forged and expired tokens are rejected (401)', async () => {
  const body = { content: 'hello' };
  const missing = await api('POST', '/api/posts', { body });
  assert.equal(missing.status, 401);
  assert.equal(missing.body.code, 'TOKEN_MISSING');

  assert.equal((await api('POST', '/api/posts', { body, token: 'garbage.token.value' })).body.code, 'TOKEN_INVALID');

  const forged = jwt.sign({ sub: A.id }, 'super_secret_runwars_key_123', { expiresIn: '1h' }); // old public default
  assert.equal((await api('POST', '/api/posts', { body, token: forged })).status, 401);

  const none = jwt.sign({ sub: A.id }, '', { algorithm: 'none' });
  assert.equal((await api('POST', '/api/posts', { body, token: none })).status, 401);

  const expired = jwt.sign({ sub: A.id, exp: Math.floor(Date.now() / 1000) - 60 }, JWT_SECRET);
  const e = await api('POST', '/api/posts', { body, token: expired });
  assert.equal(e.status, 401);
  assert.equal(e.body.code, 'TOKEN_EXPIRED');
});

test('impersonation via body userId is refused (403)', async () => {
  const r = await api('POST', '/api/posts', { token: A.token, body: { userId: B.id, content: 'I am Bob' } });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'IDENTITY_MISMATCH');
});

test('every protected write endpoint rejects anonymous requests', async () => {
  const writes = [
    ['POST', '/api/posts'], ['DELETE', '/api/posts/1'], ['POST', '/api/posts/1/like'],
    ['POST', '/api/posts/1/comments'], ['DELETE', '/api/comments/1'],
    ['POST', '/api/followers/follow'], ['POST', '/api/followers/unfollow'],
    ['POST', '/api/profile/update'], ['POST', '/profile/update'], ['POST', '/api/users/push-token'],
    ['POST', '/api/shop/unlock-color'], ['POST', '/api/shop/check-milestones'],
    ['POST', '/api/shop/unlock-avatar'], ['POST', '/api/shop/set-avatar'],
    ['POST', '/api/territory/boost'], ['POST', '/api/runs'], ['POST', '/api/auth/firebase-token'],
  ];
  for (const [m, u] of writes) {
    const r = await api(m, u, { body: { userId: A.id } });
    assert.equal(r.status, 401, `${m} ${u} returned ${r.status}`);
  }
});

test('admin API: the old shared admin key is no longer accepted', async () => {
  // ADMIN_SECRET_KEY is still set in this server's environment, and must be ignored.
  assert.equal((await api('GET', '/api/admin/stats', { headers: { 'x-admin-token': 'default_admin_secret_key_change_me' } })).status, 401);
  assert.equal((await api('GET', '/api/admin/stats', { headers: { 'x-admin-token': ADMIN_KEY } })).status, 401);
  assert.equal((await api('GET', '/api/admin/stats')).status, 401);
});

// ─── Social ───────────────────────────────────────────────────────────────────

let postId, commentId;

test('profile edit + own image URLs accepted, foreign/external URLs rejected', async () => {
  const ok = await api('POST', '/api/profile/update', { token: A.token, body: {
    displayName: 'Alice Runner', bio: 'Loves hills', avatarUrl: storageUrl('avatar', A.id), coverImageUrl: storageUrl('cover', A.id) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const p = await api('GET', `/api/profile/${A.id}`);
  assert.equal(p.body.user.display_name, 'Alice Runner');
  assert.equal(p.body.user.bio, 'Loves hills');
  assert.equal(p.body.user.avatar_url, storageUrl('avatar', A.id));
  assert.equal(p.body.user.cover_image_url, storageUrl('cover', A.id));

  assert.equal((await api('POST', '/api/profile/update', { token: A.token, body: { avatarUrl: storageUrl('avatar', B.id) } })).status, 400);
  assert.equal((await api('POST', '/api/profile/update', { token: A.token, body: { avatarUrl: 'https://evil.example/x.jpg' } })).status, 400);

  // Clearing works.
  assert.equal((await api('POST', '/api/profile/update', { token: A.token, body: { coverImageUrl: '' } })).status, 200);
  assert.equal((await api('GET', `/api/profile/${A.id}`)).body.user.cover_image_url, '');
});

test('create post (text + own image), reject foreign image', async () => {
  const r = await api('POST', '/api/posts', { token: A.token, body: { content: 'First post!', imageUrl: storageUrl('post', A.id) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  postId = r.body.id;
  assert.equal(r.body.user_id, A.id);
  assert.equal((await api('POST', '/api/posts', { token: A.token, body: { content: 'x', imageUrl: storageUrl('post', B.id) } })).status, 400);
  assert.equal((await api('POST', '/api/posts', { token: A.token, body: { content: '' } })).status, 400);
});

test('feed shows the post with like state per viewer', async () => {
  const feed = await api('GET', '/api/feed', { token: B.token });
  const post = feed.body.find(p => String(p.id) === String(postId));
  assert.ok(post, 'post in feed');
  assert.equal(post.is_liked, false);
});

test('like / unlike toggles and counts', async () => {
  const l1 = await api('POST', `/api/posts/${postId}/like`, { token: B.token });
  assert.deepEqual([l1.status, l1.body.liked, l1.body.likesCount], [200, true, 1]);
  const feed = await api('GET', '/api/feed', { token: B.token });
  assert.equal(feed.body.find(p => String(p.id) === String(postId)).is_liked, true);
  const l2 = await api('POST', `/api/posts/${postId}/like`, { token: B.token });
  assert.deepEqual([l2.body.liked, l2.body.likesCount], [false, 0]);
  assert.equal((await api('POST', '/api/posts/999999/like', { token: B.token })).status, 404);
});

test('comment, and only author or post owner may delete it', async () => {
  const c = await api('POST', `/api/posts/${postId}/comments`, { token: B.token, body: { content: 'Nice one' } });
  assert.equal(c.status, 201);
  commentId = c.body.id;
  const list = await api('GET', `/api/posts/${postId}/comments`);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].user_id, B.id);

  // A third user cannot delete it.
  const C = await api('POST', '/api/auth/register', { body: { email: `c_${uniq()}@test.local`, password: 'pass9999', displayName: 'Carol Test' } });
  assert.equal((await api('DELETE', `/api/comments/${commentId}`, { token: C.body.token })).status, 403);
  // Post owner can.
  assert.equal((await api('DELETE', `/api/comments/${commentId}`, { token: A.token })).status, 200);
  assert.equal((await api('GET', `/api/posts/${postId}/comments`)).body.length, 0);
});

test('follow / unfollow and lists', async () => {
  assert.equal((await api('POST', '/api/followers/follow', { token: B.token, body: { followingId: A.id } })).status, 200);
  assert.equal((await api('POST', '/api/followers/follow', { token: B.token, body: { followingId: B.id } })).status, 400);
  assert.equal((await api('POST', '/api/followers/follow', { token: B.token, body: { followingId: 'nobody' } })).status, 404);
  let lists = await api('GET', `/api/followers/${A.id}`);
  assert.deepEqual(lists.body.followers.map(u => u.id), [B.id]);
  lists = await api('GET', `/api/followers/${B.id}`);
  assert.deepEqual(lists.body.following.map(u => u.id), [A.id]);
  const prof = await api('GET', `/api/profile/${A.id}`);
  assert.equal(prof.body.followers.length, 1);
  assert.equal((await api('POST', '/api/followers/unfollow', { token: B.token, body: { followingId: A.id } })).status, 200);
  assert.equal((await api('GET', `/api/followers/${A.id}`)).body.followers.length, 0);
});

test('user search finds by display name', async () => {
  const r = await api('GET', '/api/users/search?q=Alice%20Run');
  assert.ok(r.body.some(u => u.id === A.id));
});

test('only the owner can delete a post; delete removes likes/comments', async () => {
  await api('POST', `/api/posts/${postId}/like`, { token: B.token });
  await api('POST', `/api/posts/${postId}/comments`, { token: B.token, body: { content: 'again' } });
  assert.equal((await api('DELETE', `/api/posts/${postId}`, { token: B.token })).status, 403);
  assert.equal((await api('DELETE', `/api/posts/${postId}`, { token: A.token })).status, 200);
  assert.equal((await api('DELETE', `/api/posts/${postId}`, { token: A.token })).status, 404);
});

// ─── Runs, territory, achievements ────────────────────────────────────────────

test('run submit: server recomputes distance, is idempotent, claims territory', async () => {
  const pts = route(12);
  const r1 = await api('POST', '/api/runs', { token: A.token, body: { routePoints: pts, distanceMeters: 999999, activityType: 'run', claim: { color: '#22C55E' } } });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  assert.ok(r1.body.distanceMeters > 100 && r1.body.distanceMeters < 500, 'server-computed distance, not client value');
  assert.equal(r1.body.claim, 'claimed');
  assert.ok(r1.body.claimArea > 0, 'server computes the claimed area');
  assert.equal(r1.body.durationSeconds, 110);
  const r2 = await api('POST', '/api/runs', { token: A.token, body: { routePoints: pts, activityType: 'run', claim: {} } });
  assert.equal(r2.body.duplicate, true);
  assert.equal(r2.body.runId, r1.body.runId);

  const runs = await api('GET', `/runs/${A.id}`);
  assert.equal(runs.body.length, 1);
  assert.equal(runs.body[0].duration_seconds, 110);
  assert.ok(runs.body[0].pace_seconds_per_km > 0);
  assert.equal(runs.body[0].route_points, undefined, 'history never includes GPS routes');
});

test('speed cheat is rejected for walk', async () => {
  const fast = route(12, Date.now() - 100000, 1); // ~9 m/s = 32 km/h walking
  const r = await api('POST', '/api/runs', { token: A.token, body: { routePoints: fast, activityType: 'walk', claim: {} } });
  assert.equal(r.status, 201);
  assert.equal(r.body.claim, 'rejected');
});

test('run route is private to its owner', async () => {
  const runs = await api('GET', `/runs/${A.id}`);
  const id = runs.body[0].id;
  const own = await api('GET', `/runs/details/${id}`, { token: A.token });
  assert.ok(own.body.route_points.length > 0);
  const other = await api('GET', `/runs/details/${id}`, { token: B.token });
  assert.equal(other.body.route_points.length, 0);
  const anon = await api('GET', `/runs/details/${id}`);
  assert.equal(anon.body.route_points.length, 0);
});

test('achievements come from persisted data', async () => {
  const r = await api('GET', `/api/profile/${A.id}/achievements`);
  const byId = Object.fromEntries(r.body.map(a => [a.id, a]));
  assert.equal(byId.first_run.earned, true);
  assert.equal(byId.first_zone.earned, true);
  assert.equal(byId.km_100.earned, false);
  const rb = await api('GET', `/api/profile/${B.id}/achievements`);
  assert.equal(rb.body.find(a => a.id === 'first_run').earned, false);
});

test('territory shows on map and leaderboard', async () => {
  const t = await api('GET', '/territories');
  assert.ok(t.body.some(x => x.userId === A.id));
  const lb = await api('GET', '/leaderboard');
  assert.equal(lb.status, 200);
});

test('friends leaderboard: requires login, returns self + followed runners only', async () => {
  assert.equal((await api('GET', '/leaderboard?scope=friends')).status, 401);
  await api('POST', '/api/followers/follow', { token: B.token, body: { followingId: A.id } });
  const r = await api('GET', '/leaderboard?scope=friends&metric=distance', { token: B.token });
  assert.equal(r.status, 200);
  const ids = r.body.map(x => x.id).sort();
  assert.deepEqual(ids, [A.id, B.id].sort());
  await api('POST', '/api/followers/unfollow', { token: B.token, body: { followingId: A.id } });
});

// ─── Socket.IO ────────────────────────────────────────────────────────────────

function connect(token) {
  return new Promise((resolve, reject) => {
    const s = ioClient(BASE, { transports: ['websocket'], auth: token ? { token } : undefined, reconnection: false, timeout: 5000 });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}

test('socket: spectators cannot write; authenticated identity cannot be spoofed', async () => {
  const anon = await connect();
  const authErr = new Promise(r => anon.once('auth:error', r));
  anon.emit('playerJoin', { userId: A.id, displayName: 'spoof', characterType: 'scout', color: '#fff' });
  assert.equal((await authErr).code, 'TOKEN_MISSING');
  anon.close();

  const sb = await connect(B.token);
  const update = new Promise(r => sb.on('livePlayersUpdate', list => { if (list.length) r(list); }));
  sb.emit('playerJoin', { userId: A.id, displayName: 'Bob pretending', characterType: 'scout', color: '#123456' });
  const list = await update;
  assert.ok(list.some(p => p.userId === B.id), 'joined as the token identity');
  assert.ok(!list.some(p => p.userId === A.id), 'could not join as Alice');
  sb.close();
});

test('firebase-token reports missing server credentials clearly', async () => {
  const r = await api('POST', '/api/auth/firebase-token', { token: A.token });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'FIREBASE_ADMIN_NOT_CONFIGURED');
});

test('google exchange rejects an invalid Firebase ID token', async () => {
  const r = await api('POST', '/api/auth/google', { body: { idToken: 'not-a-real-token' } });
  assert.equal(r.status, 401);
});

test('public stats: real database counts, cached, no auth needed', async () => {
  const { Client } = require('pg');
  const db = new Client({ connectionString: DB_URL });
  await db.connect();
  let expected;
  try {
    const { rows } = await db.query(`SELECT
      (SELECT COUNT(*) FROM users)::int AS players,
      (SELECT COUNT(*) FROM runs)::int AS runs,
      (SELECT COUNT(*) FROM territories)::int AS territories,
      (SELECT COUNT(*) FROM posts)::int AS posts`);
    expected = rows[0];
  } finally {
    await db.end();
  }
  const res = await fetch(BASE + '/api/public/stats');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') || '', /max-age=60/);
  const s = await res.json();
  assert.equal(s.players, expected.players);
  assert.equal(s.runs, expected.runs);
  assert.equal(s.territories, expected.territories);
  assert.equal(s.posts, expected.posts);
  assert.ok(s.players >= 2 && s.runs >= 1 && s.territories >= 1, 'counts reflect data created by earlier tests');
  assert.ok(s.distanceMeters > 0 && s.territoryAreaSqm > 0);
  assert.ok(!Number.isNaN(Date.parse(s.generatedAt)));
  // Only aggregate numbers are exposed — no user records.
  assert.deepEqual(Object.keys(s).sort(), ['distanceMeters', 'generatedAt', 'players', 'posts', 'runs', 'territories', 'territoryAreaSqm']);
  // A second request within the cache window returns the same snapshot.
  const again = await api('GET', '/api/public/stats');
  assert.equal(again.body.generatedAt, s.generatedAt);
});

// ─── Player portal (/api/me/*) ───────────────────────────────────────────────

test('portal endpoints require login', async () => {
  for (const url of ['/api/me/runs', '/api/me/territories', '/api/me/rank']) {
    assert.equal((await api('GET', url)).status, 401, url);
    assert.equal((await api('GET', url, { token: 'garbage' })).status, 401, url);
  }
});

test('portal: own activity history is paginated, complete and private', async () => {
  const reg = await api('POST', '/api/auth/register', { body: { email: `carol_${uniq()}@test.local`, password: 'pass9012', displayName: 'Carol Test' } });
  const C = { token: reg.body.token, id: reg.body.user.id };
  // Five runs, far from the other tests' arena so no zone battles happen.
  for (let k = 0; k < 5; k++) {
    const pts = route(12, Date.now() - (k + 2) * 3600000).map(p => ({ ...p, latitude: p.latitude + 0.02 + k * 0.01 }));
    const r = await api('POST', '/api/runs', { token: C.token, body: { routePoints: pts, activityType: 'run', claim: { color: '#38BDF8' } } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const r = await api('GET', `/api/me/runs?limit=2${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`, { token: C.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.items.length <= 2);
    for (const it of r.body.items) {
      assert.ok(it.route_points.length > 0, 'owner sees own route');
      assert.ok(it.distance_meters > 0);
      seen.push(it.id);
    }
    cursor = r.body.nextCursor;
    pages++;
  } while (cursor && pages < 10);
  assert.equal(pages, 3);
  assert.equal(seen.length, 5);
  assert.equal(new Set(seen).size, 5, 'no duplicates across pages');

  // Alice's history never contains Carol's runs, and vice versa.
  const a = await api('GET', '/api/me/runs?limit=50', { token: A.token });
  assert.ok(a.body.items.length >= 1);
  assert.ok(!a.body.items.some(it => seen.includes(it.id)));

  const bad = await api('GET', '/api/me/runs?before=not-a-cursor', { token: C.token });
  assert.equal(bad.status, 400);
  const injection = await api('GET', `/api/me/runs?before=${encodeURIComponent("2026-01-01T00:00:00.000000Z|1;DROP TABLE runs")}`, { token: C.token });
  assert.equal(injection.status, 400);

  // Zones: only Carol's, with totals and pagination.
  const z1 = await api('GET', '/api/me/territories?limit=3', { token: C.token });
  assert.equal(z1.status, 200);
  assert.equal(z1.body.totals.zones, 5);
  assert.equal(z1.body.items.length, 3);
  assert.ok(z1.body.items.every(t => t.polygon.length > 0 && t.area_square_meters > 0));
  const z2 = await api('GET', `/api/me/territories?limit=3&before=${encodeURIComponent(z1.body.nextCursor)}`, { token: C.token });
  assert.equal(z2.body.items.length, 2);
  assert.equal(z2.body.nextCursor, null);
  const zoneIds = [...z1.body.items, ...z2.body.items].map(t => t.id);
  assert.equal(new Set(zoneIds).size, 5);
  const za = await api('GET', '/api/me/territories', { token: A.token });
  assert.ok(!za.body.items.some(t => zoneIds.includes(t.id)), 'never returns other players\' zones');

  // Rank: consistent with the leaderboard ordering.
  const rank = await api('GET', '/api/me/rank?metric=zones', { token: C.token });
  assert.equal(rank.status, 200);
  assert.equal(rank.body.value, 5);
  assert.ok(rank.body.position >= 1 && rank.body.position <= rank.body.rankedPlayers);
  const lb = await api('GET', '/leaderboard?metric=zones');
  const better = lb.body.filter(r => r.total_zones > 5).length;
  assert.equal(rank.body.position, better + 1);
});

test('portal: players with nothing recorded are unranked', async () => {
  const r = await api('GET', '/api/me/rank?metric=distance&activity=cycle', { token: B.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.position, null);
  assert.equal(r.body.value, 0);
  const weird = await api('GET', '/api/me/rank?metric=password_hash&activity=x', { token: B.token });
  assert.equal(weird.status, 200);
  assert.equal(weird.body.metric, 'territory', 'unknown metric falls back to the whitelist');
});

test('profile: an empty bio clears it; omitted fields are kept', async () => {
  const set = await api('POST', '/api/profile/update', { token: B.token, body: { bio: 'Morning runner' } });
  assert.equal(set.status, 200);
  const before = (await api('GET', `/api/profile/${B.id}`)).body.user;
  assert.equal(before.bio, 'Morning runner');
  const cleared = await api('POST', '/api/profile/update', { token: B.token, body: { bio: '' } });
  assert.equal(cleared.status, 200);
  const p = (await api('GET', `/api/profile/${B.id}`)).body.user;
  assert.equal(p.bio, '');
  assert.equal(p.display_name, before.display_name, 'name untouched');
  // Omitting bio entirely leaves it alone.
  await api('POST', '/api/profile/update', { token: B.token, body: { bio: 'Back again' } });
  await api('POST', '/api/profile/update', { token: B.token, body: { color: '#FF8C00' } });
  const q = (await api('GET', `/api/profile/${B.id}`)).body.user;
  assert.equal(q.bio, 'Back again');
  assert.equal(q.color, '#FF8C00');
});

// ─── Admin: roles, sessions, permissions, account status, audit (Phase 4) ─────

const { Client: PgClient } = require('pg');
async function sql(text, params) {
  const c = new PgClient({ connectionString: DB_URL });
  await c.connect();
  try { return (await c.query(text, params)).rows; } finally { await c.end(); }
}
const PW = 'adminpass123';
const staff = {}; // role -> { id, email, userToken, adminToken }

async function makeAccount(label, role) {
  const email = `${label}_${uniq()}@test.local`;
  const r = await api('POST', '/api/auth/register', { body: { email, password: PW, displayName: `${label} ${uniq()}` } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // Test fixture only: roles are granted directly in the throwaway database.
  if (role) await sql('UPDATE users SET admin_role = $2 WHERE id = $1', [r.body.user.id, role]);
  return { id: r.body.user.id, email, userToken: r.body.token };
}
async function adminLogin(acct, password = PW) {
  return api('POST', '/api/admin/session', { body: { email: acct.email, password } });
}
const as = (role) => ({ token: staff[role].adminToken });

test('admin: only accounts with a role and the right password get an admin session', async () => {
  for (const role of ['super_admin', 'admin', 'moderator', 'support', 'analyst']) staff[role] = await makeAccount(role, role);
  staff.player = await makeAccount('player', null);

  const wrong = await adminLogin(staff.admin, 'wrong-password');
  const notAdmin = await adminLogin(staff.player);
  const unknown = await api('POST', '/api/admin/session', { body: { email: 'nobody@test.local', password: PW } });
  for (const r of [wrong, notAdmin, unknown]) {
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'Incorrect email or password, or this account does not have admin access.', 'one generic message');
  }
  for (const role of ['super_admin', 'admin', 'moderator', 'support', 'analyst']) {
    const r = await adminLogin(staff[role]);
    assert.equal(r.status, 200, role + ' ' + JSON.stringify(r.body));
    assert.equal(r.body.admin.role, role);
    assert.ok(Date.parse(r.body.expiresAt) - Date.now() <= 30 * 60 * 1000 + 5000, 'short-lived (30 min)');
    staff[role].adminToken = r.body.token;
  }
  const me = await api('GET', '/api/admin/session', as('analyst'));
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.admin.permissions, ['dashboard.read', 'analytics.read']);
  const refreshed = await api('POST', '/api/admin/session/refresh', as('analyst'));
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.body.token);
});

test('admin: player tokens, forged tokens and admin tokens used as player tokens are rejected', async () => {
  assert.equal((await api('GET', '/api/admin/stats', { token: staff.super_admin.userToken })).status, 401, 'a Super Admin player token is not an admin session');
  const forgedWithUserKey = jwt.sign({ sub: staff.player.id, typ: 'admin', auth_time: Math.floor(Date.now() / 1000), sid: 'x' }, JWT_SECRET, { algorithm: 'HS256', expiresIn: 600, audience: 'strideclash-admin', issuer: 'strideclash' });
  assert.equal((await api('GET', '/api/admin/stats', { token: forgedWithUserKey })).status, 401, 'signed with the user key');
  const none = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url') + '.' + Buffer.from(JSON.stringify({ sub: staff.super_admin.id, typ: 'admin' })).toString('base64url') + '.';
  assert.equal((await api('GET', '/api/admin/stats', { token: none })).status, 401, 'alg=none');
  assert.equal((await api('GET', '/api/auth/me', { token: staff.super_admin.adminToken })).status, 401, 'admin token is not a player token');
  assert.equal((await api('GET', '/api/admin/stats', { token: 'garbage' })).status, 401);
});

test('admin: every role gets exactly its permissions (server-side)', async () => {
  const matrix = [
    ['GET', '/api/admin/stats', ['super_admin', 'admin', 'moderator', 'support', 'analyst']],
    ['GET', '/api/admin/analytics/timeseries', ['super_admin', 'admin', 'analyst']],
    ['GET', '/api/admin/users', ['super_admin', 'admin', 'moderator', 'support']],
    ['GET', '/api/admin/audit', ['super_admin', 'admin']],
    ['GET', '/api/admin/health-detail', ['super_admin', 'admin']],
    ['GET', '/api/admin/push-logs', ['super_admin', 'admin']],
    ['GET', '/api/admin/heatmap', ['super_admin', 'admin']],
  ];
  for (const [method, url, allowed] of matrix) {
    for (const role of ['super_admin', 'admin', 'moderator', 'support', 'analyst']) {
      const r = await api(method, url, as(role));
      const expected = allowed.includes(role) ? 200 : 403;
      assert.equal(r.status, expected, `${role} ${method} ${url} -> ${r.status}`);
    }
  }
  const reset = await api('POST', '/api/admin/reset-grid', { ...as('admin'), body: { confirm: 'RESET ALL ZONES', reason: 'try' } });
  assert.equal(reset.status, 403, 'only Super Admin may wipe zones');
  const del = await api('DELETE', `/api/admin/user/${staff.player.id}`, { ...as('admin'), body: { reason: 'try' } });
  assert.equal(del.status, 403, 'only Super Admin may delete accounts');
  const heat = await sql(`SELECT COUNT(*)::int n FROM admin_audit_log WHERE action = 'location.heatmap_view' AND actor_id = $1`, [staff.admin.id]);
  assert.equal(heat[0].n, 1, 'viewing raw GPS points is audited');
  const denied = await sql(`SELECT COUNT(*)::int n FROM admin_audit_log WHERE action = 'admin.permission_denied' AND actor_id = $1`, [staff.analyst.id]);
  assert.ok(denied[0].n >= 1, 'denied attempts are audited');
});

test('admin: emails are only visible to roles allowed to see private data', async () => {
  const bySupport = await api('GET', `/api/admin/users?q=${encodeURIComponent(staff.player.email)}`, as('support'));
  assert.equal(bySupport.status, 200);
  assert.equal(bySupport.body.items[0]?.email, staff.player.email, 'support can find by email');
  const byMod = await api('GET', `/api/admin/users?limit=50`, as('moderator'));
  assert.ok(byMod.body.items.length > 0);
  assert.ok(byMod.body.items.every(u => u.email === undefined), 'moderator never receives emails');
  const modSearch = await api('GET', `/api/admin/users?q=${encodeURIComponent(staff.player.email)}`, as('moderator'));
  assert.equal(modSearch.body.items.length, 0, 'moderator cannot search by email');
  const detail = await api('GET', `/api/admin/users/${staff.player.id}`, as('moderator'));
  assert.equal(detail.body.user.email, undefined);
  assert.equal(detail.body.user.password_hash, undefined, 'password hashes never leave the server');
});

test('admin: user list is paginated with stable cursors', async () => {
  const seen = new Set();
  let cursor = null, pages = 0;
  do {
    const r = await api('GET', `/api/admin/users?limit=3${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`, as('admin'));
    assert.equal(r.status, 200);
    for (const u of r.body.items) { assert.ok(!seen.has(u.id), 'no duplicates'); seen.add(u.id); }
    cursor = r.body.nextCursor; pages++;
  } while (cursor && pages < 50);
  const total = (await sql('SELECT COUNT(*)::int n FROM users'))[0].n;
  assert.equal(seen.size, total, 'every user exactly once');
  assert.equal((await api('GET', '/api/admin/users?before=bad', as('admin'))).status, 400);
  assert.equal((await api('GET', '/api/admin/users?role=god', as('admin'))).status, 400);
  const admins = await api('GET', '/api/admin/users?role=any&limit=50', as('admin'));
  assert.ok(admins.body.items.length >= 5 && admins.body.items.every(u => u.admin_role), 'role filter');
});

test('admin: role escalation attempts are refused', async () => {
  for (const role of ['admin', 'moderator', 'support', 'analyst']) {
    const self = await api('POST', `/api/admin/users/${staff[role].id}/role`, { ...as(role), body: { role: 'super_admin', reason: 'promote myself' } });
    assert.equal(self.status, 403, `${role} self-promotion`);
  }
  // Role fields smuggled into profile edits are ignored.
  await api('POST', '/api/admin/user/update', { ...as('support'), body: { userId: staff.support.id, displayName: 'Support Self', admin_role: 'super_admin', adminRole: 'super_admin', role: 'super_admin', reason: 'edit own name' } });
  await api('POST', '/api/profile/update', { token: staff.support.userToken, body: { admin_role: 'super_admin', role: 'super_admin', status: 'active' } });
  assert.equal((await sql('SELECT admin_role FROM users WHERE id = $1', [staff.support.id]))[0].admin_role, 'support', 'role unchanged');
  // Lower ranks cannot act on equal or higher ranks.
  const modOnAdmin = await api('POST', `/api/admin/users/${staff.admin.id}/status`, { ...as('moderator'), body: { status: 'suspended', reason: 'coup attempt' } });
  assert.equal(modOnAdmin.status, 403);
  assert.equal(modOnAdmin.body.code, 'RANK');
  const adminOnSuper = await api('POST', `/api/admin/users/${staff.super_admin.id}/status`, { ...as('admin'), body: { status: 'banned', reason: 'coup attempt' } });
  assert.equal(adminOnSuper.status, 403);
  const supportEditsAdmin = await api('POST', '/api/admin/user/update', { ...as('support'), body: { userId: staff.admin.id, displayName: 'Hacked', reason: 'rename' } });
  assert.equal(supportEditsAdmin.status, 403);
  // Nobody changes their own status or role.
  assert.equal((await api('POST', `/api/admin/users/${staff.super_admin.id}/role`, { ...as('super_admin'), body: { role: null, reason: 'step down' } })).body.code, 'SELF_ACTION');
  assert.equal((await api('POST', `/api/admin/users/${staff.admin.id}/status`, { ...as('admin'), body: { status: 'banned', reason: 'self' } })).body.code, 'SELF_ACTION');
  assert.equal((await sql('SELECT status FROM users WHERE id = $1', [staff.admin.id]))[0].status, 'active');
});

test('admin: Super Admin manages roles; removal takes effect immediately', async () => {
  const target = await makeAccount('newmod', null);
  assert.equal((await api('POST', `/api/admin/users/${target.id}/role`, { ...as('super_admin'), body: { role: 'moderator' } })).status, 400, 'reason required');
  assert.equal((await api('POST', `/api/admin/users/${target.id}/role`, { ...as('super_admin'), body: { role: 'god', reason: 'xxxxx' } })).status, 400);
  const grant = await api('POST', `/api/admin/users/${target.id}/role`, { ...as('super_admin'), body: { role: 'moderator', reason: 'Joined the moderation team' } });
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  const login = await adminLogin(target);
  assert.equal(login.status, 200);
  const tok = { token: login.body.token };
  assert.equal((await api('GET', '/api/admin/users', tok)).status, 200);
  const revoke = await api('POST', `/api/admin/users/${target.id}/role`, { ...as('super_admin'), body: { role: null, reason: 'Left the team' } });
  assert.equal(revoke.status, 200);
  const after = await api('GET', '/api/admin/users', tok);
  assert.equal(after.status, 403, 'still-valid token loses access at once');
  assert.equal(after.body.code, 'ADMIN_ACCESS_REVOKED');
  const log = await sql(`SELECT action, actor_id, reason, details FROM admin_audit_log WHERE target_id = $1 AND action LIKE 'role.%' ORDER BY id`, [target.id]);
  assert.deepEqual(log.map(l => l.action), ['role.grant', 'role.revoke']);
  assert.ok(log.every(l => l.actor_id === staff.super_admin.id && l.reason));
  assert.equal(log[0].details.after, 'moderator');
});

test('admin: suspension blocks the player everywhere; reactivation restores access', async () => {
  const p = await makeAccount('suspendme', null);
  assert.equal((await api('GET', '/api/auth/me', { token: p.userToken })).status, 200);
  assert.equal((await api('POST', `/api/admin/users/${p.id}/status`, { ...as('moderator'), body: { status: 'suspended' } })).status, 400, 'reason required');
  const sus = await api('POST', `/api/admin/users/${p.id}/status`, { ...as('moderator'), body: { status: 'suspended', reason: 'Spam posts' } });
  assert.equal(sus.status, 200, JSON.stringify(sus.body));

  const me = await api('GET', '/api/auth/me', { token: p.userToken });
  assert.equal(me.status, 403);
  assert.equal(me.body.code, 'ACCOUNT_SUSPENDED');
  assert.equal((await api('POST', '/api/posts', { token: p.userToken, body: { content: 'still here?' } })).status, 403);
  const login = await api('POST', '/api/auth/login', { body: { email: p.email, password: PW } });
  assert.equal(login.status, 403);
  assert.equal(login.body.code, 'ACCOUNT_SUSPENDED');
  const s = ioClient(BASE, { transports: ['websocket'], auth: { token: p.userToken }, reconnection: false, timeout: 5000 });
  const err = await new Promise(r => s.on('auth:error', r));
  assert.equal(err.code, 'ACCOUNT_SUSPENDED', 'live play: spectator only');
  s.close();

  assert.equal((await api('POST', `/api/admin/users/${p.id}/status`, { ...as('moderator'), body: { status: 'suspended', reason: 'dup' } })).status, 409);
  const back = await api('POST', `/api/admin/users/${p.id}/status`, { ...as('moderator'), body: { status: 'active', reason: 'Appeal accepted' } });
  assert.equal(back.status, 200);
  assert.equal((await api('GET', '/api/auth/me', { token: p.userToken })).status, 200, 'reactivated immediately (cache invalidated)');

  const log = await sql(`SELECT action, actor_id, actor_role, reason, details FROM admin_audit_log WHERE target_id = $1 ORDER BY id`, [p.id]);
  assert.deepEqual(log.map(l => l.action), ['user.suspend', 'user.reactivate']);
  assert.ok(log.every(l => l.actor_id === staff.moderator.id && l.actor_role === 'moderator'));
  assert.equal(log[0].reason, 'Spam posts');
  assert.equal(log[0].details.before, 'active');
});

test('admin: a suspended admin loses admin access and cannot sign in', async () => {
  const mod2 = await makeAccount('mod2', 'moderator');
  const tok = { token: (await adminLogin(mod2)).body.token };
  const r = await api('POST', `/api/admin/users/${mod2.id}/status`, { ...as('admin'), body: { status: 'suspended', reason: 'Investigating' } });
  assert.equal(r.status, 200);
  assert.equal((await api('GET', '/api/admin/stats', tok)).status, 403);
  assert.equal((await adminLogin(mod2)).status, 401);
  const blocked = await sql(`SELECT COUNT(*)::int n FROM admin_audit_log WHERE action = 'admin.login_blocked' AND actor_id = $1`, [mod2.id]);
  assert.equal(blocked[0].n, 1);
});

test('admin: audit log is readable by allowed roles, filterable, paginated, and append-only', async () => {
  const r = await api('GET', `/api/admin/audit?actor=${staff.moderator.id}&limit=1`, as('admin'));
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 1);
  assert.ok(r.body.nextCursor);
  const r2 = await api('GET', `/api/admin/audit?actor=${staff.moderator.id}&limit=1&before=${encodeURIComponent(r.body.nextCursor)}`, as('admin'));
  assert.notEqual(r2.body.items[0].id, r.body.items[0].id);
  const logins = await api('GET', '/api/admin/audit?action=admin.login&limit=50', as('super_admin'));
  assert.ok(logins.body.items.some(i => i.action === 'admin.login' && i.actor_id === staff.analyst.id && i.ip));
  let blocked = false;
  try { await sql(`DELETE FROM admin_audit_log WHERE actor_id = $1`, [staff.moderator.id]); } catch (e) { blocked = /append-only/.test(e.message); }
  assert.ok(blocked, 'database refuses to delete audit rows');
});

test('admin: announcement author is the signed-in admin, not the request body', async () => {
  const r = await api('POST', '/api/admin/announcements', { ...as('admin'), body: { title: 'Maintenance', body: 'Tonight 2am', createdBy: staff.super_admin.id } });
  assert.equal(r.status, 201);
  assert.equal(r.body.created_by, staff.admin.id);
  assert.equal((await api('POST', '/api/admin/announcements', { ...as('moderator'), body: { title: 't', body: 'b' } })).status, 403);
});

test('admin: deleting an account needs Super Admin, a reason, and is audited', async () => {
  const victim = await makeAccount('deleteme', null);
  assert.equal((await api('DELETE', `/api/admin/user/${victim.id}`, as('super_admin'))).status, 400, 'reason required');
  const r = await api('DELETE', `/api/admin/user/${victim.id}`, { ...as('super_admin'), body: { reason: 'Owner requested deletion' } });
  assert.equal(r.status, 200);
  assert.equal((await sql('SELECT COUNT(*)::int n FROM users WHERE id = $1', [victim.id]))[0].n, 0);
  const log = await sql(`SELECT actor_id, reason, details FROM admin_audit_log WHERE action = 'user.delete' AND target_id = $1`, [victim.id]);
  assert.equal(log.length, 1);
  assert.equal(log[0].actor_id, staff.super_admin.id);
  assert.equal(log[0].details.email, victim.email, 'record survives the account');
  const sa2 = await makeAccount('sa2', 'super_admin');
  assert.equal((await api('DELETE', `/api/admin/user/${sa2.id}`, { ...as('super_admin'), body: { reason: 'nope' } })).status, 403, 'equal rank');
});

test('admin: wiping all zones needs a typed confirmation', async () => {
  const r = await api('POST', '/api/admin/reset-grid', { ...as('super_admin'), body: { reason: 'test' } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'CONFIRMATION_REQUIRED');
  assert.ok((await sql('SELECT COUNT(*)::int n FROM territories'))[0].n > 0, 'nothing deleted');
});

test('admin: grant-super-admin script is dry-run by default and audited when applied', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = path.join(here, '..', 'scripts', 'grant-super-admin.js');
  const target = await makeAccount('owner', null);
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: DB_URL }, encoding: 'utf8' });
  assert.notEqual(run('--email', target.email, '--confirm', 'other@test.local').status, 0, 'confirm must match');
  const dry = run('--email', target.email, '--confirm', target.email);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /dry run/i);
  assert.equal((await sql('SELECT admin_role FROM users WHERE id = $1', [target.id]))[0].admin_role, null, 'dry run wrote nothing');
  const applied = run('--email', target.email, '--confirm', target.email, '--apply');
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal((await sql('SELECT admin_role FROM users WHERE id = $1', [target.id]))[0].admin_role, 'super_admin');
  const log = await sql(`SELECT actor_role FROM admin_audit_log WHERE action = 'role.grant' AND target_id = $1`, [target.id]);
  assert.equal(log.length, 1);
  assert.equal(log[0].actor_role, 'system');
  assert.notEqual(run('--email', target.email, '--confirm', target.email, '--apply').status, 0, 'refuses an existing Super Admin');
});

// ─── Admin analytics (Phase 5) ────────────────────────────────────────────────

const DAY = 86400000;
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const today = isoDay(Date.now());
const daysAgo = (n) => isoDay(Date.now() - n * DAY);
// Each call gets a unique query string so the 60 s response cache never hides fresh data in tests.
const fresh = () => `&_t=${uniq()}`;

test('analytics: every endpoint requires the right admin permission', async () => {
  const urls = ['/api/admin/analytics/overview', '/api/admin/analytics/timeseries', '/api/admin/analytics/leaderboard', '/api/admin/analytics/engagement'];
  for (const u of urls) {
    assert.equal((await api('GET', u)).status, 401, u + ' anonymous');
    assert.equal((await api('GET', u, { token: staff.super_admin.userToken })).status, 401, u + ' player token');
  }
  // Re-login: some Phase 4 tests changed sessions.
  for (const role of ['analyst', 'support', 'admin']) staff[role].adminToken = (await adminLogin(staff[role])).body.token;
  const expect = {
    '/api/admin/analytics/overview': { analyst: 200, support: 200, admin: 200 },
    '/api/admin/analytics/timeseries': { analyst: 200, support: 403, admin: 200 },
    '/api/admin/analytics/leaderboard': { analyst: 200, support: 403, admin: 200 },
    '/api/admin/analytics/engagement': { analyst: 200, support: 403, admin: 200 },
  };
  for (const [u, byRole] of Object.entries(expect)) {
    for (const [role, status] of Object.entries(byRole)) {
      assert.equal((await api('GET', u + '?x=1' + fresh(), as(role))).status, status, `${role} ${u}`);
    }
  }
  // The old fixed 7-day endpoint is gone.
  assert.equal((await api('GET', '/api/admin/analytics', as('admin'))).status, 404);
});

test('analytics: date ranges are validated', async () => {
  for (const q of ['from=2026-02-30', 'to=nope', `from=${today}&to=${daysAgo(3)}`, `from=2020-01-01&to=${today}`]) {
    const r = await api('GET', `/api/admin/analytics/overview?${q}`, as('admin'));
    assert.equal(r.status, 400, q);
  }
  const ok = await api('GET', `/api/admin/analytics/overview?from=${daysAgo(6)}&to=${today}`, as('admin'));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.range.days, 7);
});

test('analytics: overview matches the database exactly', async () => {
  const from = daysAgo(29), to = today;
  const fromTs = from + 'T00:00:00Z', toTs = new Date(Date.parse(to + 'T00:00:00Z') + DAY).toISOString();
  const r = await api('GET', `/api/admin/analytics/overview?from=${from}&to=${to}${fresh()}`, as('analyst'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [db] = await sql(`SELECT
      (SELECT COUNT(*) FROM users)::int AS players,
      (SELECT COUNT(*) FROM runs)::int AS activities,
      (SELECT COUNT(*) FROM territories)::int AS zones_held,
      (SELECT COUNT(*) FROM posts)::int AS posts,
      (SELECT COUNT(*) FROM likes)::int AS likes,
      (SELECT COUNT(*) FROM comments)::int AS comments,
      (SELECT COUNT(*) FROM users WHERE created_at >= $1 AND created_at < $2)::int AS new_players,
      (SELECT COUNT(*) FROM runs WHERE created_at >= $1 AND created_at < $2)::int AS r_activities,
      (SELECT COALESCE(SUM(distance_meters),0) FROM runs WHERE created_at >= $1 AND created_at < $2)::float AS r_distance,
      (SELECT COUNT(*) FROM territories WHERE claimed_at >= $1 AND claimed_at < $2)::int AS r_zones`, [fromTs, toTs]);
  const t = r.body.totals;
  for (const k of ['players', 'activities', 'zones_held', 'posts', 'likes', 'comments']) assert.equal(t[k], db[k], 'totals.' + k);
  assert.equal(r.body.inRange.new_players, db.new_players);
  assert.equal(r.body.inRange.activities, db.r_activities);
  assert.ok(Math.abs(r.body.inRange.distance_meters - db.r_distance) < 1e-6);
  assert.equal(r.body.inRange.zones_claimed, db.r_zones);
  assert.ok(db.r_activities > 0 && db.new_players > 0, 'earlier tests created data');
  // Activity-type breakdown adds up.
  const sumActs = r.body.byActivityType.reduce((s, x) => s + x.activities, 0);
  assert.equal(sumActs, db.r_activities);
  assert.deepEqual(r.body.byActivityType.map(x => x.activity_type), ['run', 'walk', 'cycle']);
  // DAU/WAU/MAU = distinct players with an activity, post, comment or like in the last 1/7/30 days.
  const end = toTs;
  const [act] = await sql(`WITH e AS (SELECT user_id, created_at FROM runs UNION ALL SELECT user_id, created_at FROM posts
                                      UNION ALL SELECT user_id, created_at FROM comments UNION ALL SELECT user_id, created_at FROM likes)
    SELECT COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $1::timestamptz - interval '1 day' AND created_at < $1)::int AS dau,
           COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $1::timestamptz - interval '7 days' AND created_at < $1)::int AS wau,
           COUNT(DISTINCT user_id) FILTER (WHERE created_at >= $1::timestamptz - interval '30 days' AND created_at < $1)::int AS mau FROM e`, [end]);
  assert.deepEqual({ dau: r.body.activePlayers.dau, wau: r.body.activePlayers.wau, mau: r.body.activePlayers.mau }, act);
  assert.ok(act.dau > 0);
  // Account statuses are reported (migration v6 is present here).
  assert.ok(r.body.accountStatus && r.body.accountStatus.active > 0);
});

test('analytics: date range, previous period and test-account exclusion use real rows', async () => {
  const p = await makeAccount('backdated', null);
  const mock = 'mock-user-' + uniq();
  await sql(`INSERT INTO users (id, display_name, created_at) VALUES ($1, 'Mock Tester', NOW() - interval '45 days')`, [mock]);
  // A 5 km run 45 days ago by the mock account and a 3 km run 40 days ago by a real player.
  await sql(`INSERT INTO runs (user_id, distance_meters, activity_type, created_at) VALUES ($1, 5000, 'cycle', NOW() - interval '45 days'), ($2, 3000, 'walk', NOW() - interval '40 days')`, [mock, p.id]);
  const recent = await api('GET', `/api/admin/analytics/overview?from=${daysAgo(29)}&to=${today}${fresh()}`, as('admin'));
  const old = await api('GET', `/api/admin/analytics/overview?from=${daysAgo(59)}&to=${daysAgo(30)}${fresh()}`, as('admin'));
  assert.equal(old.body.inRange.activities, 2, 'only the backdated runs fall 30–59 days ago');
  assert.equal(old.body.inRange.distance_meters, 8000);
  assert.equal(old.body.byActivityType.find(x => x.activity_type === 'cycle').activities, 1);
  assert.equal(recent.body.previous.activities, 2, 'previous 30-day period');
  const excl = await api('GET', `/api/admin/analytics/overview?from=${daysAgo(59)}&to=${daysAgo(30)}&exclude_test=1${fresh()}`, as('admin'));
  assert.equal(excl.body.inRange.activities, 1, 'mock-user run excluded');
  assert.equal(excl.body.range.excludeTest, true);
  const all = await api('GET', `/api/admin/analytics/overview?x=1${fresh()}`, as('admin'));
  const allEx = await api('GET', `/api/admin/analytics/overview?exclude_test=1${fresh()}`, as('admin'));
  const mocks = (await sql(`SELECT COUNT(*)::int n FROM users WHERE id LIKE 'mock-user-%'`))[0].n;
  assert.equal(all.body.totals.players - allEx.body.totals.players, mocks);
});

test('analytics: time series buckets add up to the overview', async () => {
  const from = daysAgo(29), to = today;
  const ov = await api('GET', `/api/admin/analytics/overview?from=${from}&to=${to}${fresh()}`, as('analyst'));
  const ts = await api('GET', `/api/admin/analytics/timeseries?from=${from}&to=${to}&interval=day${fresh()}`, as('analyst'));
  assert.equal(ts.status, 200);
  assert.equal(ts.body.points.length, 30, 'one point per day');
  assert.equal(ts.body.points[0].bucket, from);
  assert.equal(ts.body.points[29].bucket, to);
  const sum = (k) => ts.body.points.reduce((s, p) => s + p[k], 0);
  assert.equal(sum('activities'), ov.body.inRange.activities);
  assert.equal(sum('new_players'), ov.body.inRange.new_players);
  assert.equal(sum('posts'), ov.body.inRange.posts);
  assert.equal(sum('likes'), ov.body.inRange.likes);
  assert.equal(sum('runs') + sum('walks') + sum('rides'), sum('activities'));
  assert.equal(ts.body.points[29].total_players, ov.body.totals.players, 'cumulative players end at the total');
  const weekly = await api('GET', `/api/admin/analytics/timeseries?from=${from}&to=${to}&interval=week${fresh()}`, as('analyst'));
  assert.ok(weekly.body.points.length >= 5 && weekly.body.points.length <= 6);
  assert.equal(weekly.body.points.reduce((s, p) => s + p.activities, 0), ov.body.inRange.activities);
  const monthly = await api('GET', `/api/admin/analytics/timeseries?from=${daysAgo(400)}&to=${to}&interval=month${fresh()}`, as('analyst'));
  assert.ok(monthly.body.points.length >= 14 && monthly.body.points.length <= 15);
  assert.ok(monthly.body.points.every(p => p.bucket.endsWith('-01')));
  const bad = await api('GET', `/api/admin/analytics/timeseries?interval=year;DROP${fresh()}`, as('analyst'));
  assert.equal(bad.body.interval, 'day', 'unknown interval falls back to day');
});

test('analytics: leaderboard ranks real totals and paginates without gaps', async () => {
  const from = daysAgo(59), to = today;
  const full = await api('GET', `/api/admin/analytics/leaderboard?metric=distance&from=${from}&to=${to}&limit=50${fresh()}`, as('analyst'));
  assert.equal(full.status, 200);
  const [db] = await sql(`SELECT COUNT(*)::int n FROM (SELECT user_id FROM runs WHERE created_at >= $1 AND created_at < $2 GROUP BY user_id HAVING SUM(distance_meters) > 0) x`,
    [from + 'T00:00:00Z', new Date(Date.parse(to + 'T00:00:00Z') + DAY).toISOString()]);
  assert.equal(full.body.total, db.n);
  const values = full.body.items.map(i => i.value);
  assert.deepEqual(values, [...values].sort((a, b) => b - a), 'sorted by value');
  assert.equal(full.body.items[0].rank, 1);
  const pages = [];
  for (let off = 0; off < full.body.total; off += 2) {
    const pg = await api('GET', `/api/admin/analytics/leaderboard?metric=distance&from=${from}&to=${to}&limit=2&offset=${off}${fresh()}`, as('analyst'));
    pages.push(...pg.body.items.map(i => i.id));
  }
  assert.deepEqual(pages, full.body.items.map(i => i.id), 'pages concatenate to the full list');
  const walks = await api('GET', `/api/admin/analytics/leaderboard?metric=activities&activity=walk&from=${from}&to=${to}${fresh()}`, as('analyst'));
  const [w] = await sql(`SELECT COUNT(DISTINCT user_id)::int n FROM runs WHERE activity_type = 'walk' AND created_at >= NOW() - interval '60 days'`);
  assert.equal(walks.body.total, w.n);
  for (const m of ['zones', 'area', 'posts']) assert.equal((await api('GET', `/api/admin/analytics/leaderboard?metric=${m}${fresh()}`, as('analyst'))).status, 200, m);
  assert.equal((await api('GET', `/api/admin/analytics/leaderboard?metric=password_hash${fresh()}`, as('analyst'))).status, 400);
  assert.equal((await api('GET', `/api/admin/analytics/leaderboard?activity=boat${fresh()}`, as('analyst'))).status, 400);
});

test('analytics: engagement figures and top posts come from real likes and comments', async () => {
  const r = await api('GET', `/api/admin/analytics/engagement?limit=5${fresh()}`, as('analyst'));
  assert.equal(r.status, 200);
  const [db] = await sql(`WITH p AS (SELECT id FROM posts WHERE created_at >= NOW() - interval '30 days')
    SELECT (SELECT COUNT(*) FROM p)::int posts, (SELECT COUNT(*) FROM likes l JOIN p ON p.id = l.post_id)::int likes,
           (SELECT COUNT(*) FROM comments c JOIN p ON p.id = c.post_id)::int comments`);
  assert.equal(r.body.totals.posts, db.posts);
  assert.equal(r.body.totals.likes_on_posts, db.likes);
  assert.equal(r.body.totals.comments_on_posts, db.comments);
  assert.equal(r.body.byPostType.reduce((s, x) => s + x.posts, 0), db.posts);
  const top = r.body.topPosts.items;
  assert.ok(top.every((p, i) => i === 0 || top[i - 1].likes + top[i - 1].comments >= p.likes + p.comments), 'sorted by engagement');
  assert.ok(top.every(p => p.excerpt.length <= 160));
});

test('analytics: responses never contain coordinates, routes, emails or password hashes', async () => {
  const bodies = [];
  for (const u of ['overview', 'timeseries', 'leaderboard', 'engagement', 'leaderboard?metric=zones', 'leaderboard?metric=area']) {
    bodies.push(JSON.stringify((await api('GET', `/api/admin/analytics/${u}${u.includes('?') ? '' : '?x=1'}${fresh()}`, as('admin'))).body));
  }
  const all = bodies.join('\n');
  for (const k of ['latitude', 'longitude', 'route_points', 'polygon', 'coordinates', 'email', 'password']) assert.ok(!all.includes(k), 'leaked ' + k);
});

test('analytics: identical requests are served from the 60 s cache', async () => {
  const q = `/api/admin/analytics/overview?from=${daysAgo(9)}&to=${today}&_t=cache-${uniq()}`;
  const a = await api('GET', q, as('analyst'));
  await makeAccount('aftercache', null);
  const b = await api('GET', q, as('analyst'));
  assert.equal(b.body.generatedAt, a.body.generatedAt);
  assert.equal(b.body.inRange.new_players, a.body.inRange.new_players, 'cached snapshot');
});

// ─── Phase 6: activity verification, battles, disputes, zone management ───────

const V8 = !process.env.SKIP_V8; // the suite also runs against a database without migrate-v8
const t6 = (name, fn) => test(name, { skip: !V8 && 'migrate-v8 not applied in this run' }, fn);

// A separate arena so these zones never collide with earlier tests.
const ARENA6 = { lat: BASE_LAT + (BASE_LAT > 0 ? -0.4 : 0.4), lng: BASE_LNG };
let arenaShift = 0;
/** A plausible loop: n points, stepSec apart, radius r degrees, at (lat, lng). */
function loop({ lat = ARENA6.lat, lng = ARENA6.lng, n = 16, stepSec = 15, r = 0.0006, start = Date.now() - 3600000 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    latitude: lat + Math.sin((i / n) * 2 * Math.PI) * r,
    longitude: lng + Math.cos((i / n) * 2 * Math.PI) * r,
    timestamp: start + i * stepSec * 1000,
  }));
}
/** A long, plausible straight run somewhere else (adds lifetime distance without claiming). */
async function addDistance(acct, km) {
  arenaShift += 0.05;
  const steps = Math.ceil(km * 10); // 100 m per 30 s = 12 km/h
  const start = Date.now() - 7200000 - Math.floor(Math.random() * 1e6);
  const pts = Array.from({ length: steps + 1 }, (_, i) => ({
    latitude: ARENA6.lat + 0.2 + arenaShift + i * 0.0009,
    longitude: ARENA6.lng + 0.2,
    timestamp: start + i * 30000,
  }));
  const r = await api('POST', '/api/runs', { token: acct.userToken, body: { routePoints: pts, activityType: 'run' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
/** Player fixture created directly in the throwaway database (keeps the sign-up rate limit out of the way). */
async function makePlayer(label) {
  const id = 'usr_t6_' + uniq() + uniq();
  await sql(`INSERT INTO users (id, email, display_name, character_type, color) VALUES ($1, $2, $3, 'scout', '#00BFFF')`, [id, id + '@test.local', label + ' ' + uniq()]);
  return { id, userToken: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' }) };
}
const dbDistance = async (id) => (await sql('SELECT COALESCE(SUM(distance_meters),0)::float d FROM runs WHERE user_id = $1', [id]))[0].d;

t6('verification: plausible activities are verified and stored with timing and speeds', async () => {
  const p = await makePlayer('verifier');
  const r = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: loop({ lat: ARENA6.lat - 0.1 }), activityType: 'run' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.verification.status, 'verified', JSON.stringify(r.body.verification));
  const [row] = await sql('SELECT verification_status, flags, duration_s, avg_speed_kmh, max_speed_kmh FROM runs WHERE id = $1', [r.body.runId]);
  assert.equal(row.verification_status, 'verified');
  assert.deepEqual(row.flags, []);
  assert.equal(row.duration_s, 225);
  assert.ok(row.avg_speed_kmh > 3 && row.avg_speed_kmh < 15, 'avg ' + row.avg_speed_kmh);
  const mine = await api('GET', '/api/me/runs', { token: p.userToken });
  assert.equal(mine.body.items[0].verification_status, 'verified');
});

t6('verification: speed cheats and GPS jumps are flagged, gaps leave it unverified', async () => {
  const p = await makePlayer('cheater');
  const fastWalk = loop({ lat: ARENA6.lat - 0.12, stepSec: 2 }); // ~40 km/h "walk"
  const w = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: fastWalk, activityType: 'walk' } });
  assert.equal(w.body.verification.status, 'flagged');
  assert.ok(w.body.verification.flags.some(f => f.code === 'avg_speed_exceeded'));
  const jumpy = loop({ lat: ARENA6.lat - 0.14 });
  jumpy[8] = { ...jumpy[8], latitude: jumpy[8].latitude + 0.02 }; // 2 km teleport and back in 15 s
  const j = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: jumpy, activityType: 'run' } });
  assert.equal(j.body.verification.status, 'flagged');
  assert.ok(j.body.verification.flags.some(f => f.code === 'gps_jump'), JSON.stringify(j.body.verification));
  const gappy = loop({ lat: ARENA6.lat - 0.16 }).map((pt, i) => ({ ...pt, timestamp: pt.timestamp + (i >= 8 ? 600000 : 0) }));
  const g = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: gappy, activityType: 'run' } });
  assert.equal(g.body.verification.status, 'unverified');
  assert.ok(g.body.verification.flags.some(f => f.code === 'gps_gap'));
  const stored = await sql('SELECT verification_status FROM runs WHERE user_id = $1 ORDER BY id', [p.id]);
  assert.deepEqual(stored.map(s => s.verification_status), ['flagged', 'flagged', 'unverified']);
});

const duel = {}; // X (defender), Y (attacker)

t6('battles: a failed attack is recorded with the real database distances', async () => {
  duel.X = await makePlayer('defenderx');
  duel.Y = await makePlayer('attackery');
  await addDistance(duel.X, 3);
  const claimX = await api('POST', '/api/runs', { token: duel.X.userToken, body: { routePoints: loop(), activityType: 'run', claim: { color: '#22C55E' } } });
  assert.equal(claimX.body.claim, 'claimed', JSON.stringify(claimX.body));
  duel.xZone = (await sql('SELECT id, run_id FROM territories WHERE owner_id = $1', [duel.X.id]))[0];
  assert.equal(duel.xZone.run_id, claimX.body.runId, 'zone linked to the claiming activity');
  const xCaptures = await sql(`SELECT event, run_id FROM territory_captures WHERE territory_id = $1`, [duel.xZone.id]);
  assert.deepEqual(xCaptures.map(c => c.event), ['claimed']);

  const attack = await api('POST', '/api/runs', { token: duel.Y.userToken, body: { routePoints: loop({ start: Date.now() - 1800000 }), activityType: 'run', claim: { color: '#EF4444' } } });
  assert.equal(attack.body.claim, 'lost');
  const [b] = await sql('SELECT * FROM battles WHERE attacker_id = $1', [duel.Y.id]);
  assert.equal(b.outcome, 'defender_held');
  assert.equal(b.winner_id, duel.X.id);
  assert.equal(b.loser_id, duel.Y.id);
  assert.equal(b.rule, 'lifetime_distance_v1');
  assert.equal(b.attacker_run_id, attack.body.runId);
  assert.ok(Math.abs(b.attacker_value - (await dbDistance(duel.Y.id))) < 1e-6, 'attacker input = DB lifetime distance');
  assert.ok(Math.abs(b.defender_value - (await dbDistance(duel.X.id))) < 1e-6, 'defender input = DB lifetime distance');
  assert.ok(b.attacker_zone.polygon.length >= 3 && b.defender_zone.id === duel.xZone.id, 'both zones snapshotted');
  duel.heldBattle = b.id;
});

t6('battles: a successful attack removes the defender zone and records history', async () => {
  await addDistance(duel.Y, 8);
  const attack = await api('POST', '/api/runs', { token: duel.Y.userToken, body: { routePoints: loop({ start: Date.now() - 900000 }), activityType: 'run', claim: { color: '#EF4444' } } });
  assert.equal(attack.body.claim, 'claimed');
  const [b] = await sql(`SELECT * FROM battles WHERE attacker_id = $1 AND outcome = 'attacker_won'`, [duel.Y.id]);
  assert.ok(b, 'battle recorded');
  assert.equal(b.winner_id, duel.Y.id);
  assert.equal(b.defender_territory_id, duel.xZone.id);
  duel.wonBattle = b.id;
  duel.yZone = b.attacker_territory_id;
  assert.equal((await sql('SELECT COUNT(*)::int n FROM territories WHERE id = $1', [duel.xZone.id]))[0].n, 0, "X's zone is gone");
  const lost = await sql(`SELECT event, battle_id FROM territory_captures WHERE territory_id = $1 ORDER BY id`, [duel.xZone.id]);
  assert.deepEqual(lost.map(c => c.event), ['claimed', 'lost_in_battle']);
  assert.equal(Number(lost[1].battle_id), Number(b.id));
});

t6('battles: players see their own battles; only the loser can dispute, once, with a reason', async () => {
  const xs = await api('GET', '/api/me/battles', { token: duel.X.userToken });
  assert.equal(xs.status, 200);
  assert.equal(xs.body.available, true);
  const won = xs.body.items.find(i => Number(i.id) === Number(duel.heldBattle));
  const lostOne = xs.body.items.find(i => Number(i.id) === Number(duel.wonBattle));
  assert.equal(won.i_won, true);
  assert.equal(won.can_dispute, false, 'winners cannot dispute');
  assert.equal(lostOne.i_won, false);
  assert.equal(lostOne.can_dispute, true);
  assert.equal(lostOne.opponent_id, duel.Y.id);
  assert.ok(!JSON.stringify(xs.body).includes('latitude'), 'no outlines in the player list');
  const outsider = await makePlayer('outsider');
  assert.equal((await api('POST', `/api/battles/${duel.wonBattle}/dispute`, { token: outsider.userToken, body: { reason: 'I was not even there!!' } })).status, 404);
  assert.equal((await api('POST', `/api/battles/${duel.wonBattle}/dispute`, { token: duel.Y.userToken, body: { reason: 'Winner trying to dispute' } })).body.code, 'NOT_LOSER');
  assert.equal((await api('POST', `/api/battles/${duel.wonBattle}/dispute`, { token: duel.X.userToken, body: { reason: 'short' } })).status, 400);
  const ok = await api('POST', `/api/battles/${duel.wonBattle}/dispute`, { token: duel.X.userToken, body: { reason: 'The attacker drove a car through my zone.' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.dispute_status, 'open');
  assert.equal((await api('POST', `/api/battles/${duel.wonBattle}/dispute`, { token: duel.X.userToken, body: { reason: 'Disputing it a second time.' } })).body.code, 'ALREADY_DISPUTED');
  // Outside the 7-day window.
  await sql(`UPDATE battles SET created_at = NOW() - interval '8 days' WHERE id = $1`, [duel.heldBattle]);
  assert.equal((await api('POST', `/api/battles/${duel.heldBattle}/dispute`, { token: duel.Y.userToken, body: { reason: 'Too late to complain now.' } })).body.code, 'DISPUTE_WINDOW_CLOSED');
});

t6('admin battles: permissions, outlines only for zone managers, and dispute queue', async () => {
  for (const role of ['moderator', 'support']) staff[role].adminToken = (await adminLogin(staff[role])).body.token;
  assert.equal((await api('GET', '/api/admin/battles', as('analyst'))).status, 403);
  const queue = await api('GET', '/api/admin/battles?dispute=open', as('support'));
  assert.equal(queue.status, 200);
  assert.ok(queue.body.items.some(b => Number(b.id) === Number(duel.wonBattle)));
  assert.ok(queue.body.counts.open >= 1);
  const supportView = await api('GET', `/api/admin/battles/${duel.wonBattle}`, as('support'));
  assert.equal(supportView.body.battle.defender_zone.outline, undefined, 'support has no territories.manage');
  assert.equal(supportView.body.canResolve, false);
  assert.equal((await api('POST', `/api/admin/battles/${duel.wonBattle}/resolve`, { ...as('support'), body: { decision: 'uphold', reason: 'looks fine' } })).status, 403);
  const modView = await api('GET', `/api/admin/battles/${duel.wonBattle}`, as('moderator'));
  assert.ok(modView.body.battle.defender_zone.outline.length >= 3);
  assert.ok(modView.body.battle.defender_zone.outline.every(p => p.timestamp === undefined), 'outline has no timestamps');
  assert.equal(modView.body.canResolve, true);
  assert.equal(modView.body.battle.dispute_reason, 'The attacker drove a car through my zone.');
});

t6('admin battles: overturning restores the loser zone, removes the winner zone, and is audited', async () => {
  assert.equal((await api('POST', `/api/admin/battles/${duel.wonBattle}/resolve`, { ...as('moderator'), body: { decision: 'overturn' } })).status, 400, 'reason required');
  const r = await api('POST', `/api/admin/battles/${duel.wonBattle}/resolve`, { ...as('moderator'), body: { decision: 'overturn', reason: 'GPS shows a vehicle' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.zonesRestored, [duel.xZone.id]);
  assert.deepEqual(r.body.zonesRemoved, [duel.yZone]);
  const zones = await sql('SELECT id, owner_id FROM territories WHERE id = ANY($1)', [[duel.xZone.id, duel.yZone]]);
  assert.deepEqual(zones.map(z => [z.id, z.owner_id]), [[duel.xZone.id, duel.X.id]]);
  const map = await api('GET', '/territories');
  assert.ok(map.body.some(t => t.id === duel.xZone.id) && !map.body.some(t => t.id === duel.yZone), 'live map updated');
  const hist = await sql(`SELECT territory_id, event, actor_id FROM territory_captures WHERE battle_id = $1 ORDER BY id`, [duel.wonBattle]);
  assert.deepEqual(hist.map(h => [h.territory_id, h.event]), [[duel.xZone.id, 'lost_in_battle'], [duel.yZone, 'removed_by_admin'], [duel.xZone.id, 'restored_by_admin']]);
  assert.equal(hist[2].actor_id, staff.moderator.id);
  const [audit] = await sql(`SELECT actor_id, reason, details FROM admin_audit_log WHERE action = 'battle.overturn' AND target_id = $1`, [String(duel.wonBattle)]);
  assert.equal(audit.actor_id, staff.moderator.id);
  assert.equal(audit.reason, 'GPS shows a vehicle');
  assert.equal((await api('POST', `/api/admin/battles/${duel.wonBattle}/resolve`, { ...as('moderator'), body: { decision: 'uphold', reason: 'again' } })).body.code, 'NOT_DISPUTED');
  const mine = await api('GET', '/api/me/battles', { token: duel.X.userToken });
  assert.equal(mine.body.items.find(i => Number(i.id) === Number(duel.wonBattle)).dispute_status, 'overturned');
});

t6('admin activity review: queue, private routes only with location.read, reject removes zones', async () => {
  assert.equal((await api('GET', '/api/admin/runs', as('analyst'))).status, 403);
  assert.equal((await api('GET', '/api/admin/runs', as('support'))).status, 403);
  const q = await api('GET', '/api/admin/runs?status=flagged', as('moderator'));
  assert.equal(q.status, 200);
  assert.ok(q.body.items.length >= 2 && q.body.items.every(r => r.verification_status === 'flagged'));
  assert.ok(q.body.counts.flagged >= 2 && q.body.counts.verified >= 1);
  // A claiming activity by a player, flagged for a GPS jump.
  const p = await makePlayer('flaggedclaimer');
  const pts = loop({ lat: ARENA6.lat - 0.2, r: 0.0008 });
  pts[5] = { ...pts[5], latitude: pts[5].latitude + 0.003 }; // ~330 m jump: flagged, but the average stays under the claim limit
  const sub = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: pts, activityType: 'run', claim: { color: '#22C55E' } } });
  assert.equal(sub.body.verification.status, 'flagged');
  assert.equal(sub.body.claim, 'claimed');
  const zoneId = (await sql('SELECT id FROM territories WHERE run_id = $1', [sub.body.runId]))[0].id;

  const modDetail = await api('GET', `/api/admin/runs/${sub.body.runId}`, as('moderator'));
  assert.equal(modDetail.body.routeHidden, true);
  assert.equal(modDetail.body.route, undefined, 'moderators never receive raw GPS');
  assert.deepEqual(modDetail.body.zones.map(z => z.id), [zoneId]);
  const adminDetail = await api('GET', `/api/admin/runs/${sub.body.runId}`, as('admin'));
  assert.equal(adminDetail.body.route.length, pts.length, 'admins with location.read see the route');
  assert.equal((await sql(`SELECT COUNT(*)::int n FROM admin_audit_log WHERE action = 'location.run_view' AND target_id = $1`, [String(sub.body.runId)]))[0].n, 1, 'route view audited');

  assert.equal((await api('POST', `/api/admin/runs/${sub.body.runId}/review`, { ...as('moderator'), body: { decision: 'verify', reason: 'ok', removeZones: true } })).status, 400);
  const rej = await api('POST', `/api/admin/runs/${sub.body.runId}/review`, { ...as('moderator'), body: { decision: 'reject', reason: 'Teleport in GPS', removeZones: true } });
  assert.equal(rej.status, 200, JSON.stringify(rej.body));
  assert.deepEqual(rej.body.zonesRemoved, [zoneId]);
  const [run] = await sql('SELECT verification_status, reviewed_by, review_note FROM runs WHERE id = $1', [sub.body.runId]);
  assert.deepEqual([run.verification_status, run.reviewed_by, run.review_note], ['rejected', staff.moderator.id, 'Teleport in GPS']);
  assert.equal((await sql('SELECT COUNT(*)::int n FROM territories WHERE id = $1', [zoneId]))[0].n, 0);
  assert.deepEqual((await sql(`SELECT event FROM territory_captures WHERE territory_id = $1 ORDER BY id`, [zoneId])).map(c => c.event), ['claimed', 'removed_by_admin']);
  assert.ok(!(await api('GET', '/territories')).body.some(t => t.id === zoneId), 'removed from the live map');
  // Rank: a moderator cannot review an Admin's activity.
  const adminRun = await api('POST', '/api/runs', { token: staff.admin.userToken, body: { routePoints: loop({ lat: ARENA6.lat - 0.22 }), activityType: 'run' } });
  const rank = await api('POST', `/api/admin/runs/${adminRun.body.runId}/review`, { ...as('moderator'), body: { decision: 'reject', reason: 'nope' } });
  assert.equal(rank.body.code, 'RANK');
});

t6('admin zones: viewport loading is bounded, outlines are small, history is complete', async () => {
  const d = 0.01;
  const v = await api('GET', `/api/admin/territories?bbox=${ARENA6.lng - d},${ARENA6.lat - d},${ARENA6.lng + d},${ARENA6.lat + d}`, as('moderator'));
  assert.equal(v.status, 200);
  assert.equal(v.body.mode, 'viewport');
  const z = v.body.items.find(i => i.id === duel.xZone.id);
  assert.ok(z, 'restored zone is in the viewport');
  assert.ok(z.outline.length <= 80 && z.outline.every(p => p.timestamp === undefined));
  assert.equal(z.owner_name.startsWith('defenderx'), true);
  assert.equal((await api('GET', `/api/admin/territories?bbox=-10,-10,10,10`, as('moderator'))).body.code, 'VIEWPORT_TOO_LARGE');
  assert.equal((await api('GET', `/api/admin/territories?bbox=a,b,c,d`, as('moderator'))).status, 400);
  assert.equal((await api('GET', `/api/admin/territories`, as('analyst'))).status, 403);
  const list = await api('GET', `/api/admin/territories?limit=2`, as('moderator'));
  assert.equal(list.body.mode, 'list');
  assert.equal(list.body.items.length, 2);
  assert.ok(list.body.nextCursor);
  const h = await api('GET', `/api/admin/territories/${duel.xZone.id}/history`, as('moderator'));
  assert.deepEqual(h.body.captures.map(c => c.event).reverse(), ['claimed', 'lost_in_battle', 'restored_by_admin']);
  assert.ok(h.body.battles.some(b => Number(b.id) === Number(duel.wonBattle)));
});

t6('admin zones: deleting a zone writes history in the same transaction', async () => {
  const r = await api('DELETE', `/api/admin/territory/${duel.xZone.id}`, { ...as('admin'), body: { reason: 'Test removal' } });
  assert.equal(r.status, 200);
  const last = (await sql(`SELECT event, actor_id FROM territory_captures WHERE territory_id = $1 ORDER BY id DESC LIMIT 1`, [duel.xZone.id]))[0];
  assert.deepEqual([last.event, last.actor_id], ['removed_by_admin', staff.admin.id]);
});

// ─── Phase 7: reports and moderation ──────────────────────────────────────────

const V9 = !process.env.SKIP_V9;
const t7 = (name, fn) => test(name, { skip: !V9 && 'migrate-v9 not applied in this run' }, fn);
const mod7 = {};

async function postAs(acct, content) {
  const r = await api('POST', '/api/posts', { token: acct.userToken, body: { content } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return String(r.body.id);
}
async function commentAs(acct, postId, content) {
  const r = await api('POST', `/api/posts/${postId}/comments`, { token: acct.userToken, body: { content } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return String(r.body.id);
}
const report = (acct, body) => api('POST', '/api/reports', { token: acct.userToken, body });

t7('reports: players can report posts, comments and profiles once, with validation', async () => {
  mod7.author = await makePlayer('author7');
  mod7.r1 = await makePlayer('reporter1');
  mod7.r2 = await makePlayer('reporter2');
  mod7.r3 = await makePlayer('reporter3');
  mod7.post = await postAs(mod7.author, 'Buy cheap coins at spam.example!!!');
  mod7.comment = await commentAs(mod7.author, mod7.post, 'More spam in a comment');
  await commentAs(mod7.r1, mod7.post, 'This is spam');
  await api('POST', `/api/posts/${mod7.post}/like`, { token: mod7.r2.userToken });

  assert.equal((await api('POST', '/api/reports', { body: { targetType: 'post', targetId: mod7.post, reason: 'spam' } })).status, 401);
  const ok = await report(mod7.r1, { targetType: 'post', targetId: mod7.post, reason: 'spam', details: 'Advertising' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'open');
  assert.equal((await report(mod7.r1, { targetType: 'post', targetId: mod7.post, reason: 'spam' })).body.code, 'ALREADY_REPORTED');
  assert.equal((await report(mod7.author, { targetType: 'post', targetId: mod7.post, reason: 'spam' })).body.code, 'OWN_CONTENT');
  assert.equal((await report(mod7.r2, { targetType: 'post', targetId: mod7.post, reason: 'boring' })).status, 400);
  assert.equal((await report(mod7.r2, { targetType: 'post', targetId: mod7.post, reason: 'other' })).status, 400, '"other" needs details');
  assert.equal((await report(mod7.r2, { targetType: 'post', targetId: '99999999', reason: 'spam' })).status, 404);
  assert.equal((await report(mod7.r2, { targetType: 'post', targetId: 'ann_1', reason: 'spam' })).status, 400, 'announcements are not reportable');
  assert.equal((await report(mod7.r2, { targetType: 'post', targetId: mod7.post, reason: 'harassment' })).status, 201);
  assert.equal((await report(mod7.r3, { targetType: 'post', targetId: mod7.post, reason: 'spam' })).status, 201);
  assert.equal((await report(mod7.r1, { targetType: 'comment', targetId: mod7.comment, reason: 'spam' })).status, 201);
  assert.equal((await report(mod7.r1, { targetType: 'user', targetId: mod7.author.id, reason: 'impersonation', details: 'Pretends to be staff' })).status, 201);
  const [snap] = await sql(`SELECT content_snapshot, target_owner_id FROM reports WHERE reporter_id = $1 AND target_type = 'post'`, [mod7.r1.id]);
  assert.equal(snap.content_snapshot.content, 'Buy cheap coins at spam.example!!!', 'reported copy stored');
  assert.equal(snap.target_owner_id, mod7.author.id);
  const mine = await api('GET', '/api/me/reports', { token: mod7.r1.userToken });
  assert.equal(mine.body.available, true);
  assert.equal(mine.body.items.length, 3, 'only my own reports');
  assert.ok(mine.body.items.every(r => r.status === 'open' && r.resolved_by === undefined));
});

t7('reports: 20 per hour per player', async () => {
  const spammer = await makePlayer('mass-reporter');
  await sql(`INSERT INTO reports (reporter_id, target_type, target_id, reason, status) SELECT $1, 'user', 'x' || g, 'spam', 'dismissed' FROM generate_series(1, 20) g`, [spammer.id]);
  assert.equal((await report(spammer, { targetType: 'post', targetId: mod7.post, reason: 'spam' })).status, 429);
});

t7('reports: the reported copy survives when the author deletes the post', async () => {
  const p = await postAs(mod7.author, 'Something nasty, deleted soon');
  assert.equal((await report(mod7.r2, { targetType: 'post', targetId: p, reason: 'hate' })).status, 201);
  assert.equal((await api('DELETE', `/api/posts/${p}`, { token: mod7.author.userToken })).status, 200);
  const [r] = await sql(`SELECT status, content_snapshot FROM reports WHERE target_type = 'post' AND target_id = $1`, [p]);
  assert.equal(r.status, 'open');
  assert.equal(r.content_snapshot.content, 'Something nasty, deleted soon');
  mod7.deletedPost = p;
});

t7('moderation: queue needs content.moderate and groups reports by item', async () => {
  for (const role of ['moderator', 'admin']) staff[role].adminToken = (await adminLogin(staff[role])).body.token;
  for (const role of ['analyst', 'support']) assert.equal((await api('GET', '/api/admin/moderation/queue', as(role))).status, 403, role);
  const q = await api('GET', '/api/admin/moderation/queue', as('moderator'));
  assert.equal(q.status, 200);
  const top = q.body.items[0];
  assert.deepEqual([top.target_type, top.target_id, top.reports, top.reporters], ['post', mod7.post, 3, 3], 'most-reported first');
  assert.deepEqual(top.reasons.sort(), ['harassment', 'spam']);
  assert.ok(q.body.counts.post >= 2 && q.body.counts.comment >= 1 && q.body.counts.user >= 1);
  const posts = await api('GET', '/api/admin/moderation/queue?type=comment', as('moderator'));
  assert.ok(posts.body.items.every(i => i.target_type === 'comment'));
});

t7('moderation: item view shows live content, every report and the author', async () => {
  const r = await api('GET', `/api/admin/moderation/item?type=post&id=${mod7.post}`, as('moderator'));
  assert.equal(r.status, 200);
  assert.equal(r.body.live.content, 'Buy cheap coins at spam.example!!!');
  assert.equal(r.body.live.comments, 2);
  assert.equal(r.body.reports.length, 3);
  assert.ok(r.body.reports.every(x => x.reporter_name));
  assert.equal(r.body.author.id, mod7.author.id);
  assert.equal(r.body.author.open_reports_against >= 4, true);
  assert.deepEqual(r.body.allowedActions, ['remove', 'dismiss']);
  assert.equal(r.body.canAct, true);
  const u = await api('GET', `/api/admin/moderation/item?type=user&id=${mod7.author.id}`, as('moderator'));
  assert.ok(!JSON.stringify(u.body).includes('data:image'), 'no inline images sent');
  assert.equal((await api('GET', `/api/admin/moderation/item?type=post&id=abc`, as('moderator'))).status, 400);
});

t7('moderation: removing a post keeps a full copy, resolves its reports and is audited', async () => {
  assert.equal((await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'post', targetId: mod7.post, action: 'remove' } })).status, 400, 'reason required');
  assert.equal((await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'user', targetId: mod7.author.id, action: 'remove', reason: 'nope' } })).status, 400, 'not an action for users');
  const r = await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'post', targetId: mod7.post, action: 'remove', reason: 'Commercial spam' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reportsResolved, 3);
  mod7.removeAction = r.body.actionId;
  assert.equal((await sql('SELECT COUNT(*)::int n FROM posts WHERE id = $1', [mod7.post]))[0].n, 0);
  assert.equal((await sql('SELECT COUNT(*)::int n FROM comments WHERE post_id = $1', [mod7.post]))[0].n, 0);
  const feed = await api('GET', '/api/feed?limit=100');
  assert.ok(!feed.body.some(p => p.id === mod7.post), 'gone from the feed');
  const reps = await sql(`SELECT status, action_id FROM reports WHERE target_type = 'post' AND target_id = $1`, [mod7.post]);
  assert.ok(reps.every(x => x.status === 'actioned' && Number(x.action_id) === mod7.removeAction));
  const cRep = await sql(`SELECT status FROM reports WHERE target_type = 'comment' AND target_id = $1`, [mod7.comment]);
  assert.equal(cRep[0].status, 'actioned', 'reports on the removed post’s comments are resolved too');
  const [m] = await sql(`SELECT action, snapshot, report_ids FROM moderation_actions WHERE id = $1`, [mod7.removeAction]);
  assert.equal(m.action, 'remove_post');
  assert.equal(m.snapshot.post.content, 'Buy cheap coins at spam.example!!!');
  assert.equal(m.snapshot.comments.length, 2);
  assert.equal(m.snapshot.likes.length, 1);
  assert.equal(m.report_ids.length, 3);
  const [audit] = await sql(`SELECT actor_id, reason FROM admin_audit_log WHERE action = 'moderation.remove_post' AND target_id = $1`, [mod7.post]);
  assert.deepEqual([audit.actor_id, audit.reason], [staff.moderator.id, 'Commercial spam']);
  const mine = await api('GET', '/api/me/reports', { token: mod7.r1.userToken });
  assert.equal(mine.body.items.find(x => x.target_id === mod7.post).status, 'actioned', 'reporter sees the outcome');
});

t7('moderation: restore brings the post back with its comments and likes, once', async () => {
  const r = await api('POST', `/api/admin/moderation/actions/${mod7.removeAction}/restore`, { ...as('moderator'), body: { reason: 'Mistaken removal' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [p] = await sql(`SELECT p.content, (SELECT COUNT(*) FROM comments WHERE post_id = p.id)::int c, (SELECT COUNT(*) FROM likes WHERE post_id = p.id)::int l FROM posts p WHERE p.id = $1`, [mod7.post]);
  assert.deepEqual([p.content, p.c, p.l], ['Buy cheap coins at spam.example!!!', 2, 1]);
  assert.equal((await api('POST', `/api/admin/moderation/actions/${mod7.removeAction}/restore`, { ...as('moderator'), body: { reason: 'again' } })).body.code, 'ALREADY_RESTORED');
  let blocked = false;
  try { await sql(`DELETE FROM moderation_actions WHERE id = $1`, [mod7.removeAction]); } catch (e) { blocked = /append-only/.test(e.message); }
  assert.ok(blocked, 'moderation history is append-only');
});

t7('moderation: comments and profile fields can be removed and restored', async () => {
  const c = await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'comment', targetId: mod7.comment, action: 'remove', reason: 'Spam comment' } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal((await sql('SELECT COUNT(*)::int n FROM comments WHERE id = $1', [mod7.comment]))[0].n, 0);
  assert.equal((await api('POST', `/api/admin/moderation/actions/${c.body.actionId}/restore`, { ...as('moderator'), body: { reason: 'Restore comment' } })).status, 200);
  assert.equal((await sql('SELECT content FROM comments WHERE id = $1', [mod7.comment]))[0].content, 'More spam in a comment');

  await sql(`UPDATE users SET bio = 'Official StrideClash staff (not really)', display_name = 'StrideClash Support' WHERE id = $1`, [mod7.author.id]);
  const bio = await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'user', targetId: mod7.author.id, action: 'clear_bio', reason: 'Impersonation' } });
  assert.equal(bio.status, 200);
  const name = await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'user', targetId: mod7.author.id, action: 'reset_name', reason: 'Impersonation' } });
  assert.equal(name.status, 200);
  let [u] = await sql('SELECT bio, display_name FROM users WHERE id = $1', [mod7.author.id]);
  assert.deepEqual([u.bio, u.display_name], [null, 'Runner']);
  assert.equal((await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'user', targetId: mod7.author.id, action: 'clear_avatar', reason: 'none set' } })).body.code, 'UNCHANGED');
  assert.equal((await api('POST', `/api/admin/moderation/actions/${bio.body.actionId}/restore`, { ...as('moderator'), body: { reason: 'Appeal accepted' } })).status, 200);
  [u] = await sql('SELECT bio FROM users WHERE id = $1', [mod7.author.id]);
  assert.equal(u.bio, 'Official StrideClash staff (not really)');
  const userReports = await sql(`SELECT status FROM reports WHERE target_type = 'user' AND target_id = $1`, [mod7.author.id]);
  assert.ok(userReports.every(r => r.status === 'actioned'));
});

t7('moderation: dismissing, deleted content, and rank rules', async () => {
  const gone = await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'post', targetId: mod7.deletedPost, action: 'remove', reason: 'x'.repeat(5) } });
  assert.equal(gone.body.code, 'GONE');
  const dis = await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'post', targetId: mod7.deletedPost, action: 'dismiss', reason: 'Author already deleted it' } });
  assert.equal(dis.status, 200);
  assert.equal((await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'post', targetId: mod7.deletedPost, action: 'dismiss', reason: 'again' } })).body.code, 'NOTHING_OPEN');
  assert.equal((await api('GET', '/api/me/reports', { token: mod7.r2.userToken })).body.items.find(r => r.target_id === mod7.deletedPost).status, 'dismissed');
  // Staff content: moderators cannot act on an Admin's post; an Admin cannot act on another Admin's.
  const adminPost = await postAs({ userToken: staff.admin.userToken }, 'Admin announcement draft');
  assert.equal((await api('POST', '/api/admin/moderation/actions', { ...as('moderator'), body: { targetType: 'post', targetId: adminPost, action: 'remove', reason: 'try' } })).body.code, 'RANK');
  const superRemove = await api('POST', '/api/admin/moderation/actions', { ...as('super_admin'), body: { targetType: 'post', targetId: adminPost, action: 'remove', reason: 'Super admin can' } });
  assert.equal(superRemove.status, 200);
});

t7('moderation: history by author, newest first, paginated', async () => {
  const h = await api('GET', `/api/admin/moderation/actions?owner=${mod7.author.id}&limit=2`, as('moderator'));
  assert.equal(h.status, 200);
  assert.equal(h.body.items.length, 2);
  assert.ok(h.body.nextCursor);
  const all = [];
  let cur = null;
  do {
    const p = await api('GET', `/api/admin/moderation/actions?owner=${mod7.author.id}&limit=2${cur ? '&before=' + encodeURIComponent(cur) : ''}`, as('moderator'));
    all.push(...p.body.items);
    cur = p.body.nextCursor;
  } while (cur);
  const [n] = await sql(`SELECT COUNT(*)::int n FROM moderation_actions WHERE target_owner_id = $1`, [mod7.author.id]);
  assert.equal(all.length, n.n);
  assert.ok(all.some(a => a.action === 'remove_post' && a.restored === true));
});

test('before migrate-v9: reporting and moderation say they are not available yet', { skip: V9 && 'only runs without migrate-v9' }, async () => {
  const p = await makePlayer('prev9');
  const post = await postAs(p, 'hello before v9');
  const q = await makePlayer('prev9b');
  const r = await report(q, { targetType: 'post', targetId: post, reason: 'spam' });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'MODERATION_MIGRATION_PENDING');
  const mine = await api('GET', '/api/me/reports', { token: q.userToken });
  assert.deepEqual([mine.status, mine.body.available], [200, false]);
  staff.moderator.adminToken = (await adminLogin(staff.moderator)).body.token;
  const queue = await api('GET', '/api/admin/moderation/queue', as('moderator'));
  assert.equal(queue.body.code, 'MODERATION_MIGRATION_PENDING');
  assert.equal((await api('GET', '/api/feed?limit=5')).status, 200, 'feed unaffected');
});

// ─── Phase 8: XP, levels, achievements, rankings, seasons, notifications ──────

const V10 = !process.env.SKIP_V10;
const t8 = (name, fn) => test(name, { skip: (!V10 || !V8) && 'migrate-v10 (and v8) not applied in this run' }, fn);
const xpOf = async (id) => (await sql('SELECT COALESCE(SUM(amount),0)::int xp FROM xp_events WHERE user_id = $1', [id]))[0].xp;
const notesOf = async (id) => sql('SELECT kind, title, body, link FROM notifications WHERE user_id = $1 ORDER BY id', [id]);
const p8 = {};
const ARENA8 = { lat: ARENA6.lat - 0.6, lng: ARENA6.lng };

t8('xp: a verified activity earns XP, unlocks First Steps, and notifies', async () => {
  p8.a = await makePlayer('xp-runner');
  const r = await api('POST', '/api/runs', { token: p8.a.userToken, body: { routePoints: loop({ lat: ARENA8.lat }), activityType: 'run' } });
  assert.equal(r.body.verification.status, 'verified');
  const ev = await sql(`SELECT kind, amount, source_id FROM xp_events WHERE user_id = $1 ORDER BY id`, [p8.a.id]);
  const km = r.body.distanceMeters / 1000;
  assert.deepEqual(ev.map(e => e.kind), ['activity', 'achievement'], JSON.stringify(ev));
  assert.equal(ev[0].amount, Math.min(200, 10 + Math.round(km * 10)));
  assert.equal(ev[0].source_id, String(r.body.runId));
  assert.equal(ev[1].amount, 20, 'First Steps reward');
  const notes = await notesOf(p8.a.id);
  assert.ok(notes.some(n => n.kind === 'achievement' && n.title.includes('First Steps')));
  const prog = await api('GET', '/api/me/progress', { token: p8.a.userToken });
  assert.equal(prog.status, 200);
  assert.equal(prog.body.available, true);
  assert.equal(prog.body.xp, await xpOf(p8.a.id));
  assert.equal(prog.body.level, 1);
  assert.equal(prog.body.nextLevelAt, 100);
  assert.equal(prog.body.streak.current, 1);
  assert.ok(prog.body.week.rank >= 1);
  assert.ok(/verified activities only/.test(prog.body.policy));
});

t8('xp: crossing 100 XP levels up with a notification; zones earn XP', async () => {
  const before = await xpOf(p8.a.id);
  const long = Array.from({ length: 101 }, (_, i) => ({ latitude: ARENA8.lat + 0.05 + i * 0.0009, longitude: ARENA8.lng, timestamp: Date.now() - 5e6 + i * 30000 }));
  await api('POST', '/api/runs', { token: p8.a.userToken, body: { routePoints: long, activityType: 'run' } });
  const claim = await api('POST', '/api/runs', { token: p8.a.userToken, body: { routePoints: loop({ lat: ARENA8.lat + 0.1, start: Date.now() - 4e6 }), activityType: 'run', claim: { color: '#22C55E' } } });
  assert.equal(claim.body.claim, 'claimed');
  const zoneXp = await sql(`SELECT amount FROM xp_events WHERE user_id = $1 AND kind = 'zone_claimed'`, [p8.a.id]);
  assert.deepEqual(zoneXp.map(z => z.amount), [25]);
  const after = await xpOf(p8.a.id);
  assert.ok(after >= 100 && after > before);
  const notes = await notesOf(p8.a.id);
  assert.ok(notes.some(n => n.kind === 'level_up' && /Level [2-9] reached/.test(n.title)), JSON.stringify(notes.map(n => n.title)));
  assert.ok(notes.some(n => n.title.includes('10K Club')), '10 km achievement');
  assert.ok(notes.some(n => n.title.includes('Long Haul')), '5 km single activity achievement');
  const ach = await api('GET', '/api/me/achievements', { token: p8.a.userToken });
  assert.equal(ach.body.items.length, 18);
  const byCode = Object.fromEntries(ach.body.items.map(a => [a.code, a]));
  assert.equal(byCode.first_run.earned, true);
  assert.equal(byCode.km_10.earned, true);
  assert.equal(byCode.first_zone.earned, true);
  assert.equal(byCode.km_500.earned, false);
  assert.ok(byCode.km_500.progress > 10 && byCode.km_500.progress < 500);
});

t8('xp: flagged activities earn nothing until approved; rejection reverses XP', async () => {
  for (const role of ['moderator', 'admin']) staff[role].adminToken = (await adminLogin(staff[role])).body.token;
  const p = await makePlayer('xp-flagged');
  const jumpy = loop({ lat: ARENA8.lat + 0.2 });
  jumpy[6] = { ...jumpy[6], latitude: jumpy[6].latitude + 0.003 };
  const f = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: jumpy, activityType: 'run' } });
  assert.equal(f.body.verification.status, 'flagged');
  assert.equal((await sql(`SELECT COUNT(*)::int n FROM xp_events WHERE user_id = $1 AND kind = 'activity'`, [p.id]))[0].n, 0, 'no XP while flagged');
  const ok = await api('POST', `/api/admin/runs/${f.body.runId}/review`, { ...as('moderator'), body: { decision: 'verify', reason: 'GPS glitch, legit run' } });
  assert.equal(ok.status, 200);
  assert.equal((await sql(`SELECT COUNT(*)::int n FROM xp_events WHERE user_id = $1 AND kind = 'activity'`, [p.id]))[0].n, 1, 'XP after approval');
  assert.ok((await notesOf(p.id)).some(n => n.title === 'Activity approved'));
  // A verified activity later rejected loses its XP through a reversal entry.
  const v = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: loop({ lat: ARENA8.lat + 0.25, start: Date.now() - 2e6 }), activityType: 'run' } });
  const xpBefore = await xpOf(p.id);
  const rej = await api('POST', `/api/admin/runs/${v.body.runId}/review`, { ...as('moderator'), body: { decision: 'reject', reason: 'Shared account' } });
  assert.equal(rej.status, 200);
  const rev = await sql(`SELECT amount, reverses_event_id FROM xp_events WHERE user_id = $1 AND kind = 'reversal'`, [p.id]);
  assert.equal(rev.length, 1);
  assert.ok(rev[0].amount < 0 && rev[0].reverses_event_id);
  assert.equal(await xpOf(p.id), xpBefore + rev[0].amount);
  assert.ok((await notesOf(p.id)).some(n => n.title === 'Activity not counted' && /XP removed/.test(n.body)));
  let blocked = false;
  try { await sql(`INSERT INTO xp_events (user_id, kind, amount, source_type, source_id, reverses_event_id) VALUES ($1, 'reversal', -1, 'run', 'x', $2)`, [p.id, rev[0].reverses_event_id]); } catch { blocked = true; }
  assert.ok(blocked, 'an award can be reversed only once');
});

t8('xp: battles award the winner, notify both, and an overturn reverses the award', async () => {
  const w = await makePlayer('xp-winner');
  const l = await makePlayer('xp-loser');
  await addDistance(l, 2);
  await api('POST', '/api/runs', { token: l.userToken, body: { routePoints: loop({ lat: ARENA8.lat + 0.3, start: Date.now() - 9e6 }), activityType: 'run', claim: { color: '#22C55E' } } });
  await addDistance(w, 6);
  const atk = await api('POST', '/api/runs', { token: w.userToken, body: { routePoints: loop({ lat: ARENA8.lat + 0.3, start: Date.now() - 8e6 }), activityType: 'run', claim: { color: '#EF4444' } } });
  assert.equal(atk.body.claim, 'claimed');
  const [b] = await sql(`SELECT id FROM battles WHERE attacker_id = $1`, [w.id]);
  const won = await sql(`SELECT amount FROM xp_events WHERE user_id = $1 AND kind = 'battle_won' AND source_id = $2`, [w.id, String(b.id)]);
  assert.deepEqual(won.map(x => x.amount), [50]);
  assert.ok((await notesOf(w.id)).some(n => n.kind === 'battle_won'));
  assert.ok((await notesOf(l.id)).some(n => n.kind === 'battle_lost' && n.link === '/app/battles'));
  assert.equal((await api('POST', `/api/battles/${b.id}/dispute`, { token: l.userToken, body: { reason: 'Clearly cycled during a run' } })).status, 200);
  assert.equal((await api('POST', `/api/admin/battles/${b.id}/resolve`, { ...as('moderator'), body: { decision: 'overturn', reason: 'Cycling speed' } })).status, 200);
  const rev = await sql(`SELECT amount FROM xp_events WHERE user_id = $1 AND kind = 'reversal' AND source_id = $2`, [w.id, String(b.id)]);
  assert.deepEqual(rev.map(x => x.amount), [-50]);
  assert.ok((await notesOf(l.id)).some(n => n.kind === 'dispute_resolved' && n.title === 'Your dispute was accepted'));
});

test('notifications: reporters hear back when their report is resolved', { skip: (!V10 || !V8 || !V9) && 'needs v8, v9 and v10' }, async () => {
  const notes = await notesOf(mod7.r1.id);
  assert.ok(notes.some(n => n.kind === 'report_resolved' && /took action/.test(n.body)), JSON.stringify(notes));
});

t8('rankings: weekly XP ranking matches the ledger, hides suspended players, paginates', async () => {
  const r = await api('GET', '/api/rankings?period=week&metric=xp&limit=50', { token: p8.a.userToken });
  assert.equal(r.status, 200);
  assert.equal(r.body.available, true);
  const me = r.body.items.find(i => i.id === p8.a.id);
  assert.ok(me, 'ranked');
  assert.equal(me.value, await xpOf(p8.a.id));
  assert.equal(r.body.me.rank, me.rank);
  const values = r.body.items.map(i => i.value);
  assert.deepEqual(values, [...values].sort((x, y) => y - x));
  assert.ok(!JSON.stringify(r.body).includes('email'));
  // Suspended players are hidden from public rankings.
  await sql(`UPDATE users SET status = 'suspended' WHERE id = $1`, [p8.a.id]);
  const hidden = await api('GET', '/api/rankings?period=week&metric=xp&limit=50');
  assert.ok(!hidden.body.items.some(i => i.id === p8.a.id));
  await sql(`UPDATE users SET status = 'active' WHERE id = $1`, [p8.a.id]);
  // Distance ranking counts verified activities only.
  const dist = await api('GET', '/api/rankings?period=week&metric=distance&limit=50');
  const [db] = await sql(`SELECT COUNT(DISTINCT r.user_id)::int n FROM runs r JOIN users u ON u.id = r.user_id
                          WHERE r.verification_status = 'verified' AND r.created_at >= date_trunc('week', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                            AND COALESCE(u.status, 'active') = 'active' AND r.distance_meters > 0`);
  assert.equal(dist.body.total, db.n);
  const pageA = await api('GET', '/api/rankings?period=week&metric=xp&limit=2&offset=0');
  const pageB = await api('GET', '/api/rankings?period=week&metric=xp&limit=2&offset=2');
  assert.equal(pageA.body.items.length, 2);
  assert.ok(pageB.body.items.every(i => !pageA.body.items.some(a => a.id === i.id)));
  assert.equal((await api('GET', '/api/rankings?period=year')).status, 400);
  assert.equal((await api('GET', '/api/rankings?period=season')).status, 404, 'no active season yet');
  assert.equal((await api('GET', '/api/rankings?period=month&metric=password')).body.metric, 'xp', 'unknown metric falls back');
});

t8('seasons: only seasons.manage, no overlaps, live then finalized standings', async () => {
  assert.equal((await api('GET', '/api/admin/seasons', as('moderator'))).status, 403);
  const now = Date.now();
  const bad = await api('POST', '/api/admin/seasons', { ...as('admin'), body: { name: 'Bad', startsAt: new Date(now).toISOString(), endsAt: new Date(now - 1000).toISOString() } });
  assert.equal(bad.status, 400);
  const s = await api('POST', '/api/admin/seasons', { ...as('admin'), body: { name: 'Season Test', startsAt: new Date(now - 3600e3).toISOString(), endsAt: new Date(now + 30 * 86400e3).toISOString() } });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  assert.equal(s.body.state, 'active');
  const clash = await api('POST', '/api/admin/seasons', { ...as('admin'), body: { name: 'Clash', startsAt: new Date(now + 86400e3).toISOString(), endsAt: new Date(now + 40 * 86400e3).toISOString() } });
  assert.equal(clash.body.code, 'OVERLAP');
  assert.equal((await api('PATCH', `/api/admin/seasons/${s.body.id}`, { ...as('admin'), body: { startsAt: new Date(now - 7200e3).toISOString() } })).body.code, 'STARTED');
  const pub = await api('GET', '/api/seasons');
  assert.equal(pub.body.current.id, s.body.id);
  const live = await api('GET', '/api/rankings?period=season&metric=xp&limit=50');
  assert.equal(live.status, 200);
  assert.equal(live.body.season.state, 'active');
  assert.ok(live.body.items.length > 0);
  assert.equal((await api('POST', `/api/admin/seasons/${s.body.id}/finalize`, as('admin'))).body.code, 'NOT_ENDED');
  // End the season (fixture), then finalize.
  await sql(`UPDATE seasons SET ends_at = NOW() + interval '1 second' WHERE id = $1`, [s.body.id]);
  await new Promise(r => setTimeout(r, 1500));
  const fin = await api('POST', `/api/admin/seasons/${s.body.id}/finalize`, as('admin'));
  assert.equal(fin.status, 200, JSON.stringify(fin.body));
  assert.equal(fin.body.participants, live.body.total);
  const top = (await sql(`SELECT user_id, rank, xp FROM season_standings WHERE season_id = $1 ORDER BY rank LIMIT 1`, [s.body.id]))[0];
  assert.equal(top.rank, 1);
  assert.ok((await notesOf(top.user_id)).some(n => n.kind === 'season_final' && /You finished #1/.test(n.body)));
  const frozen = await api('GET', `/api/rankings?period=season&season=${s.body.id}&metric=xp`);
  assert.equal(frozen.body.season.state, 'finalized');
  assert.equal(frozen.body.items[0].id, top.user_id);
  assert.equal((await api('POST', `/api/admin/seasons/${s.body.id}/finalize`, as('admin'))).body.code, 'ALREADY_FINAL');
  assert.equal((await sql(`SELECT COUNT(*)::int n FROM admin_audit_log WHERE action LIKE 'season.%' AND target_id = $1`, [String(s.body.id)]))[0].n, 2);
});

t8('notifications: inbox is private, paginated, and can be marked read', async () => {
  const mine = await api('GET', '/api/me/notifications?limit=2', { token: p8.a.userToken });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.items.length, 2);
  assert.ok(mine.body.nextCursor && mine.body.unread >= 2);
  const other = await makePlayer('nosy');
  const tryOthers = await api('POST', '/api/me/notifications/read', { token: other.userToken, body: { ids: mine.body.items.map(n => n.id) } });
  assert.equal(tryOthers.body.updated, 0, 'cannot mark someone else’s notifications');
  const one = await api('POST', '/api/me/notifications/read', { token: p8.a.userToken, body: { ids: [mine.body.items[0].id] } });
  assert.equal(one.body.updated, 1);
  const count = await api('GET', '/api/me/notifications/unread-count', { token: p8.a.userToken });
  assert.equal(count.body.unread, mine.body.unread - 1);
  await api('POST', '/api/me/notifications/read', { token: p8.a.userToken, body: { all: true } });
  assert.equal((await api('GET', '/api/me/notifications/unread-count', { token: p8.a.userToken })).body.unread, 0);
  assert.equal((await api('POST', '/api/me/notifications/read', { token: p8.a.userToken, body: {} })).status, 400);
  assert.equal((await api('GET', '/api/me/notifications')).status, 401);
});

t8('campaigns: preview, confirm the count, deliver in-app, keep history', async () => {
  assert.equal((await api('POST', '/api/admin/campaigns/preview', { ...as('analyst'), body: { audience: {} } })).status, 403);
  const pv = await api('POST', '/api/admin/campaigns/preview', { ...as('admin'), body: { audience: { activeDays: 7, minLevel: 2 } } });
  assert.equal(pv.status, 200, JSON.stringify(pv.body));
  assert.ok(pv.body.recipients >= 1);
  assert.equal(pv.body.pushDisabled, true);
  const [db] = await sql(`SELECT COUNT(*)::int n FROM users u WHERE COALESCE(u.status, 'active') = 'active'
      AND (EXISTS (SELECT 1 FROM runs r WHERE r.user_id = u.id AND r.created_at > NOW() - interval '7 days') OR EXISTS (SELECT 1 FROM posts p WHERE p.user_id = u.id AND p.created_at > NOW() - interval '7 days'))
      AND (SELECT COALESCE(SUM(amount), 0) FROM xp_events x WHERE x.user_id = u.id) >= 100`);
  assert.equal(pv.body.recipients, db.n, 'preview count matches the database');
  const body = { title: 'Weekend challenge', body: 'Double up this weekend!', link: '/leaderboard', audience: { activeDays: 7, minLevel: 2 } };
  assert.equal((await api('POST', '/api/admin/campaigns', { ...as('admin'), body })).body.code, 'AUDIENCE_CHANGED', 'count must be confirmed');
  assert.equal((await api('POST', '/api/admin/campaigns', { ...as('admin'), body: { ...body, link: 'https://evil.example', expectedRecipients: pv.body.recipients } })).status, 400);
  const sent = await api('POST', '/api/admin/campaigns', { ...as('admin'), body: { ...body, expectedRecipients: pv.body.recipients } });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.recipients, pv.body.recipients);
  assert.equal(sent.body.pushDisabled, true);
  const delivered = await sql(`SELECT COUNT(*)::int n FROM notifications WHERE campaign_id = $1 AND kind = 'campaign'`, [sent.body.id]);
  assert.equal(delivered[0].n, pv.body.recipients);
  assert.ok((await notesOf(p8.a.id)).some(n => n.title === 'Weekend challenge' && n.link === '/leaderboard'));
  const hist = await api('GET', '/api/admin/campaigns', as('admin'));
  assert.equal(hist.body.items[0].id, sent.body.id);
  assert.equal(hist.body.items[0].created_by_name.length > 0, true);
  assert.equal((await sql(`SELECT COUNT(*)::int n FROM admin_audit_log WHERE action = 'campaign.send' AND target_id = $1`, [String(sent.body.id)]))[0].n, 1);
});

t8('xp backfill script: dry run by default, idempotent when applied', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = path.join(here, '..', 'scripts', 'backfill-xp.js');
  const p = await makePlayer('legacy');
  await sql(`INSERT INTO runs (user_id, route_points, distance_meters, activity_type) VALUES ($1, '[]', 4200, 'run')`, [p.id]); // pre-verification row
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: DB_URL }, encoding: 'utf8' });
  const dry = run();
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /dry run/i);
  assert.equal(await xpOf(p.id), 0);
  assert.equal(run('--apply').status, 0);
  assert.equal(await xpOf(p.id), 52, '10 + 4.2 km × 10');
  assert.equal(run('--apply').status, 0);
  assert.equal(await xpOf(p.id), 52, 'second run awards nothing');
});

test('before migrate-v10: progression endpoints say they are unavailable and gameplay still works', { skip: V10 && 'only runs without migrate-v10' }, async () => {
  const p = await makePlayer('prev10');
  const r = await api('POST', '/api/runs', { token: p.userToken, body: { routePoints: loop({ lat: ARENA6.lat - 0.7 }), activityType: 'run' } });
  assert.equal(r.status, 201);
  assert.equal((await api('GET', '/api/rankings?period=week')).body.available, false);
  assert.equal((await api('GET', '/api/me/progress', { token: p.userToken })).body.available, false);
  assert.equal((await api('GET', '/api/me/notifications', { token: p.userToken })).body.available, false);
  staff.admin.adminToken = (await adminLogin(staff.admin)).body.token;
  assert.equal((await api('GET', '/api/admin/seasons', as('admin'))).body.code, 'PROGRESSION_MIGRATION_PENDING');
});

// ─── Security hardening and account controls (Phase 9) ──────────────────────

const V11 = !process.env.SKIP_V11; // the suite also runs against a database without migrate-v11
const ALLOWED_ORIGIN = 'https://web.test.example'; // CORS_ORIGINS of the test server
const raw = (url, init = {}) => fetch(BASE + url, init);
const p9 = {};
/** Fails fast instead of hanging the whole suite when an expected event never arrives. */
const within = (promise, label, ms = 8000) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timed out waiting for ' + label)), ms))]);
const bcrypt9 = require('bcryptjs');
const PW_HASH9 = bcrypt9.hashSync(PW, 4); // low cost: test speed only
/**
 * Password account created directly in the throwaway database (test fixture), so the
 * suite stays under the real per-IP registration limit (20 per 15 minutes from 127.0.0.1).
 */
async function makePwAccount(label, role = null) {
  const id = 'usr_t9_' + uniq() + uniq();
  const email = `${label}_${uniq()}@test.local`;
  await sql(
    `INSERT INTO users (id, email, display_name, character_type, color, password_hash) VALUES ($1, $2, $3, 'scout', '#00BFFF', $4)`,
    [id, email, label + ' ' + uniq(), PW_HASH9]
  );
  if (role) await sql('UPDATE users SET admin_role = $2 WHERE id = $1', [id, role]);
  return { id, email, userToken: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' }) };
}

test('security headers on API responses; admin console gets its own CSP; spoofed proxy headers are ignored', async () => {
  const r = await raw('/api/feed', { headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(r.headers.get('strict-transport-security'), null, 'X-Forwarded-Proto is not trusted without TRUST_PROXY');
  const admin = await raw('/admin/');
  assert.match(admin.headers.get('content-security-policy') || '', /script-src 'self'/);
  assert.match(admin.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
});

test('errors: malformed JSON, oversized bodies, unknown routes and database errors reveal nothing internal', async () => {
  const bad = await raw('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":' });
  assert.equal(bad.status, 400);
  const badBody = await bad.json();
  assert.equal(badBody.code, 'BAD_JSON');
  assert.doesNotMatch(JSON.stringify(badBody), /at |SyntaxError|node_modules/);
  const big = await raw('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'x'.repeat(1_100_000) }) });
  assert.equal(big.status, 413);
  const nf = await api('GET', '/api/no-such-route');
  assert.equal(nf.status, 404);
  assert.equal(nf.body.code, 'NOT_FOUND');
  // A database error (text compared with an integer column) used to return Postgres's own message.
  const dbErr = await api('GET', '/api/posts/not-a-number/comments');
  assert.equal(dbErr.status, 500);
  assert.equal(dbErr.body.error, 'Something went wrong. Please try again.');
  assert.doesNotMatch(JSON.stringify(dbErr.body), /syntax|integer|postgres|relation/i);
});

test('CORS: allow-listed origins only for browsers; native clients (no Origin) unaffected', async () => {
  const none = await raw('/api/feed');
  assert.equal(none.status, 200, 'no Origin header: the Android app');
  const ok = await raw('/api/feed', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  assert.match(ok.headers.get('vary') || '', /Origin/);
  const evil = await raw('/api/feed', { headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal((await evil.json()).code, 'ORIGIN_NOT_ALLOWED');
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const pre = await raw('/api/posts', { method: 'OPTIONS', headers: { Origin: ALLOWED_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-methods') || '', /POST/);
  assert.match((pre.headers.get('access-control-allow-headers') || '').toLowerCase(), /authorization/);
  const preEvil = await raw('/api/posts', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(preEvil.status, 403);
  // WebSockets: a page on another site cannot open a live connection.
  const blocked = await new Promise((resolve) => {
    const s = ioClient(BASE, { transports: ['websocket'], extraHeaders: { Origin: 'https://evil.example' }, reconnection: false, timeout: 5000 });
    s.on('connect', () => { s.close(); resolve(false); });
    s.on('connect_error', () => { s.close(); resolve(true); });
  });
  assert.ok(blocked, 'socket from a disallowed origin refused');
  const allowed = ioClient(BASE, { transports: ['websocket'], extraHeaders: { Origin: ALLOWED_ORIGIN }, reconnection: false, timeout: 5000 });
  await new Promise((resolve, reject) => { allowed.on('connect', resolve); allowed.on('connect_error', reject); });
  allowed.close();
});

test('rate limits: per-account post limit with Retry-After; other players unaffected', async () => {
  const spammer = await makePwAccount('spammer', null);
  for (let i = 0; i < 30; i++) {
    const r = await api('POST', '/api/posts', { token: spammer.userToken, body: { content: `post ${i}` } });
    assert.equal(r.status, 201, `post ${i}: ${JSON.stringify(r.body)}`);
  }
  const res = await raw('/api/posts', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${spammer.userToken}` }, body: JSON.stringify({ content: 'one too many' }) });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'RATE_LIMITED');
  assert.ok(Number(res.headers.get('retry-after')) > 0);
  const other = await api('POST', '/api/posts', { token: B.token, body: { content: 'still fine' } });
  assert.equal(other.status, 201, 'limits are per account, not shared');
});

test('sessions: website tokens last 12 hours, app tokens 30 days', async () => {
  const web = await api('POST', '/api/auth/login', { body: { email: alice.email, password: alice.password, client: 'web' } });
  const app = await api('POST', '/api/auth/login', { body: { email: alice.email, password: alice.password } });
  const w = jwt.decode(web.body.token);
  const a = jwt.decode(app.body.token);
  assert.equal(w.exp - w.iat, 12 * 3600);
  assert.equal(a.exp - a.iat, 30 * 86400);
});

test('change password: needs the current password, signs out other devices, keeps this one', async () => {
  p9.cp = await makePwAccount('changer', null);
  const second = (await api('POST', '/api/auth/login', { body: { email: p9.cp.email, password: PW } })).body.token;
  const wrong = await api('POST', '/api/auth/change-password', { token: p9.cp.userToken, body: { currentPassword: 'nope-nope', newPassword: 'brandnew123' } });
  assert.equal(wrong.status, 403, 'not 401: a typo must not sign the website out');
  assert.equal(wrong.body.code, 'WRONG_PASSWORD');
  assert.equal((await api('POST', '/api/auth/change-password', { token: p9.cp.userToken, body: { currentPassword: PW, newPassword: '123' } })).status, 400);
  assert.equal((await api('POST', '/api/auth/change-password', { token: p9.cp.userToken, body: { currentPassword: PW, newPassword: 'x'.repeat(200) } })).status, 400);
  const ok = await api('POST', '/api/auth/change-password', { token: p9.cp.userToken, body: { currentPassword: PW, newPassword: 'brandnew123', client: 'web' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.otherSessionsSignedOut, V11);
  assert.equal((await api('GET', '/api/auth/me', { token: ok.body.token })).status, 200, 'the new token works');
  const old = await api('GET', '/api/auth/me', { token: second });
  if (V11) {
    assert.equal(old.status, 401);
    assert.equal(old.body.code, 'TOKEN_REVOKED');
  } else {
    assert.equal(old.status, 200, 'before migrate-v11 other sessions continue (and the response says so)');
  }
  assert.equal((await api('POST', '/api/auth/login', { body: { email: p9.cp.email, password: PW } })).status, 401, 'old password refused');
  assert.equal((await api('POST', '/api/auth/login', { body: { email: p9.cp.email, password: 'brandnew123' } })).status, 200);
  // Throttled: 5 attempts per 15 minutes per account (2 used above).
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await api('POST', '/api/auth/change-password', { token: ok.body.token, body: { currentPassword: 'guess' + i, newPassword: 'another123' } })).status);
  assert.deepEqual(codes, [403, 403, 403, 429]);
});

test('log out everywhere: every token and live connection of the account ends', { skip: !V11 && 'needs migrate-v11' }, async () => {
  const u = await makePwAccount('everywhere', null);
  const phone = (await api('POST', '/api/auth/login', { body: { email: u.email, password: PW } })).body.token;
  const sock = await connect(phone);
  sock.emit('playerJoin', { userId: u.id, displayName: 'Everywhere', characterType: 'scout', color: '#00BFFF' });
  const dropped = new Promise((r) => sock.on('disconnect', r));
  const r = await api('POST', '/api/auth/logout-all', { token: u.userToken });
  assert.equal(r.status, 200);
  await within(dropped, 'socket disconnect');
  for (const t of [u.userToken, phone]) {
    const me = await api('GET', '/api/auth/me', { token: t });
    assert.equal(me.status, 401);
    assert.equal(me.body.code, 'TOKEN_REVOKED');
  }
  const again = ioClient(BASE, { transports: ['websocket'], auth: { token: phone }, reconnection: false, timeout: 5000 });
  assert.equal((await within(new Promise((res) => again.on('auth:error', res)), 'auth:error')).code, 'TOKEN_REVOKED', 'reconnects only as a spectator');
  again.close();
  const fresh = await api('POST', '/api/auth/login', { body: { email: u.email, password: PW } });
  assert.equal(fresh.status, 200);
  assert.equal((await api('GET', '/api/auth/me', { token: fresh.body.token })).status, 200, 'signing in again works');
});

test('log out everywhere also ends admin console sessions', { skip: !V11 && 'needs migrate-v11' }, async () => {
  // Reuses the analyst's existing admin session: the suite is close to the real admin
  // sign-in limit (30 per IP per 15 minutes), which this test must not raise.
  const session = staff.analyst.adminToken;
  assert.equal((await api('GET', '/api/admin/session', { token: session })).status, 200);
  assert.equal((await api('POST', '/api/auth/logout-all', { token: staff.analyst.userToken })).status, 200);
  const after = await api('GET', '/api/admin/session', { token: session });
  assert.equal(after.status, 401);
  assert.equal(after.body.code, 'ADMIN_SESSION_REVOKED');
  const otherAdmin = await api('GET', '/api/admin/session', as('super_admin'));
  assert.equal(otherAdmin.status, 200, 'other admins are unaffected');
});

test('before migrate-v11: log out everywhere says it is unavailable and changes nothing', { skip: V11 && 'only runs without migrate-v11' }, async () => {
  const u = await makePwAccount('prev11', null);
  const r = await api('POST', '/api/auth/logout-all', { token: u.userToken });
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'SESSIONS_MIGRATION_PENDING');
  assert.equal((await api('GET', '/api/auth/me', { token: u.userToken })).status, 200);
});

test('socket: joining cannot rename a player or bypass validation; malformed updates are ignored', async () => {
  const u = await makePwAccount('joiner', null);
  const stored = (await sql('SELECT display_name, character_type, color FROM users WHERE id = $1', [u.id]))[0];
  const s = await connect(u.userToken);
  const seen = new Promise((r) => s.on('livePlayersUpdate', (list) => { const me = list.find((p) => p.userId === u.id); if (me) r(me); }));
  s.emit('playerJoin', { userId: u.id, displayName: 'Renamed '.repeat(80), characterType: '<script>', color: 'red;background:url(x)' });
  const me = await within(seen, 'livePlayersUpdate');
  assert.equal(me.displayName, stored.display_name, 'live map shows the stored name');
  assert.equal(me.color, stored.color);
  const after = (await sql('SELECT display_name, character_type, color FROM users WHERE id = $1', [u.id]))[0];
  assert.deepEqual(after, stored, 'database row unchanged');
  for (const bad of [null, {}, { point: null }, { point: { latitude: 'x', longitude: 1 } }, { point: { latitude: 999, longitude: 0 } }, { point: { latitude: 1, longitude: 2 }, speedKmh: -5 }]) {
    s.emit('locationUpdate', bad);
  }
  for (let i = 0; i < 150; i++) s.emit('runStart', {}); // flood: excess events are dropped
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await raw('/health')).status, 200, 'server still healthy');
  s.close();
});

test('delete account: confirmation, password re-check, staff refused', async () => {
  const u = await makePwAccount('careful', null);
  assert.equal((await api('POST', '/api/me/delete-account', { token: u.userToken, body: { password: PW } })).body.code, 'CONFIRMATION_REQUIRED');
  assert.equal((await api('POST', '/api/me/delete-account', { token: u.userToken, body: { confirm: 'delete', password: PW } })).body.code, 'CONFIRMATION_REQUIRED');
  assert.equal((await api('POST', '/api/me/delete-account', { token: u.userToken, body: { confirm: 'DELETE' } })).body.code, 'PASSWORD_REQUIRED');
  const wrong = await api('POST', '/api/me/delete-account', { token: u.userToken, body: { confirm: 'DELETE', password: 'not-it' } });
  assert.equal(wrong.status, 403);
  assert.equal((await sql('SELECT COUNT(*)::int n FROM users WHERE id = $1', [u.id]))[0].n, 1, 'nothing deleted');
  assert.equal((await api('POST', '/api/me/delete-account', { token: A.token, body: { confirm: 'DELETE', password: PW, userId: u.id } })).status, 403, 'cannot target another account');
  const staffer = await makePwAccount('staff-del', 'support');
  const st = await api('POST', '/api/me/delete-account', { token: staffer.userToken, body: { confirm: 'DELETE', password: PW } });
  assert.equal(st.status, 409);
  assert.equal(st.body.code, 'ADMIN_ACCOUNT');
  // Google-only account (no password): needs a fresh Google sign-in.
  const g = await makePlayer('google-only');
  assert.equal((await api('POST', '/api/me/delete-account', { token: g.userToken, body: { confirm: 'DELETE' } })).body.code, 'REAUTH_REQUIRED');
  assert.equal((await api('POST', '/api/me/delete-account', { token: g.userToken, body: { confirm: 'DELETE', idToken: 'not-a-google-token' } })).body.code, 'REAUTH_FAILED');
  assert.equal((await sql('SELECT COUNT(*)::int n FROM users WHERE id = $1', [g.id]))[0].n, 1);
});

test("delete account: removes the player and their data, keeps others' records, signs out everywhere", async () => {
  const u = await makePwAccount('leaver', null);
  const phone = (await api('POST', '/api/auth/login', { body: { email: u.email, password: PW } })).body.token;
  const run = await api('POST', '/api/runs', { token: u.userToken, body: { routePoints: loop({ lat: ARENA6.lat - 0.9 }), activityType: 'run', claim: { color: '#00BFFF' } } });
  assert.equal(run.status, 201);
  const zoneIds = (await sql('SELECT id FROM territories WHERE owner_id = $1', [u.id])).map((r) => r.id);
  assert.ok(zoneIds.length >= 1, 'claimed a zone');
  const post = (await api('POST', '/api/posts', { token: u.userToken, body: { content: 'bye soon' } })).body;
  const alicePost = (await api('POST', '/api/posts', { token: A.token, body: { content: 'Alice stays' } })).body;
  await api('POST', `/api/posts/${alicePost.id}/comments`, { token: u.userToken, body: { content: 'nice run' } });
  await api('POST', `/api/posts/${alicePost.id}/like`, { token: u.userToken });
  await api('POST', `/api/posts/${post.id}/comments`, { token: A.token, body: { content: 'Alice comments on the leaver' } });
  await api('POST', '/api/followers/follow', { token: u.userToken, body: { followingId: A.id } });
  await api('POST', '/api/followers/follow', { token: A.token, body: { followingId: u.id } });
  if (V8) {
    await sql(
      `INSERT INTO battles (attacker_id, defender_id, winner_id, loser_id, outcome, rule, attacker_value, defender_value, attacker_zone, defender_zone)
       VALUES ($1, $2, $1, $2, 'attacker_won', 'test', 2, 1, $3::jsonb, $4::jsonb)`,
      [u.id, A.id, JSON.stringify({ id: 'z1', ownerId: u.id, polygon: [{ latitude: 1, longitude: 2 }], areaSquareMeters: 10 }), JSON.stringify({ id: 'z2', ownerId: A.id, polygon: [{ latitude: 3, longitude: 4 }], areaSquareMeters: 12 })]
    );
  }
  if (V10 && V8) assert.ok((await sql('SELECT COUNT(*)::int n FROM xp_events WHERE user_id = $1', [u.id]))[0].n > 0, 'had XP');
  const before = (await sql('SELECT (SELECT COUNT(*)::int FROM runs WHERE user_id = $1) runs, (SELECT COUNT(*)::int FROM posts WHERE user_id = $1) posts', [u.id]))[0];
  assert.ok(before.posts >= 2, 'own post plus server-generated activity posts');
  const sock = await connect(phone);
  const dropped = new Promise((r) => sock.on('disconnect', r));

  const del = await api('POST', '/api/me/delete-account', { token: u.userToken, body: { confirm: 'DELETE', password: PW } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(del.body.deleted, true);
  assert.equal(del.body.removed.activities, before.runs);
  assert.equal(del.body.removed.posts, before.posts);
  assert.equal(del.body.removed.comments, 1);
  assert.equal(del.body.removed.likes, 1);
  assert.equal(del.body.removed.follows, 2);
  assert.equal(del.body.photos, 'not_configured', 'storage purge is off unless enabled');
  await within(dropped, 'socket disconnect');

  const count = async (q, p = [u.id]) => (await sql(q, p))[0].n;
  assert.equal(await count('SELECT COUNT(*)::int n FROM users WHERE id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM runs WHERE user_id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM territories WHERE owner_id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM posts WHERE user_id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM comments WHERE user_id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM likes WHERE user_id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM followers WHERE follower_id = $1 OR following_id = $1'), 0);
  assert.equal(await count('SELECT COUNT(*)::int n FROM comments WHERE post_id = $1', [post.id]), 0, 'comments on the deleted post go with it');
  assert.equal(await count('SELECT COUNT(*)::int n FROM posts WHERE id = $1', [alicePost.id]), 1, 'the other player keeps their post');
  if (V10) {
    for (const t of ['xp_events', 'user_achievements', 'notifications']) assert.equal(await count(`SELECT COUNT(*)::int n FROM ${t} WHERE user_id = $1`), 0, t);
  }
  if (V8) {
    const b = (await sql('SELECT attacker_zone, defender_zone FROM battles WHERE attacker_id = $1', [u.id]))[0];
    assert.deepEqual(b.attacker_zone.polygon, [], 'the deleted player zone outline is erased');
    assert.equal(b.attacker_zone.redacted, true);
    assert.equal(b.defender_zone.polygon.length, 1, 'the opponent record is untouched');
  }
  if (V11) {
    const rec = await sql('SELECT method, actor_id, removed, storage_status, completed_at, to_jsonb(r)::text AS raw FROM account_deletion_requests r WHERE user_id = $1', [u.id]);
    assert.equal(rec.length, 1);
    assert.equal(rec[0].method, 'self_service');
    assert.equal(rec[0].actor_id, null);
    assert.equal(rec[0].storage_status, 'not_configured');
    assert.ok(rec[0].completed_at);
    assert.ok(!rec[0].raw.includes(u.email) && !rec[0].raw.includes('leaver'), 'no email or name in the record');
  }
  // Every session of the deleted account is dead, and it is gone from public views.
  for (const t of [u.userToken, phone]) {
    const me = await api('GET', '/api/auth/me', { token: t });
    assert.equal(me.status, 401);
    assert.equal(me.body.code, 'ACCOUNT_DELETED');
  }
  assert.equal((await api('POST', '/api/posts', { token: phone, body: { content: 'ghost' } })).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { body: { email: u.email, password: PW } })).status, 401);
  const territories = (await api('GET', '/territories')).body;
  assert.ok(Array.isArray(territories) && !territories.some((t) => zoneIds.includes(t.id)), 'zones gone from the map');
  assert.equal((await api('GET', `/api/profile/${u.id}`)).status, 404);
  // The email is free again for a brand-new account.
  assert.equal(await count('SELECT COUNT(*)::int n FROM users WHERE lower(email) = lower($1)', [u.email]), 0);
});

test('admin deletion uses the same removal and leaves a deletion record', async () => {
  const victim = await makePwAccount('admindel', null);
  await api('POST', '/api/posts', { token: victim.userToken, body: { content: 'to be removed' } });
  const r = await api('DELETE', `/api/admin/user/${victim.id}`, { ...as('super_admin'), body: { reason: 'Requested by email' } });
  assert.equal(r.status, 200);
  assert.equal((await sql('SELECT COUNT(*)::int n FROM posts WHERE user_id = $1', [victim.id]))[0].n, 0);
  assert.equal((await api('GET', '/api/auth/me', { token: victim.userToken })).body.code, 'ACCOUNT_DELETED');
  const log = await sql(`SELECT details FROM admin_audit_log WHERE action = 'user.delete' AND target_id = $1`, [victim.id]);
  assert.equal(log[0].details.removed.posts, 1);
  if (V11) {
    const rec = await sql('SELECT method, actor_id FROM account_deletion_requests WHERE user_id = $1', [victim.id]);
    assert.deepEqual(rec, [{ method: 'admin', actor_id: staff.super_admin.id }]);
  }
});

test('admin sign-out ends that admin session immediately (not when the token expires)', async () => {
  const token = staff.support.adminToken;
  assert.equal((await api('GET', '/api/admin/session', { token })).status, 200);
  assert.equal((await api('POST', '/api/admin/session/logout', { token })).status, 200);
  assert.equal((await api('GET', '/api/admin/session', { token })).status, 401, 'signed-out token refused');
  assert.equal((await api('POST', '/api/admin/session/refresh', { token })).status, 401, 'and cannot be renewed');
  assert.equal((await api('GET', '/api/admin/session', as('super_admin'))).status, 200, 'other sessions unaffected');
});
