import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialDiscoveryState, discoveryLoadReducer as reduce, discoveryView as view } from './discovery-load-state.js';

const start = (state, id, key = 'latest', append = false) => reduce(state, { type: 'start', id, key, append });
const success = (state, id, works) => reduce(state, { type: 'success', id, works });

test('发现页首屏等待期间不显示空态，仅成功空结果显示空态', () => {
  assert.equal(view(initialDiscoveryState, 'latest'), 'loading');
  const pending = start(initialDiscoveryState, 1);
  assert.equal(view(pending, 'latest'), 'loading');
  assert.equal(view(success(pending, 1, []), 'latest'), 'empty');
  assert.equal(view(success(pending, 1, [{ id: 'a' }]), 'latest'), 'results');
});

test('入口或标签改变到 effect 启动前仍显示加载，旧成功和失败均不可覆盖新请求', () => {
  const old = success(start(initialDiscoveryState, 1), 1, []);
  assert.equal(view(old, 'featured/tag'), 'loading');
  const pending = start(old, 2, 'featured/tag');
  assert.equal(success(pending, 1, [{ id: 'old' }]), pending);
  assert.equal(reduce(pending, { type: 'failure', id: 1, error: '旧错误' }), pending);
  assert.equal(view(pending, 'featured/tag'), 'loading');
  const failed = reduce(pending, { type: 'failure', id: 2, error: '加载失败' });
  assert.equal(view(failed, 'featured/tag'), 'error');
  assert.equal(view(start(failed, 3, 'featured/tag'), 'featured/tag'), 'loading');
});

test('追加期间保留卡片与排除记录，失败重试不会清空，切换入口则重置', () => {
  const loaded = success(start(initialDiscoveryState, 1), 1, [{ id: 'a' }]);
  const pending = start(loaded, 2, 'latest', true);
  assert.equal(view(pending, 'latest'), 'results');
  assert.equal(pending.loading, true);
  assert.deepEqual(pending.works, [{ id: 'a' }]);
  const failed = reduce(pending, { type: 'failure', id: 2, error: '失败' });
  const retried = success(start(failed, 3, 'latest', true), 3, [{ id: 'b' }]);
  assert.deepEqual(retried.works.map((work) => work.id), ['a', 'b']);
  assert.deepEqual(retried.seen, ['a', 'b']);
  const next = start(retried, 4, 'other');
  assert.deepEqual(next.works, []);
  assert.deepEqual(next.seen, []);
  assert.equal(view(next, 'other'), 'loading');
});

test('effect 清理立即作废在途请求，StrictMode 重启后只接受新请求', () => {
  const pending = start(initialDiscoveryState, 1);
  const cleaned = reduce(pending, { type: 'invalidate', id: 2 });
  assert.equal(success(cleaned, 1, []), cleaned);
  const restarted = start(cleaned, 3);
  assert.equal(reduce(restarted, { type: 'failure', id: 1, error: '过期' }), restarted);
  assert.equal(view(success(restarted, 3, [{ id: 'new' }]), 'latest'), 'results');
});

test('标签分页在失败重试后保留游标，相邻页重叠不会重复展示作品', () => {
  const key = 'AI辅助';
  const pending = start(initialDiscoveryState, 1, key);
  const first = reduce(pending, { type: 'success', id: 1, works: [{ id: 'a' }], nextOffset: 12 });
  const loadingNext = start(first, 2, key, true);
  const failed = reduce(loadingNext, { type: 'failure', id: 2, error: '加载失败' });
  assert.equal(failed.nextOffset, 12);
  const last = reduce(start(failed, 3, key, true), {
    type: 'success', id: 3, works: [{ id: 'a' }, { id: 'b' }], nextOffset: null,
  });
  assert.deepEqual(last.works.map((work) => work.id), ['a', 'b']);
  assert.equal(last.nextOffset, null);
  assert.equal(start(first, 4, '另一个标签').nextOffset, null);
});
