import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carouselCoverSources, carouselDisplayIndex, carouselNavigation, initialCarouselNavigation } from './carousel-logic.js';

const TOTAL = 8;
const next = (state, delta) => carouselNavigation(state, { type: 'step', total: TOTAL, delta });
const jump = (state, index) => carouselNavigation(state, { type: 'dot', total: TOTAL, index });
const snap = (state) => carouselNavigation(state, { type: 'wrapped', total: TOTAL, trackIndex: state.trackIndex });
const resume = (state) => carouselNavigation(state, { type: 'resume', total: TOTAL });

test('封面优先于旧截图，缺值和重复地址不进入尝试列表', () => {
  assert.deepEqual(carouselCoverSources(' cover ', 'image'), ['cover', 'image']);
  assert.deepEqual(carouselCoverSources(null, 'image'), ['image']);
  assert.deepEqual(carouselCoverSources('same', ' same '), ['same']);
  assert.deepEqual(carouselCoverSources('', undefined), []);
});

test('末张快速两次向右，先停在首张克隆，再去真实第二张', () => {
  const last = jump(initialCarouselNavigation, 7);
  const wrapped = next(next(last, 1), 1);
  assert.deepEqual(wrapped, { trackIndex: 9, phase: 'wrapping', pendingIndex: 1 });
  assert.equal(carouselDisplayIndex(wrapped.trackIndex, TOTAL), 0);
  const snapped = snap(wrapped);
  assert.deepEqual(snapped, { trackIndex: 1, phase: 'snapping', pendingIndex: 1 });
  assert.deepEqual(resume(snapped), { trackIndex: 2, phase: 'ready', pendingIndex: null });
});

test('首张快速两次向左，先停在末张克隆，再去真实第七张', () => {
  const wrapped = next(next(initialCarouselNavigation, -1), -1);
  assert.deepEqual(wrapped, { trackIndex: 0, phase: 'wrapping', pendingIndex: 6 });
  assert.equal(carouselDisplayIndex(wrapped.trackIndex, TOTAL), 7);
  assert.deepEqual(resume(snap(wrapped)), { trackIndex: 7, phase: 'ready', pendingIndex: null });
});

test('跨界时的圆点和箭头按输入顺序更新目标，反向回首尾仍走相邻克隆', () => {
  const wrapping = next(jump(initialCarouselNavigation, 7), 1);
  const pending = next(jump(wrapping, 0), -1);
  const returning = resume(snap(pending));
  assert.deepEqual(returning, { trackIndex: 0, phase: 'wrapping', pendingIndex: null });
  assert.deepEqual(resume(snap(returning)), { trackIndex: 8, phase: 'ready', pendingIndex: null });
});

test('无关或重复的过渡完成事件不会破坏轨道位置', () => {
  const wrapping = next(initialCarouselNavigation, -1);
  assert.equal(carouselNavigation(wrapping, { type: 'wrapped', total: TOTAL, trackIndex: 9 }), wrapping);
  const snapped = snap(wrapping);
  assert.equal(snap(snapped), snapped);
  assert.equal(carouselNavigation(snapped, { type: 'reset' }), initialCarouselNavigation);
});
