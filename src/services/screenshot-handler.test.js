import assert from 'node:assert/strict';
import { test } from 'node:test';
import screenshot from '../../workers/functions/screenshot.mjs';
import { getStore, setEnv } from '../../workers/lib/blobs.mjs';

test('截图代理冷缓存与热缓存保留相同的成功响应', async (t) => {
  setEnv({});
  const target = 'https://8.8.8.8/screenshot-regression';
  const key = `shot:${target}`;
  const store = getStore('screenshots');
  await store.delete(key);
  t.after(() => store.delete(key));
  const upstream = { status: 'success', data: { screenshot: { url: 'https://example.invalid/shot.png' } }, extra: '保留扩展字段' };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json(upstream);
  });
  const request = () => new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`);
  const cold = await screenshot(request());
  const warm = await screenshot(request());
  assert.equal(cold.status, 200);
  assert.equal(warm.status, 200);
  assert.deepEqual(await cold.json(), { cached: false, ...upstream });
  assert.deepEqual(await warm.json(), { cached: true, ...upstream });
  assert.equal(calls, 1);
});
