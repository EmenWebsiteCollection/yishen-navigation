// src/services/yili-chat-logic.js
// Issue #254：看板郎个人记忆开关纯逻辑（便于 Node 单测与组件复用）

export const YILI_MEMORY_KEY = 'yili-memory-enabled';

/**
 * 判断服务端/客户端是否允许使用个人记忆。
 * 未显式关闭时默认开启（兼容老客户端）；显式传 false / 'off' / 'false' / 0 时关闭。
 */
export function normalizeMemoryEnabled(value) {
  if (value === false || value === 0) return false;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'off' || v === 'false' || v === '0') return false;
  }
  return true;
}

export function shouldUsePersonalMemory({ memoryEnabled = true, userId = null, idToken = null } = {}) {
  return Boolean(userId && idToken && normalizeMemoryEnabled(memoryEnabled));
}

export function readMemoryEnabled(storage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return true;
    return normalizeMemoryEnabled(storage.getItem(YILI_MEMORY_KEY));
  } catch {
    return true;
  }
}

export function writeMemoryEnabled(storage, enabled) {
  try {
    if (!storage) return { ok: false, error: '当前浏览器不支持本地存储' };
    if (enabled) {
      if (typeof storage.removeItem === 'function') storage.removeItem(YILI_MEMORY_KEY);
    } else if (typeof storage.setItem === 'function') {
      storage.setItem(YILI_MEMORY_KEY, 'off');
    }
    return { ok: true, error: '' };
  } catch {
    return { ok: false, error: '记忆开关保存失败，当前浏览器限制了本地存储' };
  }
}

export function buildYiliChatPayload(messages, authCtx, memoryEnabled, persona = '') {
  const body = { messages, persona };
  if (authCtx) {
    body.userId = authCtx.userId;
    body.idToken = authCtx.idToken;
    body.memoryEnabled = Boolean(memoryEnabled);
  }
  return body;
}
