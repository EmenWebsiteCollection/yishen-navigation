// src/services/display-name.test.js
// Issue #191 展示名读取单测：npm test（昵称校验规则的测试在 shared/nickname.test.js）
import assert from 'node:assert';
import { test } from 'node:test';
import { getDisplayName } from './display-name.js';

test('展示名：有昵称时用昵称', () => {
  assert.strictEqual(getDisplayName({ username: '依门小白' }, { email: 'ray@nav.local' }), '依门小白');
});

test('展示名：历史账号无昵称时回退到登录用户名', () => {
  assert.strictEqual(getDisplayName({ username: '' }, { email: 'ray@nav.local' }), 'ray');
  assert.strictEqual(getDisplayName({ username: '   ' }, { email: 'ray@nav.local' }), 'ray');
  assert.strictEqual(getDisplayName(null, { email: 'ray@nav.local' }), 'ray');
  assert.strictEqual(getDisplayName(null, { email: 'a@example.com', id:'12345678-1111' }), '创作者·12345678');
  assert.strictEqual(getDisplayName(null, { phone: '+8613800138000', id:'87654321-1111' }), '创作者·87654321');
  assert.strictEqual(getDisplayName(null, null), '用户');
});
