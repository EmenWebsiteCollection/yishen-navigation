import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCreatorSubpath,
  pickSharedForumProfile,
  resolveForumBridgeState,
} from './profile-bridge.js';

test('pickSharedForumProfile 仅保留昵称、头像和简介，绝不泄露 UID/入群码/联系方式/认证材料', () => {
  const shared = pickSharedForumProfile({
    username: '  依门作者  ',
    avatar_url: 'https://cdn.example.com/avatar.png',
    bio: '  正在做导航与社区工具  ',
    uid: '1000042',
    joinCode: 'YM-8899',
    email: 'secret@example.com',
    phone: '+8613800138000',
    evidence: ['secret.png'],
    review_status: 'approved',
    is_admin: true,
  });

  assert.deepEqual(shared, {
    username: '依门作者',
    avatar_url: 'https://cdn.example.com/avatar.png',
    bio: '正在做导航与社区工具',
  });
  assert.equal('uid' in shared, false);
  assert.equal('joinCode' in shared, false);
  assert.equal('email' in shared, false);
  assert.equal('phone' in shared, false);
  assert.equal('evidence' in shared, false);
});

test('resolveForumBridgeState 覆盖论坛未开放、未入会、未建主页和已就绪四种状态', () => {
  const soon = resolveForumBridgeState({ forumBaseUrl: '', isSelf: true });
  assert.equal(soon.status, 'coming_soon');
  assert.equal(soon.href, '/forum');
  assert.equal(soon.external, false);

  const restricted = resolveForumBridgeState({
    forumBaseUrl: 'https://forum.example.com/',
    isSelf: false,
    canViewForum: false,
  });
  assert.equal(restricted.status, 'restricted');
  assert.equal(restricted.href, 'https://forum.example.com');

  const pendingOther = resolveForumBridgeState({
    forumBaseUrl: 'https://forum.example.com',
    isSelf: false,
    canViewForum: true,
    forumProfileId: null,
  });
  assert.equal(pendingOther.status, 'pending_profile');
  assert.equal(pendingOther.visible, false);

  const ready = resolveForumBridgeState({
    forumBaseUrl: 'https://forum.example.com/',
    isSelf: false,
    canViewForum: true,
    forumProfileId: 'p-abc 123',
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.href, 'https://forum.example.com/u/p-abc%20123');
});

test('buildCreatorSubpath 生成相对路径以便 React Router 保留站点子路径', () => {
  assert.equal(buildCreatorSubpath('user-1'), '/user/user-1');
  assert.equal(buildCreatorSubpath('user-1', 'followers'), '/user/user-1/followers');
  assert.equal(buildCreatorSubpath('user-1', '/following'), '/user/user-1/following');
});
