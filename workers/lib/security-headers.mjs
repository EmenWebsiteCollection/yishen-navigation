// workers/lib/security-headers.mjs
// Issue #247：Cloudflare Worker API 统一响应安全头（基线加固，不覆盖业务 Content-Type / Cache-Control）。

export const BASELINE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
});

function mergeVaryHeader(headers, value) {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', value);
    return;
  }
  const items = existing
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!items.some((s) => s.toLowerCase() === value.toLowerCase())) {
    items.push(value);
    headers.set('Vary', items.join(', '));
  }
}

export function applyWorkerHeaders(response, extraHeaders = {}) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (key.toLowerCase() === 'vary') {
      mergeVaryHeader(headers, value);
    } else {
      headers.set(key, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
