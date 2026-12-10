import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';

let server;
let baseUrl;

before(async () => {
  // Keep these development API checks independent of local .env settings.
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.PORT = '5000';
  process.env.FRONTEND_URL = 'http://127.0.0.1:5173';
  const { default: app } = await import('../dist/app.js');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
  }
});

test('health responds without authentication or a database', async () => {
  const response = await fetch(`${baseUrl}/api/v1/health`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await response.json(), {
    status: 'ok',
    service: 'Textile Trace Backend',
  });
});

test('application mounts product routes and keeps parser failures uncacheable', async () => {
  const path = `${baseUrl}/api/v1/organisations/aaaaaaaaaaaaaaaaaaaaaaaa/products`;
  assert.equal((await fetch(path)).status, 401);
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid' });
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('the application mounts auth routes and keeps malformed auth responses uncacheable', async () => {
  const protectedResponse = await fetch(`${baseUrl}/api/v1/auth/me`);
  assert.equal(protectedResponse.status, 401);
  assert.equal(protectedResponse.headers.get('cache-control'), 'no-store');
  for (const endpoint of ['register', 'login']) {
    const response = await fetch(`${baseUrl}/api/v1/auth/${endpoint}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid',
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: { message: 'Invalid request or malformed JSON body.' } });
  }
  const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST' });
  assert.equal(logout.status, 401);
});

for (const origin of ['http://127.0.0.1:5173', 'http://localhost:5173']) {
  test(`allows frontend origin ${origin} and preflight`, async () => {
    const response = await fetch(`${baseUrl}/api/v1/health`, { headers: { Origin: origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);

    const preflight = await fetch(`${baseUrl}/api/v1/health`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  });
}

test('rejects an unapproved origin with a JSON error', async () => {
  const response = await fetch(`${baseUrl}/api/v1/health`, {
    headers: { Origin: 'https://unapproved.example' },
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.deepEqual(await response.json(), { error: { message: 'Origin is not allowed by CORS.' } });
});

test('unknown API routes return a meaningful JSON 404', async () => {
  const response = await fetch(`${baseUrl}/api/v1/missing`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: { message: 'Route not found: GET /api/v1/missing' },
  });
});

test('malformed JSON is handled centrally', async () => {
  const response = await fetch(`${baseUrl}/api/v1/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid',
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: { message: 'Invalid request or malformed JSON body.' },
  });
});

test('oversized JSON bodies return a JSON 413', async () => {
  const response = await fetch(`${baseUrl}/api/v1/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'x'.repeat(1024 * 1024) }),
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), {
    error: { message: 'Request body exceeds the 1 MB limit.' },
  });
});
