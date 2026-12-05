import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockSupabaseClient } from './mockSupabase.js';

test('mockSupabase: works_with_likes 视图支持筛选、排序、分页和 count', async () => {
  const client = createMockSupabaseClient();
  const { data, count, error } = await client
    .from('works_with_likes')
    .select('*', { count: 'exact' })
    .eq('visibility', 'public')
    .like('work_type', '*website*')
    .order('like_count', { ascending: false })
    .range(0, 1);

  assert.equal(error, null);
  assert.ok(count >= 3);
  assert.equal(data.length, 2);
  assert.ok(data[0].like_count >= data[1].like_count);
  assert.ok(data[0].username);
});

test('mockSupabase: or() 搜索支持 ilike 与 tags.cs 数组包含', async () => {
  const client = createMockSupabaseClient();
  const { data, error } = await client
    .from('works_with_likes')
    .select('id, title, tags')
    .or('title.ilike."%合成器%",tags.cs.{"像素游戏"}');

  assert.equal(error, null);
  const titles = data.map((w) => w.title);
  assert.ok(titles.includes('星尘网页合成器'));
  assert.ok(titles.includes('雨夜信使 · 像素解谜'));
});

test('mockSupabase: ideas_with_stats 支持 not(in) 过滤和投票统计联动', async () => {
  const client = createMockSupabaseClient();
  const { data: before } = await client
    .from('ideas_with_stats')
    .select('*')
    .not('status', 'in', '("done","closed")')
    .order('pinned', { ascending: false });

  assert.ok(before.length >= 3);
  assert.equal(before[0].pinned, true);

  const target = before[1];
  const prevVotes = target.vote_count;
  await client.from('idea_votes').insert({ idea_id: target.id, user_id: 'user-moqing' });

  const { data: after } = await client
    .from('ideas_with_stats')
    .select('*')
    .eq('id', target.id)
    .single();
  assert.equal(after.vote_count, prevVotes + 1);
});

test('mockSupabase: Auth 注册、登录、注销与事件监听工作正常', async () => {
  const client = createMockSupabaseClient();
  const events = [];
  const { data: { subscription } } = client.auth.onAuthStateChange((ev, session) => {
    events.push({ ev, userId: session?.user?.id || null });
  });

  const { data: reg, error: regErr } = await client.auth.signUp({
    email: 'tester@nav.local',
    password: 'secret-password',
  });
  assert.equal(regErr, null);
  assert.ok(reg.user.id);
  assert.equal(reg.user.is_anonymous, false);

  await client.auth.signOut();
  const { data: loggedIn, error: loginErr } = await client.auth.signInWithPassword({
    email: 'tester@nav.local',
    password: 'secret-password',
  });
  assert.equal(loginErr, null);
  assert.equal(loggedIn.user.id, reg.user.id);
  assert.ok(events.some((e) => e.ev === 'SIGNED_IN'));
  assert.ok(events.some((e) => e.ev === 'SIGNED_OUT'));
  subscription.unsubscribe();
});

test('mockSupabase: RPC 点赞取消、浏览量计数、发现 rail 和创作者统计可用', async () => {
  const client = createMockSupabaseClient();
  await client.auth.signInWithPassword({
    email: 'admin@nav.local',
    password: 'password123',
  });

  const { data: adminFlag } = await client.rpc('is_admin');
  assert.equal(adminFlag, true);

  const { data: views1 } = await client.rpc('rpc_increment_view', { p_work_id: 'work-1' });
  const { data: views2 } = await client.rpc('rpc_increment_view', { p_work_id: 'work-1' });
  assert.equal(views2, views1 + 1);

  const { data: rail } = await client.rpc('get_discovery_rail', { p_rail: 'featured', p_limit: 5 });
  assert.ok(rail.length >= 2);
  assert.ok(rail.every((w) => w.featured));

  const { data: stats } = await client.rpc('get_creator_stats', { p_user_id: 'user-yishen' });
  assert.ok(stats.work_count >= 2);
});
