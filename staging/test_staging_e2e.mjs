import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { makeServer, NATIVE_APP_CLIENT_ID, NATIVE_APP_RESOURCE } from './friend-id-staging/server.mjs';
import { createApp } from '../friendx-app-api-candidate/server.mjs';
import { openTenantStore } from '../friendx-app-api-candidate/tenant-store.mjs';
import { createIntrospectAuthenticator, createStagingDay1Chat } from '../friendx-app-api-candidate/staging-server.mjs';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const pkceChallenge = (v) => b64u(createHash('sha256').update(v).digest());

function startMockLegacyChat() {
  const users = {
    alice: { id: 'u_alice_001', name: 'alice', pass: 'alice-staging-pass-1234', memberNo: 101 },
    bob: { id: 'u_bob_002', name: 'bob', pass: 'bob-staging-pass-5678', memberNo: 102 },
  };
  const tokens = new Map();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.url === '/api/stats') {
      return res.end(JSON.stringify({ registrationLimit: 1024, registrationLimited: true, registrationRemaining: 900, registrationOpen: true }));
    }
    if (req.method === 'POST' && req.url === '/api/login') {
      const u = users[body.name];
      if (!u || u.pass !== body.password) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'bad' })); }
      const tok = randomBytes(16).toString('hex');
      tokens.set(tok, u);
      return res.end(JSON.stringify({ id: u.id, name: u.name, token: tok, kind: 'human' }));
    }
    if (req.method === 'GET' && req.url === '/api/me') {
      const tok = (req.headers.authorization || '').replace(/^Bearer /, '');
      const u = tokens.get(tok);
      if (!u) { res.statusCode = 401; return res.end(JSON.stringify({ error: 'unauth' })); }
      return res.end(JSON.stringify({ id: u.id, name: u.name, kind: 'human', hasPassword: true, isUserAccount: true, banned: false, memberNo: u.memberNo, registeredAt: '2026-12-20T00:00:00Z' }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, users }));
  });
}

async function startDay1Worker(internalToken) {
  const port = await new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const proc = spawn('/opt/friend-day1/backend/.venv/bin/uvicorn', [
    'service:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'
  ], {
    cwd: '/opt/friendx-app/staging/day1-tenant',
    env: {
      ...process.env,
      DAY1_TENANT_INTERNAL_TOKEN: internalToken,
      DAY1_STAGING_MOCK_MODEL: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/health');
      if (r.ok) return { proc, url: 'http://127.0.0.1:' + port };
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill('SIGTERM');
  throw new Error('Day1 tenant worker failed to start');
}

class CookieJar {
  constructor() { this.map = new Map(); }
  add(headers) {
    const list = headers.getSetCookie ? headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(';');
      const idx = pair.indexOf('=');
      if (idx > 0) this.map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }
  header() { return [...this.map.entries()].map(([k, v]) => k + '=' + v).join('; '); }
}

async function pkceLogin(issuer, username, password, { badVerifier = false } = {}) {
  const jar = new CookieJar();
  const verifier = b64u(randomBytes(32));
  const challenge = pkceChallenge(verifier);
  const state = b64u(randomBytes(16));
  const nonce = b64u(randomBytes(16));
  const redirectUri = 'top.friendx.wrapper:/oauth/callback';

  const authUrl = new URL('/auth', issuer);
  authUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: NATIVE_APP_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'openid profile offline_access day1:read day1:chat',
    resource: NATIVE_APP_RESOURCE,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();

  let r = await fetch(authUrl, { redirect: 'manual' });
  jar.add(r.headers);
  assert.equal(r.status, 303);
  const interLoc = new URL(r.headers.get('location'), issuer);

  r = await fetch(interLoc, { headers: { Cookie: jar.header() }, redirect: 'manual' });
  jar.add(r.headers);
  assert.equal(r.status, 200);
  const html = await r.text();
  const m = /name="csrf"[^>]*value="([^"]+)"|value="([^"]+)"[^>]*name="csrf"/.exec(html);
  assert.ok(m, 'CSRF token present in login form');
  const csrf = m[1] || m[2];

  r = await fetch(interLoc.href + '/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header(), Origin: issuer },
    body: new URLSearchParams({ username, password, csrf }).toString(),
    redirect: 'manual',
  });
  jar.add(r.headers);
  assert.equal(r.status, 303);
  const resumeLoc = new URL(r.headers.get('location'), issuer);

  r = await fetch(resumeLoc, { headers: { Cookie: jar.header() }, redirect: 'manual' });
  jar.add(r.headers);
  assert.equal(r.status, 303);
  const cb = new URL(r.headers.get('location'));
  assert.equal(cb.searchParams.get('state'), state);
  const code = cb.searchParams.get('code');
  assert.ok(code, 'authorization code issued');

  r = await fetch(issuer + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: NATIVE_APP_CLIENT_ID,
      code,
      redirect_uri: redirectUri,
      code_verifier: badVerifier ? 'wrong-verifier-value-12345678901234567890' : verifier,
      resource: NATIVE_APP_RESOURCE,
    }).toString(),
  });
  return { status: r.status, body: await r.json() };
}

