import test from 'node:test';
import assert from 'node:assert/strict';
import { BASELINE_SECURITY_HEADERS, applyWorkerHeaders } from '../../workers/lib/security-headers.mjs';
import worker from '../../workers/index.mjs';

test('#247 applyWorkerHeaders 补齐安全基线响应头且不覆盖业务 Content-Type / Cache-Control', () => {
  const original = new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      Vary: 'Accept-Encoding',
    },
  });

  const wrapped = applyWorkerHeaders(original, {
    'Access-Control-Allow-Origin': 'https://example.github.io',
    Vary: 'Origin',
  });

  for (const [key, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
    assert.equal(wrapped.headers.get(key), value);
  }
  assert.equal(wrapped.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(wrapped.headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal(wrapped.headers.get('Access-Control-Allow-Origin'), 'https://example.github.io');
  assert.equal(wrapped.headers.get('Vary'), 'Accept-Encoding, Origin');
});

test('#247 Worker 在 OPTIONS、/health 与 404 错误响应上均返回基线安全头', async () => {
  const env = { ALLOWED_ORIGINS: 'https://yishen.example.com' };

  const preflight = await worker.fetch(
    new Request('https://worker.example.com/data-proxy', {
      method: 'OPTIONS',
      headers: { Origin: 'https://yishen.example.com' },
    }),
    env,
    {}
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(preflight.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://yishen.example.com');

  const health = await worker.fetch(
    new Request('https://worker.example.com/health', {
      method: 'GET',
      headers: { Origin: 'https://yishen.example.com' },
    }),
    env,
    {}
  );
  assert.equal(health.status, 200);
  for (const [key, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
    assert.equal(health.headers.get(key), value);
  }

  const missing = await worker.fetch(
    new Request('https://worker.example.com/unknown-route', {
      method: 'GET',
      headers: { Origin: 'https://yishen.example.com' },
    }),
    env,
    {}
  );
  assert.equal(missing.status, 404);
  for (const [key, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
    assert.equal(missing.headers.get(key), value);
  }
});
