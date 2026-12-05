// workers/lib/screenshot-cache.mjs
// Issue #255：截图缓存最小化存储、真实到期清理与旧缓存迁移契约

export const SCREENSHOT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const SCREENSHOT_CACHE_TTL_SECONDS = Math.ceil(SCREENSHOT_CACHE_TTL_MS / 1000);
const CACHE_SCHEMA_VERSION = 2;

function isSafeHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 规范化截图目标 URL：
 * - 统一协议与主机名小写
 * - 去除默认端口（http:80 / https:443）与不参与服务端渲染的 hash 片段
 * - 严格保留路径与查询参数顺序/值，避免误合并不同页面内容
 */
export function normalizeScreenshotUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || '').trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http/https 协议');
  }
  parsed.hostname = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }
  parsed.hash = '';
  return parsed.href;
}

/**
 * 生成不携带原始 URL 明文的不可读缓存键（SHA-256 hex）。
 */
export async function buildScreenshotCacheKey(rawUrl) {
  const normalized = normalizeScreenshotUrl(rawUrl);
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `v2:shot:${hex}`;
}

export function legacyScreenshotCacheKey(rawUrl) {
  return `shot:${rawUrl}`;
}

/**
 * 白名单裁剪：只保留前端展示截图所需的最小字段，丢弃第三方响应中的冗余/未知字段。
 */
export function minimizeScreenshotPayload(upstream) {
  if (!upstream || upstream.status !== 'success') return null;
  const shot = upstream.data?.screenshot;
  if (!shot || !isSafeHttpUrl(shot.url)) return null;

  const minimalShot = { url: shot.url.trim() };
  if (Number.isFinite(shot.width) && shot.width > 0) minimalShot.width = Math.round(shot.width);
  if (Number.isFinite(shot.height) && shot.height > 0) minimalShot.height = Math.round(shot.height);
  if (typeof shot.type === 'string' && shot.type.length <= 32) minimalShot.type = shot.type;
  if (Number.isFinite(shot.size) && shot.size >= 0) minimalShot.size = Math.round(shot.size);

  const data = { screenshot: minimalShot };
  if (typeof upstream.data?.title === 'string' && upstream.data.title.trim()) {
    data.title = upstream.data.title.trim().slice(0, 200);
  }
  if (isSafeHttpUrl(upstream.data?.url)) {
    data.url = upstream.data.url.trim();
  }

  return { status: 'success', data };
}

export async function writeScreenshotCache(
  store,
  rawUrl,
  upstream,
  { now = () => Date.now(), ttlMs = SCREENSHOT_CACHE_TTL_MS } = {}
) {
  if (!store) return { written: false, data: null };
  const minimal = minimizeScreenshotPayload(upstream);
  if (!minimal) return { written: false, data: null };

  const currentMs = now();
  const safeTtlMs = Math.max(1000, Math.min(Number(ttlMs) || SCREENSHOT_CACHE_TTL_MS, SCREENSHOT_CACHE_TTL_MS));
  const expiresAt = currentMs + safeTtlMs;
  const ttlSeconds = Math.max(1, Math.ceil(safeTtlMs / 1000));
  const key = await buildScreenshotCacheKey(rawUrl);

  const record = {
    v: CACHE_SCHEMA_VERSION,
    fetchedAt: currentMs,
    expiresAt,
    data: minimal,
  };
  await store.set(key, JSON.stringify(record), {
    metadata: { ttlSeconds, expiresAt, version: CACHE_SCHEMA_VERSION },
  });
  return { written: true, key, expiresAt, data: minimal };
}

/**
 * 读取截图缓存：
 * 1. 先查 v2 哈希键；若过期或格式异常则立即真实删除
 * 2. 若未命中，再检查旧版 `shot:<url>` 键：
 *    - 无论是否有效都删除旧键
 *    - 若仍在原剩余 TTL 内且字段合法，则按「剩余 TTL（不延期）」迁移到 v2 键并复用
 */
export async function readScreenshotCache(
  store,
  rawUrl,
  { now = () => Date.now(), ttlMs = SCREENSHOT_CACHE_TTL_MS } = {}
) {
  if (!store) return { hit: false, migrated: false, data: null };
  const currentMs = now();
  const v2Key = await buildScreenshotCacheKey(rawUrl);

  try {
    const cached = await store.get(v2Key, { type: 'json' });
    if (cached) {
      const expiresAt = Number(cached.expiresAt);
      const minimal = minimizeScreenshotPayload(cached.data);
      if (Number.isFinite(expiresAt) && expiresAt > currentMs && minimal) {
        return { hit: true, migrated: false, key: v2Key, data: minimal };
      }
      await store.delete(v2Key).catch(() => {});
    }
  } catch {
    // 忽略单次缓存读取异常，降级为回源
  }

  // 安全迁移 / 失效旧键（仅兼容历史 `shot:<rawUrl>`）
  const legacyKey = legacyScreenshotCacheKey(rawUrl);
  try {
    const legacy = await store.get(legacyKey, { type: 'json' });
    if (!legacy) return { hit: false, migrated: false, data: null };

    // 无论是否过期，立即清理明文旧键
    await store.delete(legacyKey).catch(() => {});

    const fetchedAt = Number(legacy.fetchedAt);
    const remainingMs = Number.isFinite(fetchedAt) ? fetchedAt + ttlMs - currentMs : 0;
    if (remainingMs <= 0) {
      return { hit: false, migrated: false, expiredLegacy: true, data: null };
    }

    const minimal = minimizeScreenshotPayload(legacy.data);
    if (!minimal) {
      return { hit: false, migrated: false, data: null };
    }

    await writeScreenshotCache(store, rawUrl, minimal, {
      now: () => currentMs,
      ttlMs: remainingMs,
    }).catch(() => {});

    return { hit: true, migrated: true, key: v2Key, data: minimal };
  } catch {
    return { hit: false, migrated: false, data: null };
  }
}
