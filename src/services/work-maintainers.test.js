import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MAINTAINERS,
  workRoleOf,
  canEditWork,
  canManageWork,
  classifyRequest,
  inviteMaintainer,
  requestTransfer,
  respondRequest,
  withdrawRequest,
  removeMaintainer,
  canMaintainWorkMem,
  getMaintainers,
  listRequests,
  listMaintainedWorks,
  searchProfiles,
  requestStatusLabel,
} from './work-maintainers-logic.js';
import { createMockSupabaseClient } from './mockSupabase.js';

const T0 = Date.parse('2026-12-05T00:00:00Z');
const DAY = 86400000;

function seed() {
  return {
    profiles: [
      { id: 'a', username: '作者A' },
      { id: 'b', username: '用户B' },
      { id: 'c', username: '用户C' },
      { id: 'd', username: '管理D', is_admin: true },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `u${i}`, username: `路人${i}` })),
    ],
    works: [{ id: 'w', user_id: 'a', title: '作品', visibility: 'private', group_id: 'g-a' }],
  };
}
const as = (uid, extra = {}) => ({ uid, isAnonymous: false, isAdmin: uid === 'd', ...extra });

test('workRoleOf / canEditWork / canManageWork', () => {
  const work = { id: 'w', user_id: 'a' };
  assert.equal(workRoleOf(work, 'a'), 'owner');
  assert.equal(workRoleOf(work, 'b', { maintainerIds: ['b'] }), 'maintainer');
  assert.equal(workRoleOf(work, 'd', { isAdmin: true }), 'admin');
  assert.equal(workRoleOf(work, 'a', { isAdmin: true }), 'owner');
  assert.equal(workRoleOf(work, 'c'), null);
  assert.equal(workRoleOf(null, 'a'), null);
  assert.equal(canEditWork('maintainer'), true);
  assert.equal(canManageWork('maintainer'), false);
  assert.equal(canManageWork('admin'), true);
  assert.equal(canEditWork(null), false);
});

test('邀请：只有作者或管理员能邀请，接受后成为维护者', () => {
  const db = seed();
  assert.throws(() => inviteMaintainer(db, as('b'), 'w', 'b', T0), /只有作者/);
  assert.throws(() => inviteMaintainer(db, as('a'), 'w', 'a', T0), /作者本人/);
  assert.throws(() => inviteMaintainer(db, as('a'), 'w', 'nobody', T0), /用户不存在/);
  assert.throws(() => inviteMaintainer(db, as('a', { isAnonymous: true }), 'w', 'b', T0), /正式账号/);

  const id = inviteMaintainer(db, as('a'), 'w', 'b', T0);
  assert.throws(() => inviteMaintainer(db, as('a'), 'w', 'b', T0), /已邀请过/);
  assert.equal(canMaintainWorkMem(db, as('b'), 'w'), false);

  // 只有被邀请人本人能回应
  assert.throws(() => respondRequest(db, as('c'), id, true, T0), /请求不存在/);
  assert.equal(respondRequest(db, as('b'), id, true, T0), 'approved');
  assert.throws(() => respondRequest(db, as('b'), id, true, T0), /已处理/);
  assert.equal(canMaintainWorkMem(db, as('b'), 'w'), true);
  assert.equal(canMaintainWorkMem(db, as('b', { isAnonymous: true }), 'w'), false);
  assert.deepEqual(getMaintainers(db, 'w').map((m) => m.username), ['用户B']);
  assert.throws(() => inviteMaintainer(db, as('a'), 'w', 'b', T0), /已是维护者/);
  assert.equal(db.work_ownership_events.at(-1).action, 'maintainer_added');

  // 管理员也可邀请；维护者不能邀请他人
  assert.ok(inviteMaintainer(db, as('d'), 'w', 'c', T0));
  assert.throws(() => inviteMaintainer(db, as('b'), 'w', 'u0', T0), /只有作者/);
});

test('邀请：维护者与待接受邀请合计不超过上限', () => {
  const db = seed();
  for (let i = 0; i < MAX_MAINTAINERS; i += 1) inviteMaintainer(db, as('a'), 'w', `u${i}`, T0);
  assert.throws(() => inviteMaintainer(db, as('a'), 'w', 'u5', T0), /最多 5 人/);
  // 撤回一条后可以再邀请
  const first = db.work_ownership_requests[0].id;
  assert.throws(() => withdrawRequest(db, as('c'), first, T0), /请求不存在/);
  withdrawRequest(db, as('a'), first, T0);
  assert.ok(inviteMaintainer(db, as('a'), 'w', 'u5', T0));
});

test('拒绝与过期', () => {
  const db = seed();
  const id = inviteMaintainer(db, as('a'), 'w', 'b', T0);
  assert.equal(respondRequest(db, as('b'), id, false, T0), 'rejected');
  assert.equal(canMaintainWorkMem(db, as('b'), 'w'), false);

  const id2 = inviteMaintainer(db, as('a'), 'w', 'c', T0);
  assert.equal(respondRequest(db, as('c'), id2, true, T0 + 15 * DAY), 'expired');
  assert.equal(canMaintainWorkMem(db, as('c'), 'w'), false);

  // 过期的请求不再挡住重新邀请
  const id3 = inviteMaintainer(db, as('a'), 'w', 'u0', T0);
  assert.ok(inviteMaintainer(db, as('a'), 'w', 'u0', T0 + 15 * DAY));
  assert.equal(db.work_ownership_requests.find((r) => r.id === id3).status, 'expired');
});