async function parseSSE(resp) {
  const txt = await resp.text();
  const events = [];
  for (const part of txt.split('\n\n')) {
    const line = part.split('\n').find((l) => l.startsWith('data: '));
    if (line) events.push(JSON.parse(line.slice(6)));
  }
  return events;
}

test('Staging Step 2 Milestone A: PKCE, Refresh, Revoke, Multi-User Isolation, Expiry & Rate Limit', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-staging-e2e-'));
  const legacy = await startMockLegacyChat();
  const internalToken = randomBytes(24).toString('base64url');
  const introspectSecret = randomBytes(24).toString('base64url');
  const worker = await startDay1Worker(internalToken);

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = privateKey.export({ format: 'jwk' });
  jwk.use = 'sig'; jwk.alg = 'RS256'; jwk.kid = 'test-kid-1';

  const fidPort = await new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const issuer = 'http://127.0.0.1:' + fidPort;

  const fid = makeServer({
    staging: true,
    issuer,
    legacy: 'http://127.0.0.1:' + legacy.port + '/',
    port: fidPort,
    db: path.join(tmpDir, 'fid.sqlite'),
    registration_enabled: false,
    account_center: { enabled: false },
    cookieKeys: [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')],
    introspection_secret: introspectSecret,
    accessTokenTTL: 2,
    refreshTokenTTL: 3600,
    jwks: { keys: [jwk] },
    clients: [{
      client_id: NATIVE_APP_CLIENT_ID,
      client_name: 'FriendX App',
      redirect_uris: ['top.friendx.wrapper:/oauth/callback'],
      token_endpoint_auth_method: 'none',
    }],
  });
  const fidHttp = await new Promise((resolve) => {
    const s = fid.app.listen(fidPort, '127.0.0.1', () => resolve(s));
  });

  const store = openTenantStore(path.join(tmpDir, 'tenants.sqlite'));
  const api = createApp({
    issuer,
    authenticate: createIntrospectAuthenticator({ friendIdBase: issuer, introspectionSecret: introspectSecret }),
    ensureUserWorkspace: (a) => store.ensureUserWorkspace(a),
    getMembership: (a) => store.getMembership(a),
    loadPrivate: ({ kind, issuer: iss, workspace, subject }) => kind === 'day1' ? store.loadPrivateDay1({ issuer: iss, workspace, subject }) : [],
    day1Tenant: store,
    day1Chat: createStagingDay1Chat({ store, workerUrl: worker.url, internalToken }),
    chatRateLimit: 3,
  });
  const apiPort = await new Promise((resolve) => {
    api.listen(0, '127.0.0.1', () => resolve(api.address().port));
  });
  const apiBase = 'http://127.0.0.1:' + apiPort;

  t.after(() => {
    api.close();
    store.close();
    fidHttp.close();
    fid.close();
    legacy.server.close();
    worker.proc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Missing / invalid token rejected
  assert.equal((await fetch(apiBase + '/v1/me')).status, 401);
  assert.equal((await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer invalid-token-123456' } })).status, 401);

  // 2. Wrong PKCE verifier rejected
  const badPkce = await pkceLogin(issuer, 'alice', legacy.users.alice.pass, { badVerifier: true });
  assert.equal(badPkce.status, 400);

  // 3. Alice & Bob PKCE login succeed with refresh_token
  const tokA = await pkceLogin(issuer, 'alice', legacy.users.alice.pass);
  assert.equal(tokA.status, 200);
  assert.ok(tokA.body.access_token && tokA.body.refresh_token);

  const tokB = await pkceLogin(issuer, 'bob', legacy.users.bob.pass);
  assert.equal(tokB.status, 200);
  assert.ok(tokB.body.access_token && tokB.body.refresh_token);

  // 4. First login auto-creates distinct personal workspaces
  const meA = await (await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer ' + tokA.body.access_token } })).json();
  const meB = await (await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).json();
  const wsA = meA.data.personal_workspace_id;
  const wsB = meB.data.personal_workspace_id;
  assert.ok(wsA && wsB && wsA !== wsB, 'distinct workspaces created');

  // 5. Alice chats and captures a private memory
  const chatAResp = await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokA.body.access_token, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ messages: [{ role: 'user', content: '你好，记住：我在做跨境独立站' }] }),
  });
  assert.equal(chatAResp.status, 200);
  const eventsA = await parseSSE(chatAResp);
  const doneA = eventsA.find((e) => e.type === 'done');
  assert.ok(doneA && doneA.payload.conversation_id && doneA.payload.reply.includes('跨境独立站'));
  const convA = doneA.payload.conversation_id;
  const memA = doneA.payload.captured_memories[0]?.id;
  assert.ok(memA, 'Alice memory persisted');

  // 6. Client-supplied custom_api_key rejected with 400
  const badFieldResp = await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokA.body.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], custom_api_key: 'forbidden' }),
  });
  assert.equal(badFieldResp.status, 400);

  // 7. Strict isolation: Bob CANNOT access Alice's workspace, conversation, or memory
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/conversations', { headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).status, 403);
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/conversations/' + convA + '/messages', { headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).status, 403);
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/memories', { headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).status, 403);
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/memories/' + memA, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).status, 403);
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokB.body.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'steal' }] }),
  })).status, 403);
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsB + '/day1/conversations/' + convA + '/messages', { headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).status, 404);
  assert.equal((await fetch(apiBase + '/v1/workspaces/' + wsB + '/day1/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokB.body.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversation_id: convA, messages: [{ role: 'user', content: 'probe' }] }),
  })).status, 404);

  const memBList = await (await fetch(apiBase + '/v1/workspaces/' + wsB + '/day1/memories', { headers: { Authorization: 'Bearer ' + tokB.body.access_token } })).json();
  assert.equal(memBList.data.count, 0);

  // 8. Access token expiry (TTL=2s) -> rejected with 401
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer ' + tokA.body.access_token } })).status, 401);

  // 9. Refresh token works and rotates
  const refResp = await fetch(issuer + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: NATIVE_APP_CLIENT_ID,
      refresh_token: tokA.body.refresh_token,
      resource: NATIVE_APP_RESOURCE,
    }).toString(),
  });
  assert.equal(refResp.status, 200);
  const tokA2 = await refResp.json();
  assert.ok(tokA2.access_token && tokA2.refresh_token && tokA2.refresh_token !== tokA.body.refresh_token);

  const msgsAResp = await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/conversations/' + convA + '/messages', {
    headers: { Authorization: 'Bearer ' + tokA2.access_token },
  });
  assert.equal(msgsAResp.status, 200);
  const msgsA = await msgsAResp.json();
  assert.equal(msgsA.data.messages.length, 2);

  // 10. Per-user chat rate limit (limit=3/min; Alice used 1 already, 2 more succeed, 4th -> 429)
  for (let i = 0; i < 2; i++) {
    const cr = await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/chat/stream', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + tokA2.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversation_id: convA, messages: [{ role: 'user', content: 'msg ' + i }] }),
    });
    assert.equal(cr.status, 200);
    await cr.text();
  }
  const rlResp = await fetch(apiBase + '/v1/workspaces/' + wsA + '/day1/chat/stream', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tokA2.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversation_id: convA, messages: [{ role: 'user', content: 'over limit' }] }),
  });
  assert.equal(rlResp.status, 429);

  // 11. Reusing consumed refresh token revokes grant
  const reuseResp = await fetch(issuer + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: NATIVE_APP_CLIENT_ID,
      refresh_token: tokA.body.refresh_token,
      resource: NATIVE_APP_RESOURCE,
    }).toString(),
  });
  assert.equal(reuseResp.status, 400);
  assert.equal((await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer ' + tokA2.access_token } })).status, 401);

  // 12. Explicit revocation invalidates Bob's tokens immediately
  const refBResp = await fetch(issuer + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: NATIVE_APP_CLIENT_ID,
      refresh_token: tokB.body.refresh_token,
      resource: NATIVE_APP_RESOURCE,
    }).toString(),
  });
  assert.equal(refBResp.status, 200);
  const tokB2 = await refBResp.json();
  assert.equal((await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer ' + tokB2.access_token } })).status, 200);

  const revResp = await fetch(issuer + '/token/revocation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: NATIVE_APP_CLIENT_ID, token: tokB2.refresh_token }).toString(),
  });
  assert.equal(revResp.status, 200);
  assert.equal((await fetch(apiBase + '/v1/me', { headers: { Authorization: 'Bearer ' + tokB2.access_token } })).status, 401);
});
