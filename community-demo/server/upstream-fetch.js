// community-demo/server/upstream-fetch.js
// 社区上游认证与附件存储交互的截止时间、取消传播与资源清理契约（#256）：
// - 所有上游请求与响应体读取均受统一 deadline 约束，避免服务挂起。
// - 支持透传调用方 AbortSignal，取消后立即中止请求并清理计时器与未读响应流。
// - 明确区分上游超时（504）、调用方取消（499）与上游服务不可用（503），不将暂时不可用误判为 401 登录失效。
// - 不对改变状态的请求执行隐式自动重试。
import { Problem } from "./storage.js";

export const UPSTREAM_TIMEOUTS = Object.freeze({
  auth: 8_000,
  authLogout: 4_000,
  storageRead: 12_000,
  storageWrite: 20_000,
  storageDelete: 8_000,
});

export function resolveTimeoutMs(env, envKey, fallbackMs) {
  const raw = env?.[envKey];
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 50 && parsed <= 120_000 ? parsed : fallbackMs;
}

/**
 * 创建受截止时间与外部 AbortSignal 共同约束的请求控制器。
 */
export function createDeadlineController(timeoutMs, callerSignal = null) {
  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;
  let timer = null;

  const onCallerAbort = () => {
    callerAborted = true;
    controller.abort(callerSignal?.reason ?? new Error("caller_aborted"));
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  if (!controller.signal.aborted && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("upstream_timeout"));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    get timedOut() { return timedOut; },
    get callerAborted() { return callerAborted; },
    cleanup() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    },
  };
}

/**
 * 在截止时间与取消契约内发起单次 fetch（绝不隐式重试），并按约定错误分类抛出 Problem。
 */
export async function fetchWithDeadline(url, {
  timeoutMs,
  callerSignal = null,
  fetchImpl = globalThis.fetch,
  timeoutMessage = "上游服务响应超时，请稍后重试。",
  unavailableMessage = "上游服务暂时不可用，请稍后重试。",
  cancelledMessage = "请求已取消。",
  ...init
} = {}) {
  const deadline = createDeadlineController(timeoutMs, callerSignal);
  try {
    const response = await fetchImpl(url, { ...init, signal: deadline.signal });
    return { response, deadline };
  } catch (error) {
    deadline.cleanup();
    if (error instanceof Problem) throw error;
    if (deadline.callerAborted) throw new Problem(499, cancelledMessage);
    if (deadline.timedOut || error?.name === "AbortError") throw new Problem(504, timeoutMessage);
    throw new Problem(503, unavailableMessage);
  }
}

/**
 * 在同一截止时间内读取 JSON 响应体，超时或取消时立即取消未读响应流并释放计时器。
 */
export async function readJsonWithDeadline(response, deadline, {
  timeoutMessage = "上游服务响应超时，请稍后重试。",
  unavailableMessage = "上游服务返回异常，请稍后重试。",
  cancelledMessage = "请求已取消。",
} = {}) {
  try {
    const abortPromise = new Promise((_, reject) => {
      if (deadline.signal.aborted) {
        reject(deadline.signal.reason ?? new Error("aborted"));
        return;
      }
      deadline.signal.addEventListener(
        "abort",
        () => reject(deadline.signal.reason ?? new Error("aborted")),
        { once: true }
      );
    });
    return await Promise.race([response.json(), abortPromise]);
  } catch (error) {
    try { await response.body?.cancel?.(); } catch { /* 忽略流取消异常 */ }
    if (error instanceof Problem) throw error;
    if (deadline.callerAborted) throw new Problem(499, cancelledMessage);
    if (deadline.timedOut || error?.name === "AbortError") throw new Problem(504, timeoutMessage);
    throw new Problem(503, unavailableMessage);
  } finally {
    deadline.cleanup();
  }
}
