import assert from 'node:assert/strict';
import test from 'node:test';
import { createFavoriteReadCoordinator, summarizeFavoriteWorks } from './favorite-works.js';

const work = { id: 'work-1', title: '可见作品' };
const from = (id, works) => ({ id, created_at: '2026-11-30T00:00:00Z', works });
const map = ({ id, title }) => ({ id, title });

test('没有收藏行与有收藏但关联作品不可读是不同的结果', () => {
  assert.deepEqual(summarizeFavoriteWorks([], map), { items: [], unavailableCount: 0 });
  for (const works of [null, [], [null], { title: '不应返回的标题', url: 'https://private.example/' }]) {
    const result = summarizeFavoriteWorks([{ ...from('收藏编号', works), work_id: '私密作品编号' }], () => {
      assert.fail('不可用的作品不应映射成可见资料');
    });
    assert.deepEqual(result, { items: [], unavailableCount: 1 });
  }
});

test('作品对象和单元素关联数组完整保留可见项目，且两者可与不可见作品并存', () => {
  const row = from('收藏编号', work);
  const expected = { favorite_id: row.id, favorited_at: row.created_at, work };
  for (const works of [work, [work]]) {
    assert.deepEqual(summarizeFavoriteWorks([{ ...row, works }, from('另一收藏', null)], map), {
      items: [expected],
      unavailableCount: 1,
    });
  }
});

test('同一条收藏从不可见变为可见时重新出现在列表中', () => {
  assert.equal(summarizeFavoriteWorks([from('同一收藏', null)], map).unavailableCount, 1);
  assert.deepEqual(summarizeFavoriteWorks([from('同一收藏', [work])], map), {
    items: [{ favorite_id: '同一收藏', favorited_at: '2026-11-30T00:00:00Z', work }],
    unavailableCount: 0,
  });
});

test('取消确认后，带有旧收藏的刷新不能盖过新列表，无论哪次读取先到', () => {
  const older = { items: [work], unavailableCount: 1 };
  const newer = { items: [], unavailableCount: 1 };
  for (const staleReturnsFirst of [true, false]) {
    const reads = createFavoriteReadCoordinator();
    let visibleResult = null;
    const reply = (request, payload) => {
      if (reads.settle(request)) visibleResult = payload;
    };
    const stale = reads.begin('本人');
    assert.equal(reads.discardPendingFor('本人'), true);
    const fresh = reads.begin('本人');
    if (staleReturnsFirst) reply(stale, older);
    assert.equal(visibleResult, null);
    reply(fresh, newer);
    if (!staleReturnsFirst) reply(stale, older);
    assert.deepEqual(visibleResult, newer);
  }
});

test('已完成的刷新无需重读，另一账号的取消不能作废本账号的读取', () => {
  const reads = createFavoriteReadCoordinator();
  const request = reads.begin('当前账号');
  assert.equal(reads.discardPendingFor('前一个账号'), false);
  assert.equal(reads.settle(request), true);
  assert.equal(reads.discardPendingFor('当前账号'), false);
});

test('离开收藏页或更新的刷新开始后，不接收旧读取返回的列表或报错', () => {
  const reads = createFavoriteReadCoordinator();
  const first = reads.begin('本人');
  const second = reads.begin('本人');
  assert.equal(reads.settle(first), false);
  reads.clear();
  assert.equal(reads.settle(second), false);
});
