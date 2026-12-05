import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createAuthSessionStore,
  isAnonymousAuthEnabled,
} from './authSessionStore.js';

function createStubAuth({
  session = null,
  sessionError = null,
  anonymousUser = null,
  anonymousError = null,
  delayMs = 15,
} = {}) {
  let getSessionCalls = 0;
  let anonymousCalls = 0;
  let subscribeCalls = 0;
  let unsubscribeCalls = 0;
  let handler = null;

  return {
    get counts() {
      return {
        getSessionCalls,
        anonymousCalls,
        subscribeCalls,
        unsubscribeCalls,
      };
    },
    triggerAuthEvent(event, nextSession) {
      return handler?.(event, nextSession);
    },
    auth: {
      async getSession() {
        getSessionCalls++;
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        if (sessionError) return { data: { session: null }, error: sessionError };
        return { data: { session }, error: null };
      },
      async signInAnonymously() {
        anonymousCalls++;
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        if (anonymousError) return { data: { user: null }, error: anonymousError };
        return { data: { user: anonymousUser }, error: null };
      },
      onAuthStateChange(cb) {
        subscribeCalls++;
        handler = cb;
        return {
          data: {
            subscription: {
              unsubscribe() {
                unsubscribeCalls++;
                if (handler === cb) handler = null;
              },
            },
          },
        };
      },
    },
  };
}

test('匿名认证配置默认关闭，仅在显式开启时启用', () => {
  assert.equal(isAnonymousAuthEnabled({}), false);
  assert.equal(isAnonymousAuthEnabled({ VITE_ANONYMOUS_AUTH_ENABLED: 'false' }), false);
  assert.equal(isAnonymousAuthEnabled({ VITE_ANONYMOUS_AUTH_ENABLED: '0' }), false);
  assert.equal(isAnonymousAuthEnabled({ VITE_ANONYMOUS_AUTH_ENABLED: 'true' }), true);
  assert.equal(isAnonymousAuthEnabled({ VITE_ENABLE_ANONYMOUS_AUTH: '1' }), true);
});

test('并发多个消费者共享一次初始化与订阅，匿名关闭时不发起匿名登录', async () => {
  const stub = createStubAuth({ session: null, delayMs: 20 });
  const store = createAuthSessionStore({
    auth: stub.auth,
    anonymousEnabled: false,
    logger: { warn() {}, error() {} },
  });

  const seenA = [];
  const seenB = [];
  const seenC = [];
  const unsubA = store.subscribe((s) => seenA.push(s));
  const unsubB = store.subscribe((s) => seenB.push(s));
  const unsubC = store.subscribe((s) => seenC.push(s));

  await store.ensureInitialized();

  assert.equal(stub.counts.getSessionCalls, 1);
  assert.equal(stub.counts.anonymousCalls, 0);
  assert.equal(stub.counts.subscribeCalls, 1);
  assert.equal(store.getSnapshot().loading, false);
  assert.equal(store.getSnapshot().user, null);
  assert.equal(store.getSnapshot().isAnonymous, false);
  assert.equal(seenA.at(-1).loading, false);
  assert.equal(seenB.at(-1).loading, false);
  assert.equal(seenC.at(-1).loading, false);

  unsubA();
  unsubB();
  assert.equal(stub.counts.unsubscribeCalls, 0);
  unsubC();
  assert.equal(stub.counts.unsubscribeCalls, 1);
});

test('开发模式重复挂载不重复触发初始化请求，开启匿名登录失败时安全降级', async () => {
  const warnings = [];
  const stub = createStubAuth({
    session: null,
    anonymousError: new Error('Anonymous sign-ins are disabled'),
    delayMs: 10,
  });
  const store = createAuthSessionStore({
    auth: stub.auth,
    anonymousEnabled: true,
    logger: { warn: (...args) => warnings.push(args), error() {} },
  });

  // 模拟 StrictMode：挂载 -> 立即卸载 -> 再次挂载
  const unsub1 = store.subscribe(() => {});
  unsub1();
  const unsub2 = store.subscribe(() => {});

  await store.ensureInitialized();

  assert.equal(stub.counts.getSessionCalls, 1);
  assert.equal(stub.counts.anonymousCalls, 1);
  assert.equal(warnings.length, 1);
  assert.equal(store.getSnapshot().loading, false);
  assert.equal(store.getSnapshot().user, null);
  assert.equal(store.getSnapshot().degraded, true);

  unsub2();
});

test('认证初始化失败时降级为游客浏览，登录与退出事件准确同步给全部消费者', async () => {
  const errors = [];
  const stub = createStubAuth({
    sessionError: new Error('auth service unreachable'),
    delayMs: 5,
  });
  const store = createAuthSessionStore({
    auth: stub.auth,
    anonymousEnabled: false,
    logger: { warn() {}, error: (...args) => errors.push(args) },
  });

  let latestA = store.getSnapshot();
  let latestB = store.getSnapshot();
  const unsubA = store.subscribe((s) => { latestA = s; });
  const unsubB = store.subscribe((s) => { latestB = s; });

  await store.ensureInitialized();
  assert.equal(errors.length, 1);
  assert.equal(latestA.loading, false);
  assert.equal(latestA.degraded, true);
  assert.equal(latestA.user, null);

  // 登录事件同步到全部消费者
  const formalUser = { id: 'u-1', email: 'demo@nav.local', is_anonymous: false };
  await stub.triggerAuthEvent('SIGNED_IN', { user: formalUser });
  assert.deepEqual(latestA.user, formalUser);
  assert.deepEqual(latestB.user, formalUser);
  assert.equal(latestA.isAnonymous, false);
  assert.equal(latestA.degraded, false);

  // 退出事件同步回游客态，且匿名关闭时不触发 signInAnonymously
  await stub.triggerAuthEvent('SIGNED_OUT', null);
  assert.equal(latestA.user, null);
  assert.equal(latestB.user, null);
  assert.equal(stub.counts.anonymousCalls, 0);

  unsubA();
  unsubB();
});
