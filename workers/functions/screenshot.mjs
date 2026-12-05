// workers/functions/screenshot.mjs
// 截图代理：接收前端发来的目标 URL，由服务端转发给 Microlink（api.microlink.io），
// 避免浏览器直连第三方服务（隐私面 + 便于服务端限流/加密钥）。
//
// 缓存契约（#255）：
// 1. 最小化白名单存储：仅缓存展示所需字段（status + data.screenshot.{url,width,height,type}），不留存上游无关元数据。
// 2. 不可读规范化键：对 URL 做规范化（协议/主机小写、去除默认端口与 fragment、保留路径与查询参数区分）后取 SHA-256，键格式为 `shot:v2:<hex>`。
// 3. 真实到期清理：写入时同步传递 `ttlSeconds` 给持久 KV（expirationTtl）和内存兜底存储，读取命中过期记录时显式删除。
// 4. 旧缓存迁移与失效：若发现旧版明文键 `shot:<target>`，不复用也不续期，尽力删除后按 v2 契约回源重建。
import { getStore } from '../lib/blobs.mjs';
import { lookupAll } from '../lib/dns.mjs';
import { isIP, isPrivateIP } from '../lib/ip.mjs';

// 说明：服务端环境变量不用 VITE_ 前缀（VITE_ 会被打进前端包，见 #117）
export const CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 小时
export const CACHE_TTL_MS = CACHE_TTL_SECONDS * 1000;
const CACHE_SCHEMA_VERSION = 2;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
  });
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  let subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    const { webcrypto } = await import('node:crypto');
    subtle = webcrypto.subtle;
  }
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 规范化目标 URL：
 * - 统一协议与主机名小写
 * - 去掉默认端口（http:80 / https:443）与客户端 fragment（#...）
 * - 保留路径与查询参数，避免不同页面被误合并
 */
