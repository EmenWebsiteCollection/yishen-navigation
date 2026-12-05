import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildScreenshotCacheKey,
  CACHE_TTL_MS,
  CACHE_TTL_SECONDS,
  createScreenshotHandler,
  normalizeCacheTarget,
  sanitizeScreenshotPayload,
} from '../../workers/functions/screenshot.mjs';
import { getStore, setEnv } from '../../workers/lib/blobs.mjs';

test('截图缓存键规范化且不携带原始 URL，保留路径与查询参数区分', async () => {
  assert.equal(
    normalizeCacheTarget('HTTPS://Example.COM:443/path?a=1#section'),
    'https://example.com/path?a=1'
  );
  const keyA = await buildScreenshotCacheKey('https://8.8.8.8/page?id=1#top');
  const keyB = await buildScreenshotCacheKey('HTTPS://8.8.8.8:443/page?id=1#bottom');
  const keyC = await buildScreenshotCacheKey('https://8.8.8.8/page?id=2');

  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyC);
  assert.match(keyA, /^shot:v2:[0-9a-f]{64}$/);
  assert.equal(keyA.includes('8.8.8.8'), false);
  assert.equal(keyA.includes('page'), false);
});

test('截图响应白名单只保留展示所需最小字段', () => {
  const sanitized = sanitizeScreenshotPayload({
    status: 'success',
    data: {
      screenshot: { url: 'https://example.invalid/shot.png', width: 1280, height: 720, type: 'png', extraSecret: 'drop' },
      headers: { 'set-cookie': 'secret' },
      author: 'drop',
    },
    extra: '应被剥离',
  });
  assert.deepEqual(sanitized, {
    status: 'success',
    data: {
      screenshot: { url: 'https://example.invalid/shot.png', width: 1280, height: 720, type: 'png' },
    },
  });
});

test('内存后备存储：保留期内复用白名单缓存，到期后显式清理并重新抓取', async (t) => {
  setEnv({});
  let currentTime = 1_700_000_000_000;
  const target = 'https://8.8.8.8/screenshot-memory-contract';
  const cacheKey = await buildScreenshotCacheKey(target);
  const store = getStore('screenshots');
  await store.delete(cacheKey);
  t.after(() => store.delete(cacheKey));

  let calls = 0;
  const handler = createScreenshotHandler({
    now: () => currentTime,
    fetchImpl: async () => {
      calls++;
      return Response.json({
        status: 'success',
        data: { screenshot: { url: `https://example.invalid/shot-${calls}.png` } },
        extra: '不应落盘',
      });
    },
  });

  const req = () => new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`);

  const cold = await handler(req());
  assert.equal(cold.status, 200);
  assert.deepEqual(await cold.json(), {
    status: 'success',
    data: { screenshot: { url: 'https://example.invalid/shot-1.png' } },
    cached: false,
  });

  // 保留期内命中缓存
  currentTime += 60_000;
  const warm = await handler(req());
  assert.equal(warm.status, 200);
  assert.deepEqual(await warm.json(), {
    status: 'success',
    data: { screenshot: { url: 'https://example.invalid/shot-1.png' } },
    cached: true,
  });
  assert.equal(calls, 1);

  // 验证落盘元数据带有真实 TTL 且不含 extra
  const meta = await store.getMetadata(cacheKey);
  assert.equal(meta?.metadata?.ttlSeconds, CACHE_TTL_SECONDS);
  const rawStored = await store.get(cacheKey, { type: 'json' });
  assert.equal('extra' in rawStored.data, false);

  // 超过 TTL 后应清理旧缓存并重新回源
  currentTime += CACHE_TTL_MS;
  const refreshed = await handler(req());
  assert.equal(refreshed.status, 200);
  assert.deepEqual(await refreshed.json(), {
    status: 'success',
    data: { screenshot: { url: 'https://example.invalid/shot-2.png' } },
    cached: false,
  });
  assert.equal(calls, 2);
});

test('持久 KV 存储：写入带 expirationTtl，过期时显式 delete，并清理旧版明文键', async () => {
  const kvBacking = new Map();
  const putParams = [];
  const deletedKeys = [];

  const fakeKv = {
    async get(key) {
      return kvBacking.has(key) ? kvBacking.get(key) : null;
    },
    async put(key, value, params) {
      putParams.push({ key, params });
      kvBacking.set(key, value);
    },
    async delete(key) {
      deletedKeys.push(key);
      kvBacking.delete(key);
    },
  };

  setEnv({ CACHE: fakeKv });

  let currentTime = 1_700_000_000_000;
  const target = 'https://8.8.8.8/screenshot-kv-contract';
  const legacyKey = `shot:${target}`;
  const v2Key = await buildScreenshotCacheKey(target);

  // 预置旧版明文缓存记录
  await getStore('screenshots').set(legacyKey, JSON.stringify({
    fetchedAt: currentTime,
    data: { status: 'success', data: { screenshot: { url: 'https://example.invalid/legacy.png' } } },
  }));

  let calls = 0;
  const handler = createScreenshotHandler({
    now: () => currentTime,
    fetchImpl: async () => {
      calls++;
      return Response.json({
        status: 'success',
        data: { screenshot: { url: `https://example.invalid/kv-${calls}.png` } },
        leaked: 'strip-me',
      });
    },
  });

  const req = () => new Request(`https://worker.invalid/screenshot?url=${encodeURIComponent(target)}`);

  // 首次访问不应复用旧版明文键，且应清理旧键并写入带 expirationTtl 的 v2 键
  const res1 = await handler(req());
  assert.equal(res1.status, 200);
  assert.deepEqual(await res1.json(), {
    status: 'success',
    data: { screenshot: { url: 'https://example.invalid/kv-1.png' } },
    cached: false,
  });
  assert.equal(deletedKeys.includes(`screenshots:${legacyKey}`), true);
  assert.equal(kvBacking.has(`screenshots:${legacyKey}`), false);
  const v2Put = putParams.find((p) => p.key === `screenshots:${v2Key}`);
  assert.equal(v2Put?.params?.expirationTtl, CACHE_TTL_SECONDS);

  // 推进时钟超过 TTL：读取时触发显式 delete 并回源
  currentTime += CACHE_TTL_MS + 1;
  const res2 = await handler(req());
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), {
    status: 'success',
    data: { screenshot: { url: 'https://example.invalid/kv-2.png' } },
    cached: false,
  });
  assert.equal(deletedKeys.includes(`screenshots:${v2Key}`), true);
  assert.equal(calls, 2);

  setEnv({});
});
