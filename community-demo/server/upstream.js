// community-demo/server/upstream.js
// Issue #256：社区上游认证与对象存储的截止时间、取消传播与资源清理契约。
// 覆盖请求发送与响应读取全过程，严格区分超时(504)、取消(499)与上游不可用(503)，
// 且绝不对变更状态的上游调用做盲目自动重试。
import { Problem } from "./storage.js";

export const UPSTREAM_DEADLINES_MS = {
  authRead: 8000,
  authMutate: 10000,
  authLogout: 4000,
  storageRead: 15000,
  storageWrite: 20000,
  storageDelete: 8000,
};

export function resolveDeadlineMs(rawValue, fallbackMs) {
  const n = Number(rawValue);
  if (Number.isFinite(n) && n >= 10 && n <= 120000) return Math.round(n);
  return fallbackMs;
}

function linkAbortSignals(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let canceledByCaller = false;

  const onExternalAbort = () => {
    canceledByCaller = true;
    controller.abort(externalSignal.reason || new DOMException("Canceled", "AbortError"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      canceledByCaller = true;
      controller.abort(externalSignal.reason || new DOMException("Canceled", "AbortError"));
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Upstream deadline exceeded", "TimeoutError"));
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  };

  return {
    signal: controller.signal,
    cleanup,
    isTimedOut: () => timedOut,
    isCanceledByCaller: () => canceledByCaller,
  };
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason || new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason || new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

function classifyFailure(error, guard, { timeoutMessage, canceledMessage, unavailableMessage }) {
  if (error instanceof Problem) return error;
  if (guard.isCanceledByCaller()) return new Problem(499, canceledMessage);
  if (guard.isTimedOut() || error?.name === "TimeoutError") return new Problem(504, timeoutMessage);
  if (error?.name === "AbortError") return new Problem(499, canceledMessage);
  return new Problem(503, unavailableMessage);
}

async function readBodyBytes(response, signal) {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  const onAbort = () => {
    reader.cancel(signal.reason || new DOMException("Aborted", "AbortError")).catch(() => {});
  };

  if (signal) {
    if (signal.aborted) {
      await reader.cancel(signal.reason || new DOMException("Aborted", "AbortError")).catch(() => {});
      throw signal.reason || new DOMException("Aborted", "AbortError");
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    for (;;) {
      const { done, value } = await raceWithAbort(reader.read(), signal);
      if (done) break;
      if (value && value.byteLength) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    try {
      reader.releaseLock();
    } catch {
      // 忽略已取消/已关闭的 reader 释放异常
    }
  }

  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * 发起受截止时间与取消信号约束的上游 fetch，并在同一截止时间内完成可选响应体读取。
 * - readMode: 'json' | 'bytes' | 'none' | 'stream'
 *   - 'json'/'bytes'/'none'：在同一截止时间内读完/关闭响应体，结束后立即释放定时器与监听
 *   - 'stream'：返回 response，由调用方负责流消费；若响应头超时或取消则自动关闭流
 */
export async function upstreamFetch(
  url,
  options = {},
  {
    timeoutMs = 10000,
    signal,
    readMode = "none",
    timeoutMessage = "上游服务响应超时，请稍后重试。",
    canceledMessage = "请求已取消。",
    unavailableMessage = "上游服务暂时不可用，请稍后重试。",
  } = {}
) {
  const guard = linkAbortSignals(timeoutMs, signal);
  let response = null;

  try {
    response = await raceWithAbort(
      fetch(url, { ...options, signal: guard.signal }),
      guard.signal
    );

    if (readMode === "stream") {
      return response;
    }

    if (readMode === "json") {
      let data = null;
      if (response.status !== 204) {
        const bytes = await readBodyBytes(response, guard.signal);
        const text = new TextDecoder().decode(bytes);
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
        }
      } else {
        await response.body?.cancel?.().catch(() => {});
      }
      return { response, data };
    }

    if (readMode === "bytes") {
      const bytes = await readBodyBytes(response, guard.signal);
      return { response, bytes };
    }

    // readMode === 'none'：显式排空/关闭未读取的响应体，避免连接泄漏
    await response.body?.cancel?.().catch(() => {});
    return { response, data: null };
  } catch (error) {
    await response?.body?.cancel?.().catch(() => {});
    throw classifyFailure(error, guard, {
      timeoutMessage,
      canceledMessage,
      unavailableMessage,
    });
  } finally {
    guard.cleanup();
  }
}
