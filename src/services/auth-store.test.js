import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthStore, checkIsAnonymous } from './auth-store.js';

function createFakeAuthClient({ sessionUser = null, anonUser = null, anonError = null } = {}) {
  let getSessionCalls = 0;
  let anonCalls = 0;
  let listenerCalls = 0;
  let unsubscribeCalls = 0;
  let authCallback = null;

  const client = {
    async getSession() {
      getSessionCalls += 1;
      await Promise.resolve();
      return { data: { session: sessionUser ? { user: sessionUser } : null } };
    },
    async signInAnonymously() {
      anonCalls += 1;
      await Promise.resolve();
      if (anonError) return { data: { user: null }, error: anonError };
      return { data: { user: anonUser }, error: null };
    },
    onAuthStateChange(cb) {
      listenerCalls += 1;
      authCallback = cb;
      return {
        data: {
          subscription: {
            unsubscribe() {
              unsubscribeCalls += 1;
            },
          },
        },
      };
    },
  };

  return {
    client,
    stats: () => ({ getSessionCalls, anonCalls, listenerCalls, unsubscribeCalls }),
    trigger(event, session) {
      return authCallback?.(event, session);
    },
  };
}

test('Issue #259：多个组件并发初始化只触发一次 getSession、一次匿名登录、一次事件订阅', async () => {
  const anonUser = { id: 'anon-1', is_anonymous: true };
  const fake = createFakeAuthClient({ sessionUser: null, anonUser });
  const store = createAuthStore(fake.client, { onWarn: () => {} });

  const snapshotsA = [];
  const snapshotsB = [];
  const unsubA = store.subscribe((s) => snapshotsA.push(s));
  const unsubB = store.subscribe((s) => snapshotsB.push(s));

  await Promise.all([
    store.ensureInitialized(),
    store.ensureInitialized(),
    store.ensureInitialized(),
  ]);
  // 初始化完成后再次挂载也不重复请求
  await store.ensureInitialized();

  assert.deepEqual(fake.stats(), {
    getSessionCalls: 1,
    anonCalls: 1,
    listenerCalls: 1,
    unsubscribeCalls: 0,
  });
  assert.equal(store.getSnapshot().user?.id, 'anon-1');
  assert.equal(store.getSnapshot().isAnonymous, true);
  assert.equal(store.getSnapshot().loading, false);
  assert.ok(snapshotsA.length >= 1);
  assert.ok(snapshotsB.length >= 1);

  unsubA();
  unsubB();
  store.destroy();
  assert.equal(fake.stats().unsubscribeCalls, 1);
});

test('Issue #259：匿名登录被禁用时仅失败降级并告警一次，后续登出或刷新不再重复请求', async () => {
  const warnings = [];
  const fake = createFakeAuthClient({
    sessionUser: null,
    anonError: { message: 'Anonymous sign-ins are disabled' },
  });
  const store = createAuthStore(fake.client, {
    onWarn: (msg, detail) => warnings.push(`${msg} ${detail}`),
  });

  await store.ensureInitialized();
  await fake.trigger('SIGNED_OUT', null);
  await store.refreshAnonymous();

  assert.equal(fake.stats().anonCalls, 1);
  assert.equal(warnings.length, 1);
  assert.equal(store.getSnapshot().user, null);
  assert.equal(store.getSnapshot().isAnonymous, false);
  store.destroy();
});

test('Issue #259：allowAnonymous=false 时彻底跳过匿名登录调用', async () => {
  const fake = createFakeAuthClient({
    sessionUser: null,
    anonUser: { id: 'anon-never', is_anonymous: true },
  });
  const store = createAuthStore(fake.client, { allowAnonymous: false, onWarn: () => {} });

  await store.ensureInitialized();
  await store.refreshAnonymous();

  assert.equal(fake.stats().anonCalls, 0);
  assert.equal(store.getSnapshot().user, null);
  store.destroy();
});

test('checkIsAnonymous 准确区分匿名与正式账号', () => {
  assert.equal(checkIsAnonymous(null), false);
  assert.equal(checkIsAnonymous({ id: 'u1', is_anonymous: true }), true);
  assert.equal(checkIsAnonymous({ id: 'u2', app_metadata: { provider: 'anonymous' } }), true);
  assert.equal(checkIsAnonymous({ id: 'u3', app_metadata: { provider: 'email' } }), false);
});
