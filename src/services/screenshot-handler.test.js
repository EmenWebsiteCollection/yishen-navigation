import assert from 'node:assert/strict';
import { test } from 'node:test';
import screenshot, { createScreenshotHandler } from '../../workers/functions/screenshot.mjs';
import { getStore, setClock, setEnv } from '../../workers/lib/blobs.mjs';
import {
  buildScreenshotCacheKey,
  legacyScreenshotCacheKey,
  normalizeScreenshotUrl,
} from '../../workers/lib/screenshot-cache.mjs';

test('截图代理冷缓存与热缓存返回一致的最小化白名单响应且不泄露原始 URL 键名', async (t) => {
  setEnv({});
  setClock(() => Date.now());
  const target = 'https://8.8.8.8/screenshot-regression?page=2';
  const v2Key = await buildScreenshotCacheKey(target);
  const store = getStore('screenshots');
  await store.delete(v2Key);
  t.after(() => store.delete(v2Key));

  const upstream = {
    status: 'success',
    data: {
      screenshot: { url: 'https://example.invalid/shot.png', width: 1280, height: 720, type: 'png' },
      title: '示例站点',
      url: target,
      headers: { 'set-cookie': 'secret=1' },
    },
    extra: '应被白名单裁掉的第三方扩展字段',
  };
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

  const expectedMinimal = {
    status: 'success',
    data: {
      screenshot: { url: 'https://example.invalid/shot.png', width: 1280, height: 720, type: 'png' },
      title: '示例站点',
      url: target,
    },
  };
  assert.deepEqual(await cold.json(), { cached: false, ...expectedMinimal });
  assert.deepEqual(await warm.json(), { cached: true, ...expectedMinimal });
  assert.equal(calls, 1);

  // 缓存键不可读且不含明文输入 URL
  assert.equal(v2Key.includes('8.8.8.8'), false);
  assert.equal(v2Key.includes('page=2'), false);
  assert.ok(store.keys().includes(v2Key));
  // 内存缓存中保存的 JSON 也不含被裁剪字段
  const stored = await store.get(v2Key, { type: 'json' });
  assert.equal('headers' in stored.data.data, false);
  assert.equal('extra' in stored.data, false);
});

test('Issue #255：可控时钟验证内存后备存储与持久 KV 均真实过期并清理', async (t) => {
  let nowMs = 1_700_000_000_000;
  const now = () => nowMs;
  setClock(now);
  t.after(() => {
    setEnv({});
    setClock(() => Date.now());
  });

  const ttlMs = 60_000;
  const handler = createScreenshotHandler({ now, ttlMs });
  const target = 'https://8.8.8.8/expiry-check';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({
      status: 'success',
      data: { screenshot: { url: `https://example.invalid/shot-${calls}.png` } },
    });
  });

  // 1) 内存后备存储
  setEnv({});
  const memStore = getStore('screenshots');
  const v2Key = await buildScreenshotCacheKey(target);
  await memStore.delete(v2Key);

  const r1 = await handler(new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`));
  assert.equal((await r1.json()).cached, false);
  const r2 = await handler(new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`));
  assert.equal((await r2.json()).cached, true);
  assert.equal(calls, 1);

  // 推进时钟至过期后，purgeExpired 真实删除并触发回源
  nowMs += ttlMs + 1;
  assert.ok(memStore.purgeExpired(nowMs) >= 1);
  assert.equal(memStore.keys().includes(v2Key), false);
  const r3 = await handler(new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`));
  assert.equal((await r3.json()).cached, false);
  assert.equal(calls, 2);

  // 2) 模拟持久 KV 存储：写入携带 expirationTtl，过期读取触发真实 kv.delete
  const kvMap = new Map();
  const kvPutMeta = [];
  const kvDeletes = [];
  const mockKv = {
    async get(k) { return kvMap.has(k) ? kvMap.get(k) : null; },
    async put(k, v, params) {
      kvMap.set(k, v);
      kvPutMeta.push({ k, params });
    },
    async delete(k) {
      kvDeletes.push(k);
      kvMap.delete(k);
    },
  };
  setEnv({ CACHE: mockKv });

  const kv1 = await handler(new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`));
  assert.equal((await kv1.json()).cached, false);
  assert.equal(kvPutMeta.at(-1)?.params?.expirationTtl, 60);

  nowMs += ttlMs + 1;
  const kvStore = getStore('screenshots');
  assert.equal(await kvStore.get(v2Key, { type: 'json' }), null);
  assert.ok(kvDeletes.includes(`screenshots:${v2Key}`));
  assert.equal(kvMap.has(`screenshots:${v2Key}`), false);
});

test('Issue #255：旧明文缓存迁移不延长原保留时长，且立即删除明文旧键', async (t) => {
  let nowMs = 1_700_100_000_000;
  const now = () => nowMs;
  setClock(now);
  setEnv({});
  t.after(() => setClock(() => Date.now()));

  const ttlMs = 100_000;
  const handler = createScreenshotHandler({ now, ttlMs });
  const target = 'https://8.8.8.8/legacy-migrate';
  const legacyKey = legacyScreenshotCacheKey(target);
  const v2Key = await buildScreenshotCacheKey(target);
  const store = getStore('screenshots');
  await store.delete(legacyKey);
  await store.delete(v2Key);

  // 写入 70 秒前的旧格式缓存（只剩 30 秒寿命，且含多余字段）
  await store.set(
    legacyKey,
    JSON.stringify({
      fetchedAt: nowMs - 70_000,
      data: {
        status: 'success',
        data: { screenshot: { url: 'https://example.invalid/legacy.png' }, leaked: 'bad' },
      },
    })
  );

  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCalls++;
    return Response.json({
      status: 'success',
      data: { screenshot: { url: 'https://example.invalid/fresh.png' } },
    });
  });

  // 命中旧缓存 → 迁移到 v2 键、删除旧键、裁掉多余字段、不触发回源
  const migrated = await handler(new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`));
  const migratedBody = await migrated.json();
  assert.equal(migratedBody.cached, true);
  assert.equal(migratedBody.data.screenshot.url, 'https://example.invalid/legacy.png');
  assert.equal('leaked' in migratedBody.data, false);
  assert.equal(fetchCalls, 0);
  assert.equal(await store.get(legacyKey, { type: 'json' }), null);

  // 经过 31 秒（超过原剩余的 30 秒，但远小于完整 100 秒 TTL）→ 必须过期，不可延长保留
  nowMs += 31_000;
  const afterExpiry = await handler(new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`));
  const freshBody = await afterExpiry.json();
  assert.equal(freshBody.cached, false);
  assert.equal(freshBody.data.screenshot.url, 'https://example.invalid/fresh.png');
  assert.equal(fetchCalls, 1);
});

test('Issue #255：URL 规范化折叠大小写/默认端口/hash，但保留不同查询参数区分', async () => {
  assert.equal(
    normalizeScreenshotUrl('HTTPS://EXAMPLE.COM:443/a/b?x=1#top'),
    'https://example.com/a/b?x=1'
  );
  const k1 = await buildScreenshotCacheKey('https://example.com/p?id=1');
  const k2 = await buildScreenshotCacheKey('https://example.com/p?id=2');
  const k3 = await buildScreenshotCacheKey('HTTPS://EXAMPLE.COM:443/p?id=1#sec');
  assert.notEqual(k1, k2);
  assert.equal(k1, k3);
});
