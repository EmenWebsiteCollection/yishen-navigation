import test from "node:test";
import assert from "node:assert/strict";
import { upstreamFetch, resolveDeadlineMs } from "../server/upstream.js";
import { navigationSession, signInWithNavigation, signOutOfNavigation } from "../server/navigation-auth.js";
import { createSupabaseObjectStore } from "../server/supabase-store.js";

const mockEnv = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "anon-test-key",
  COMMUNITY_STORAGE_SERVICE_KEY: "service-test-key",
  COMMUNITY_AUTH_TIMEOUT_MS: "60",
  COMMUNITY_STORAGE_TIMEOUT_MS: "60",
};

function withMockFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = original;
    });
}

test("#256 upstreamFetch 正常返回 JSON 并受截止时间约束", async () => {
  await withMockFetch(
    async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    async () => {
      const { response, data } = await upstreamFetch("https://example.supabase.co/test", {}, {
        timeoutMs: 200,
        readMode: "json",
      });
      assert.equal(response.status, 200);
      assert.deepEqual(data, { ok: true });
    }
  );
  assert.equal(resolveDeadlineMs("500", 8000), 500);
  assert.equal(resolveDeadlineMs("invalid", 8000), 8000);
});

test("#256 响应头延迟超过截止时间时返回 504 并触发信号中止", async () => {
  let aborted = false;
  await withMockFetch(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          aborted = true;
          reject(init.signal.reason || new DOMException("Timeout", "TimeoutError"));
        });
      }),
    async () => {
      await assert.rejects(
        () =>
          upstreamFetch("https://example.supabase.co/slow-headers", {}, {
            timeoutMs: 35,
            readMode: "json",
          }),
        (err) => err.status === 504
      );
      assert.equal(aborted, true);
    }
  );
});

test("#256 响应体读取挂起超过截止时间时返回 504 并取消底层流", async () => {
  let streamCanceled = false;
  const hangingStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"partial":'));
    },
    cancel() {
      streamCanceled = true;
    },
  });

  await withMockFetch(
    async () => new Response(hangingStream, { status: 200 }),
    async () => {
      await assert.rejects(
        () =>
          upstreamFetch("https://example.supabase.co/slow-body", {}, {
            timeoutMs: 40,
            readMode: "json",
          }),
        (err) => err.status === 504
      );
      assert.equal(streamCanceled, true);
    }
  );
});

test("#256 调用方主动取消信号时立即返回 499 且向下游传播中止", async () => {
  const caller = new AbortController();
  let downstreamAborted = false;

  await withMockFetch(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          downstreamAborted = true;
          reject(init.signal.reason || new DOMException("Canceled", "AbortError"));
        });
      }),
    async () => {
      const pending = upstreamFetch("https://example.supabase.co/cancel-me", {}, {
        timeoutMs: 5000,
        signal: caller.signal,
        readMode: "bytes",
      });
      setTimeout(() => caller.abort(), 15);
      await assert.rejects(() => pending, (err) => err.status === 499);
      assert.equal(downstreamAborted, true);
    }
  );
});

test("#256 登录与对象写删遇到超时或 5xx 绝不盲目重试，且区分 503 与 401", async () => {
  let calls = 0;
  await withMockFetch(
    async () => {
      calls += 1;
      return new Response(JSON.stringify({ msg: "server down" }), { status: 502 });
    },
    async () => {
      await assert.rejects(
        () => signInWithNavigation(mockEnv, { account: "tester", password: "secret" }),
        (err) => err.status === 503
      );
      assert.equal(calls, 1, "登录 5xx 不应盲目重试");
    }
  );

  let auth401Calls = 0;
  await withMockFetch(
    async () => {
      auth401Calls += 1;
      return new Response(JSON.stringify({ msg: "invalid" }), { status: 401 });
    },
    async () => {
      await assert.rejects(
        () => signInWithNavigation(mockEnv, { account: "tester", password: "wrong" }),
        (err) => err.status === 401
      );
      assert.equal(auth401Calls, 1);
    }
  );

  // 对象存储写操作超限时返回 504 且只请求一次
  let putCalls = 0;
  const store = createSupabaseObjectStore(mockEnv, "attachments");
  await withMockFetch(
    async (_url, init) => {
      putCalls += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason));
      });
    },
    async () => {
      await assert.rejects(
        () => store.put("p-1", new Uint8Array([1, 2, 3])),
        (err) => err.status === 504
      );
      assert.equal(putCalls, 1, "对象存储写入超时后不应自动重试");
    }
  );
});

test("#256 登出上游超时不会阻塞清理本地会话 Cookie，会话读取 5xx 抛 503 不误清 Cookie", async () => {
  const req = new Request("https://community.example/api/community", {
    headers: { Cookie: "__Host-yimen-access=token-123" },
  });

  await withMockFetch(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason));
      }),
    async () => {
      const cleared = await signOutOfNavigation(req, mockEnv);
      assert.equal(cleared.length, 2);
      assert.ok(cleared[0].includes("Max-Age=0"));
    }
  );

  await withMockFetch(
    async () => new Response("upstream error", { status: 500 }),
    async () => {
      await assert.rejects(
        () => navigationSession(req, mockEnv, true),
        (err) => err.status === 503
      );
    }
  );
});