export function normalizeCacheTarget(rawUrl) {
  const parsed = new URL(rawUrl);
  parsed.protocol = parsed.protocol.toLowerCase();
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
 * 生成不携带原始输入内容的不可读缓存键（SHA-256）。
 */
export async function buildScreenshotCacheKey(rawUrl) {
  const canonical = normalizeCacheTarget(rawUrl);
  const hex = await sha256Hex(canonical);
  return `shot:v${CACHE_SCHEMA_VERSION}:${hex}`;
}

/**
 * 仅保留展示所需的最小白名单字段，剥离上游扩展字段与敏感元数据。
 */
export function sanitizeScreenshotPayload(raw) {
  const shot = raw?.data?.screenshot;
  if (raw?.status !== 'success' || typeof shot?.url !== 'string' || !/^https?:\/\//.test(shot.url)) {
    return null;
  }
  const minimalShot = { url: shot.url };
  if (Number.isFinite(shot.width)) minimalShot.width = shot.width;
  if (Number.isFinite(shot.height)) minimalShot.height = shot.height;
  if (typeof shot.type === 'string' && shot.type.length <= 32) minimalShot.type = shot.type;
  return {
    status: 'success',
    data: {
      screenshot: minimalShot,
    },
  };
}

// ── SSRF 防护：DNS 解析后检查是否为私有/保留/链路本地地址（#117） ──
// 判定逻辑在 lib/ip.mjs（Workers 没有 node:net），DNS 解析走 lib/dns.mjs 的 DoH。
async function checkTargetUrl(target, lookupAllImpl = lookupAll) {
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return { ok: false, error: 'URL 格式无效' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { ok: false, error: '仅支持 http/https 协议' };
  }
  const host = parsed.hostname.toLowerCase();
  if (isIP(host)) {
    return isPrivateIP(host)
      ? { ok: false, error: '不允许访问内网地址' }
      : { ok: true, host, ips: [host] };
  }
  try {
    const ips = await lookupAllImpl(host);
    if (ips.length === 0) return { ok: false, error: '域名无法解析' };
    if (ips.some((ip) => isPrivateIP(ip))) {
      return { ok: false, error: '不允许访问内网地址' };
    }
    return { ok: true, host, ips };
  } catch {
    return { ok: false, error: '域名无法解析' };
  }
}

export function createScreenshotHandler({
  now = () => Date.now(),
  fetchImpl = (...args) => globalThis.fetch(...args),
  getStoreImpl = getStore,
  lookupAllImpl = lookupAll,
} = {}) {
  return async (req) => {
    if (req.method !== 'GET') return json({ error: 'Method Not Allowed' }, 405);

    const u = new URL(req.url);
    const target = u.searchParams.get('url');
    if (!target || !/^https?:\/\//.test(target)) {
      return json({ error: '缺少有效的 url 参数' }, 400);
    }

    // SSRF 防护：DNS 解析 + 私有地址检查
    const check = await checkTargetUrl(target, lookupAllImpl);
    if (!check.ok) return json({ error: check.error }, 403);

    // 尝试获取存储（持久 KV 或本地内存后备）
    let store = null;
    try {
      store = getStoreImpl('screenshots');
    } catch (_) { /* 存储不可用则跳过缓存 */ }

    const cacheKey = await buildScreenshotCacheKey(target);
    const legacyKey = `shot:${target}`;
    const currentTime = now();

    if (store) {
      try {
        const cached = await store.get(cacheKey, { type: 'json' });
        if (cached) {
          const isValidVersion = cached.schemaVersion === CACHE_SCHEMA_VERSION;
          const isFresh =
            typeof cached.fetchedAt === 'number' &&
            typeof cached.expiresAt === 'number' &&
            currentTime >= cached.fetchedAt &&
            currentTime < cached.expiresAt &&
            currentTime - cached.fetchedAt < CACHE_TTL_MS;
          const sanitizedCached = isValidVersion ? sanitizeScreenshotPayload(cached.data) : null;

          if (isFresh && sanitizedCached) {
            return json({ ...sanitizedCached, cached: true });
          }

          // 已过期或格式不合规：从存储中显式删除，避免无限留存
          try {
            await store.delete(cacheKey);
          } catch (_) { /* 清理失败不阻断回源展示 */ }
        }

        // 旧版明文键迁移失效：不复用旧缓存也不续期，尽力删除旧键
        try {
          const legacyEntry = await store.get(legacyKey, { type: 'json' });
          if (legacyEntry !== null && legacyEntry !== undefined) {
            await store.delete(legacyKey);
          }
        } catch (_) { /* 旧键清理失败不阻断正常展示 */ }
      } catch (_) { /* 忽略缓存读失败 */ }
    }

    const MICROLINK_API =
      process.env.SCREENSHOT_API_URL || process.env.VITE_SCREENSHOT_API_URL || 'https://api.microlink.io/';

    const params = new URLSearchParams({
      url: target,
      screenshot: 'true',
      fullPage: 'false',
      waitUntil: 'load',
      delay: '2000',
      force: 'true',
      viewport: '1280x720',
      width: '1280',
      height: '720',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 18000);

    try {
      const res = await fetchImpl(`${MICROLINK_API}?${params.toString()}`, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!res.ok) return json({ error: `Microlink 请求失败: HTTP ${res.status}` }, 502);
      const rawData = await res.json();
      const minimalData = sanitizeScreenshotPayload(rawData);
      if (!minimalData) {
        return json({ error: 'Microlink 返回异常' }, 502);
      }

      if (store) {
        const fetchedAt = now();
        const record = {
          schemaVersion: CACHE_SCHEMA_VERSION,
          fetchedAt,
          expiresAt: fetchedAt + CACHE_TTL_MS,
          data: minimalData,
        };
        try {
          await store.set(cacheKey, JSON.stringify(record), {
            metadata: {
              ttlSeconds: CACHE_TTL_SECONDS,
              schemaVersion: CACHE_SCHEMA_VERSION,
            },
          });
        } catch (_) { /* 缓存写失败不阻断展示 */ }
      }
      return json({ ...minimalData, cached: false });
    } catch (err) {
      clearTimeout(timeoutId);
      console.error('screenshot 代理失败:', err.message);
      return json({ error: '截图失败，请稍后重试' }, 500);
    }
  };
}

export default createScreenshotHandler();
