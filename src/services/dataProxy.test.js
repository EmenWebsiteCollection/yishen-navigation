import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// Node 无 Vite 环境；仅替换地址解析和构建变量，执行实际请求函数。
const source = (await readFile(new URL('./dataProxy.js', import.meta.url), 'utf8'))
  .replace("import { functionUrl } from './functionsBase.js';", "const functionUrl = (name) => 'https://worker.invalid/' + name;")
  .replaceAll('import.meta.env', '({})');
const { dataProxyFetch } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

test('公开读代理保留查询和成功数据', async (t) => {
  const body = { ok: true, cached: false, data: [{ id: 1 }], count: 1 };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).searchParams.get('limit'), '8');
    assert.equal(options.headers.Accept, 'application/json');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(body);
  });
  assert.deepEqual(await dataProxyFetch('new_works', { limit: 8 }), body);
});

test('公开读代理超时后拒绝，允许调用方进入降级', async (t) => {
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.equal(ms, 5000);
    return originalTimeout(10);
  });
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(dataProxyFetch('partitions'), { name: 'TimeoutError' });
  } finally {
    clearTimeout(keepAlive);
  }
});

test('公开读代理 HTTP 和业务错误继续抛出', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(dataProxyFetch('partitions'), /HTTP 503/);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({ ok: false, error: '不可用' }));
  await assert.rejects(dataProxyFetch('partitions'), /不可用/);
});
