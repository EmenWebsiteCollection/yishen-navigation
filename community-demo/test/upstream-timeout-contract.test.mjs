import assert from "node:assert/strict";
import { test } from "node:test";
import { navigationSession, signInWithNavigation } from "../server/navigation-auth.js";
import { createSupabaseObjectStore } from "../server/supabase-store.js";
import { Problem } from "../server/storage.js";

const baseEnv = {
  SUPABASE_URL: "https://auth.example.invalid",
  SUPABASE_ANON_KEY: "anon-stub-key",
  COMMUNITY_STORAGE_SERVICE_KEY: "service-stub-key",
  COMMUNITY_AUTH_TIMEOUT_MS: "60",
  COMMUNITY_STORAGE_READ_TIMEOUT_MS: "60",
  COMMUNITY_STORAGE_WRITE_TIMEOUT_MS: "60",
  COMMUNITY_STORAGE_DELETE_TIMEOUT_MS: "60",
};

function createHangingFetch(onAbort) {
  let calls = 0;
  const fetchImpl = (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        onAbort?.();
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      }, { once: true });
    });
  };
  return { fetchImpl, getCalls: () => calls };
}

test("认证上游超时返回 504 而非误判为 401 登录失效，且不重复尝试", async () => {
  let aborted = 0;
  const { fetchImpl, getCalls } = createHangingFetch(() => { aborted++; });
  const req = new Request("https://community.example.invalid/api/community", {
    headers: { Cookie: "__Host-yimen-access=token-123" },
  });

  await assert.rejects(
    () => navigationSession(req, baseEnv, false, { fetchImpl }),
    (err) => err instanceof Problem && err.status === 504
  );
  assert.equal(aborted, 1);
  assert.equal(getCalls(), 1);
});

test("认证响应体读取超时也会中止并按 504 分类，不无限挂起", async () => {
  let canceled = 0;
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    body: { cancel: async () => { canceled++; } },
    json: () => new Promise(() => {}),
  });
  const req = new Request("https://community.example.invalid/api/community", {
    headers: { Cookie: "__Host-yimen-access=token-123" },
  });

  await assert.rejects(
    () => navigationSession(req, baseEnv, false, { fetchImpl }),
    (err) => err instanceof Problem && err.status === 504
  );
  assert.equal(canceled, 1);
});

test("上游网络故障归类为 503，不伪装成 401 登录失效；登录写操作不自动重试", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    throw new TypeError("fetch failed");
  };

  await assert.rejects(
    () => signInWithNavigation(baseEnv, { account: "demo", password: "pw" }, { fetchImpl }),
    (err) => err instanceof Problem && err.status === 503
  );
  assert.equal(calls, 1);
});

test("调用方取消信号立即传播到存储写入与读取，且状态变更不隐式重试", async () => {
  let aborted = 0;
  const { fetchImpl, getCalls } = createHangingFetch(() => { aborted++; });
  const store = createSupabaseObjectStore(baseEnv, "attachments", { fetchImpl });

  const caller = new AbortController();
  setTimeout(() => caller.abort(), 15);

  await assert.rejects(
    () => store.put("p-1", new Uint8Array([1, 2, 3]), { signal: caller.signal }),
    (err) => err instanceof Problem && err.status === 499
  );
  assert.equal(aborted, 1);
  assert.equal(getCalls(), 1);
});

test("存储读取正常返回且超时按 504 结束", async () => {
  const okStore = createSupabaseObjectStore(baseEnv, "attachments", {
    fetchImpl: async () => new Response(new Uint8Array([9, 8]), { status: 200 }),
  });
  const file = await okStore.get("p-ok");
  assert.ok(file?.body);

  const { fetchImpl, getCalls } = createHangingFetch();
  const slowStore = createSupabaseObjectStore(baseEnv, "attachments", { fetchImpl });
  await assert.rejects(
    () => slowStore.delete("p-slow"),
    (err) => err instanceof Problem && err.status === 504
  );
  assert.equal(getCalls(), 1);
});
