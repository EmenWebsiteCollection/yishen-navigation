import test from 'node:test';
import assert from 'node:assert/strict';
import { nextFocusIndex } from './modal-focus.js';

test('Tab 从最后一个焦点元素回到第一个', () => {
  assert.equal(nextFocusIndex(2, 3, false), 0);
});

test('Shift+Tab 从第一个焦点元素回到最后一个', () => {
  assert.equal(nextFocusIndex(0, 3, true), 2);
});

test('焦点不在弹窗内时，Tab 移到第一个元素', () => {
  assert.equal(nextFocusIndex(-1, 3, false), 0);
});

test('焦点不在弹窗内时，Shift+Tab 移到最后一个元素', () => {
  assert.equal(nextFocusIndex(-1, 3, true), 2);
});

test('没有焦点元素时返回 -1', () => {
  assert.equal(nextFocusIndex(0, 0, false), -1);
});