test('交接：接受后对方成为作者，原作者转为维护者，分组清空', () => {
  const db = seed();
  const inv = inviteMaintainer(db, as('a'), 'w', 'b', T0);
  respondRequest(db, as('b'), inv, true, T0);

  assert.throws(() => requestTransfer(db, as('b'), 'w', 'c', T0), /只有作者/);
  const t1 = requestTransfer(db, as('a'), 'w', 'c', T0);
  assert.throws(() => requestTransfer(db, as('a'), 'w', 'b', T0), /已有待接受的交接/);
  assert.equal(respondRequest(db, as('c'), t1, false, T0), 'rejected');

  const t2 = requestTransfer(db, as('a'), 'w', 'b', T0);
  assert.equal(respondRequest(db, as('b'), t2, true, T0), 'approved');
  const work = db.works[0];
  assert.equal(work.user_id, 'b');
  assert.equal(work.group_id, null);
  assert.deepEqual(getMaintainers(db, 'w').map((m) => m.user_id), ['a']);
  assert.deepEqual(
    db.work_ownership_events.map((e) => e.action),
    ['maintainer_added', 'owner_transferred', 'maintainer_added'],
  );

  // 原作者可以自行退出
  removeMaintainer(db, as('a'), 'w', 'a', T0);
  assert.equal(canMaintainWorkMem(db, as('a'), 'w'), false);
  assert.equal(db.work_ownership_events.at(-1).action, 'maintainer_left');
});

test('交接：发起后作者已变更，旧交接失效', () => {
  const db = seed();
  const t = requestTransfer(db, as('a'), 'w', 'c', T0);
  db.works[0].user_id = 'b'; // 例如管理员在后台改过
  assert.throws(() => respondRequest(db, as('c'), t, true, T0), /已失效/);
  assert.equal(db.work_ownership_requests[0].status, 'expired');
  assert.equal(db.works[0].user_id, 'b');
});

test('移除维护者：作者可移除，维护者不能移除他人', () => {
  const db = seed();
  respondRequest(db, as('b'), inviteMaintainer(db, as('a'), 'w', 'b', T0), true, T0);
  respondRequest(db, as('c'), inviteMaintainer(db, as('a'), 'w', 'c', T0), true, T0);
  assert.throws(() => removeMaintainer(db, as('b'), 'w', 'c', T0), /只有作者/);
  removeMaintainer(db, as('a'), 'w', 'c', T0);
  assert.throws(() => removeMaintainer(db, as('a'), 'w', 'c', T0), /不是该作品的维护者/);
  assert.equal(db.work_ownership_events.at(-1).action, 'maintainer_removed');
});

test('请求列表与分区', () => {
  const db = seed();
  inviteMaintainer(db, as('a'), 'w', 'b', T0);
  const forB = listRequests(db, as('b'), null, T0);
  assert.equal(forB.length, 1);
  assert.equal(forB[0].work_title, '作品');
  assert.equal(forB[0].requester_name, '作者A');
  assert.equal(classifyRequest(forB[0], 'b', T0), 'incoming');
  const forA = listRequests(db, as('a'), null, T0);
  assert.equal(classifyRequest(forA[0], 'a', T0), 'outgoing');
  assert.equal(listRequests(db, as('c'), null, T0).length, 0);
  assert.equal(classifyRequest({ ...forB[0], status: 'rejected' }, 'b', T0), 'history');
  assert.equal(classifyRequest(forB[0], 'b', T0 + 15 * DAY), 'history');
  assert.equal(requestStatusLabel('pending'), '待回应');
});

test('我参与维护的作品与用户搜索', () => {
  const db = seed();
  respondRequest(db, as('b'), inviteMaintainer(db, as('a'), 'w', 'b', T0), true, T0);
  assert.deepEqual(listMaintainedWorks(db, as('b')).map((w) => [w.title, w.owner_name]), [['作品', '作者A']]);
  assert.deepEqual(listMaintainedWorks(db, as('c')), []);
  assert.deepEqual(searchProfiles(db, as('a'), '用户').map((p) => p.username), ['用户B', '用户C']);
  assert.deepEqual(searchProfiles(db, as('a'), '  '), []);
  assert.throws(() => searchProfiles(db, as(null), '用户'), /正式账号/);
});

test('mockSupabase：通过 RPC 完成邀请与接受', async () => {
  const client = createMockSupabaseClient();
  await client.auth.signInWithPassword({ email: 'moqing@nav.local', password: 'password123' });
  // 墨青不是 work-1 作者，不能邀请
  const denied = await client.rpc('invite_work_maintainer', { p_work_id: 'work-1', p_user_id: 'user-moqing' });
  assert.match(denied.error.message, /只有作者/);
  assert.equal((await client.rpc('can_maintain_work', { p_work_id: 'work-1' })).data, false);

  await client.auth.signOut();
  await client.auth.signInWithPassword({ email: 'admin@nav.local', password: 'password123' });
  const { data: reqId, error } = await client.rpc('invite_work_maintainer', { p_work_id: 'work-1', p_user_id: 'user-moqing' });
  assert.equal(error, null);
  // 示例数据里站长收到林汐的邀请
  const { data: mine } = await client.rpc('list_work_requests', {});
  assert.ok(mine.some((r) => r.id === 'req-demo-1' && r.target_user_id === 'user-yishen'));

  await client.auth.signOut();
  await client.auth.signInWithPassword({ email: 'moqing@nav.local', password: 'password123' });
  const res = await client.rpc('respond_work_request', { p_request_id: reqId, p_accept: true });
  assert.equal(res.data, 'approved');
  assert.equal((await client.rpc('can_maintain_work', { p_work_id: 'work-1' })).data, true);
  const { data: maintainers } = await client.rpc('get_work_maintainers', { p_work_id: 'work-1' });
  assert.deepEqual(maintainers.map((m) => m.username).sort(), ['墨青', '林汐工作室'].sort());
});
