import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// #262 后续：SECURITY DEFINER 写入函数遵守与 #263 策略相同的账号写入资格。
// 先从仓库原迁移装入修补前的函数定义（只作为升级起点），再应用新迁移；
// 所有用户操作均发生在新迁移之后，使用合成身份与固定夹具，无真实服务或数据。
const read = path => readFile(new URL('../../' + path, import.meta.url), 'utf8');
const migration = await read('supabase/migrations/20261206000100_non_voting_rpc_write_eligibility.sql');
const sources = {
  'supabase/migrations/20260808_backend_security_fix.sql': ['rpc_delete_website', 'rpc_delete_comment', 'rpc_unlike', 'rpc_unfavorite', 'rpc_delete_group', 'rpc_delete_idea_comment', 'merge_ideas'],
  'supabase/migrations/20260817_fix_append_adopted_comment_auth.sql': ['append_adopted_comment'],
};
const previous = [];
for (const [path, names] of Object.entries(sources)) {
  const sql = await read(path);
  for (const name of names) {
    const block = sql.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\s*(?:end\\s*\\$\\$;|end\\s*\\n\\$\\$;)`, 'i'))?.[0];
    assert.ok(block, `来源函数应存在：${path}/${name}`);
    previous.push(block);
  }
}

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const admin = '10000000-0000-4000-8000-000000000003';

async function fixture() {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
    grant usage on schema auth to anon,authenticated,service_role;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
    create function auth.role() returns text language sql stable as $$select current_setting('fixture.role',true)$$;
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('fixture.claims',true),''),'{}')::jsonb$$;
    create table public.profiles(id uuid primary key,is_admin boolean not null default false);
    create function public.is_admin() returns boolean language sql security definer set search_path=public stable as
      $$select coalesce((select is_admin from public.profiles where id=auth.uid()),false)$$;
    grant execute on function public.is_admin() to anon,authenticated;
    create table public.works(id uuid primary key default gen_random_uuid(),user_id uuid);
    create table public.groups(id uuid primary key default gen_random_uuid(),user_id uuid);
    create table public.comments(id uuid primary key default gen_random_uuid(),user_id uuid);
    create table public.idea_comments(id uuid primary key default gen_random_uuid(),idea_id uuid,user_id uuid);
    create table public.website_likes(id uuid primary key default gen_random_uuid(),website_id uuid,user_id uuid);
    create table public.favorites(id uuid primary key default gen_random_uuid(),work_id uuid,user_id uuid);
    create table public.work_revisions(id uuid primary key default gen_random_uuid(),work_id uuid,adopted_comment_ids uuid[]);
    create table public.ideas(id uuid primary key default gen_random_uuid(),title text,status text default 'open',related_work_id uuid);
    create table public.idea_votes(idea_id uuid,user_id uuid,created_at timestamptz default now(),primary key(idea_id,user_id));
    create table public.idea_updates(id uuid primary key default gen_random_uuid(),idea_id uuid,user_id uuid,kind text,content text);`);
  // 模拟 Supabase 对 public 函数的默认授权：PUBLIC 可执行，anon/authenticated 另有显式授权。
  for (const block of previous) await db.exec(block);
  await db.exec(`grant execute on all functions in schema public to anon,authenticated,service_role;`);
  await db.query('insert into public.profiles(id,is_admin) values($1,false),($2,false),($3,true)', [owner, other, admin]);
  return db;
}

async function as(db, { uid = owner, claims = { is_anonymous: false }, role = 'authenticated' } = {}) {
  await db.exec('reset role');
  await db.query("select set_config('fixture.uid',$1,false),set_config('fixture.claims',$2,false),set_config('fixture.role',$3,false)",
    [uid || '', JSON.stringify(claims), role]);
  await db.exec(`set role ${role}`);
}

// 库所有者准备一组固定业务数据，返回各对象 id。
async function seed(db) {
  await db.exec('reset role');
  const one = async (sql, args) => (await db.query(sql + ' returning id', args)).rows[0].id;
  const work = await one('insert into public.works(user_id) values($1)', [owner]);
  return {
    work,
    group: await one('insert into public.groups(user_id) values($1)', [owner]),
    comment: await one('insert into public.comments(user_id) values($1)', [owner]),
    ideaComment: await one('insert into public.idea_comments(user_id) values($1)', [owner]),
    like: await one('insert into public.website_likes(website_id,user_id) values($1,$2)', [work, owner]),
    favorite: await one('insert into public.favorites(work_id,user_id) values($1,$2)', [work, owner]),
    revision: await one("insert into public.work_revisions(work_id,adopted_comment_ids) values($1,'{}')", [work]),
  };
}

const snapshot = async db => {
  await db.exec('reset role');
  const out = {};
  for (const t of ['works', 'groups', 'comments', 'idea_comments', 'website_likes', 'favorites', 'work_revisions', 'ideas', 'idea_votes', 'idea_updates'])
    out[t] = (await db.query(`select * from public.${t} order by 1`)).rows;
  return out;
};

const calls = ids => ({
  rpc_delete_website: ['select public.rpc_delete_website($1)', [ids.work]],
  rpc_delete_group: ['select public.rpc_delete_group($1)', [ids.group]],
  rpc_delete_comment: ['select public.rpc_delete_comment($1)', [ids.comment]],
  rpc_delete_idea_comment: ['select public.rpc_delete_idea_comment($1)', [ids.ideaComment]],
  rpc_unlike: ['select public.rpc_unlike($1)', [ids.work]],
  rpc_unfavorite: ['select public.rpc_unfavorite($1)', [ids.work]],
  append_adopted_comment: ['select public.append_adopted_comment($1,$2)', [ids.revision, other]],
});

test('写入函数：迁移幂等、仍为 SECURITY DEFINER，anon 无执行权限', async t => {
  const db = await fixture(); t.after(() => db.close());
  await db.exec(migration);
  await db.exec(migration);
  const rows = (await db.query(`select p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'execute') as anon_exec,
      has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname = any($1) order by p.proname`,
  [[...Object.values(sources).flat()]])).rows;
  assert.equal(rows.length, 8);
  for (const row of rows) {
    assert.equal(row.prosecdef, true, row.proname);
    assert.deepEqual(row.proconfig, ['search_path=public'], row.proname);
    assert.equal(row.anon_exec, false, row.proname);
    assert.equal(row.auth_exec, true, row.proname);
  }
  // 未登录调用方在执行权限层即被拒绝。
  const ids = await seed(db);
  const before = await snapshot(db);
  for (const [name, [sql, args]] of Object.entries(calls(ids))) {
    await as(db, { uid: null, claims: {}, role: 'anon' });
    await assert.rejects(db.query(sql, args), { code: '42501' }, name);
  }
  assert.deepEqual(await snapshot(db), before);
});

test('写入函数：游客、临时会话、异常声明与非本人均安全失败，数据不变', async t => {
  const db = await fixture(); t.after(() => db.close());
  await db.exec(migration);
  const ids = await seed(db);
  const before = await snapshot(db);
  const denied = [
    { uid: null, claims: {} },                       // 身份缺失
    { uid: null, claims: { is_anonymous: false } },  // 声明齐全但无 uid
    { claims: { is_anonymous: true } },              // 临时（匿名）会话
    { claims: {} },                                  // 缺少声明
    { claims: { is_anonymous: 'false' } },           // 非布尔
    { claims: { is_anonymous: null } },
    { claims: { is_anonymous: 0 } },
    { claims: { app_metadata: { is_anonymous: false } } }, // 不接受嵌套位置
  ];
  for (const identity of denied) {
    for (const [name, [sql, args]] of Object.entries(calls(ids))) {
      await as(db, identity);
      await assert.rejects(db.query(sql, args), { code: '42501' }, `${name} ${JSON.stringify(identity)}`);
    }
  }
  // 正式账号但非归属者：删除类与采纳评论被拒；取消点赞/收藏只影响本人（此处无记录）。
  for (const [name, [sql, args]] of Object.entries(calls(ids))) {
    await as(db, { uid: other });
    if (name === 'rpc_unlike' || name === 'rpc_unfavorite') await db.query(sql, args);
    else await assert.rejects(db.query(sql, args), { code: '42501' }, name);
  }
  assert.deepEqual(await snapshot(db), before);
  // merge_ideas 仍只允许管理员；临时会话与普通正式账号均拒绝。
  await db.exec('reset role');
  const target = (await db.query("insert into public.ideas(title) values('目标') returning id")).rows[0].id;
  const source = (await db.query("insert into public.ideas(title) values('来源') returning id")).rows[0].id;
  const ideasBefore = await snapshot(db);
  for (const identity of [{ uid: null, claims: {} }, { claims: { is_anonymous: true } }, { uid: other }]) {
    await as(db, identity);
    await assert.rejects(db.query('select public.merge_ideas($1,$2,$3)', [target, [source], admin]), undefined, JSON.stringify(identity));
  }
  assert.deepEqual(await snapshot(db), ideasBefore);
});

test('写入函数：正式账号本人与管理员的正常操作保持可用', async t => {
  const db = await fixture(); t.after(() => db.close());
  await db.exec(migration);
  // 本人（正式账号）
  let ids = await seed(db);
  await as(db);
  await db.query('select public.append_adopted_comment($1,$2)', [ids.revision, other]);
  await db.query('select public.append_adopted_comment($1,$2)', ['30000000-0000-4000-8000-000000000009', other]); // 不存在的修订仍静默返回
  for (const [name, [sql, args]] of Object.entries(calls(ids))) if (name !== 'append_adopted_comment') await db.query(sql, args);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select adopted_comment_ids from public.work_revisions where id=$1', [ids.revision])).rows[0].adopted_comment_ids, [other]);
  for (const [table, id] of [['works', ids.work], ['groups', ids.group], ['comments', ids.comment], ['idea_comments', ids.ideaComment], ['website_likes', ids.like], ['favorites', ids.favorite]])
    assert.equal((await db.query(`select 1 from public.${table} where id=$1`, [id])).rows.length, 0, table);

  // 管理员管理他人内容（原管理员分支位置不变）。
  ids = await seed(db);
  await as(db, { uid: admin });
  for (const name of ['append_adopted_comment', 'rpc_delete_group', 'rpc_delete_comment', 'rpc_delete_idea_comment', 'rpc_delete_website']) {
    const [sql, args] = calls(ids)[name];
    await db.query(sql, args);
  }
  // 管理员取消点赞/收藏只作用于自己的记录，不删除他人记录。
  await db.query('select public.rpc_unlike($1)', [ids.work]);
  await db.query('select public.rpc_unfavorite($1)', [ids.work]);
  await db.exec('reset role');
  assert.equal((await db.query('select 1 from public.website_likes where id=$1', [ids.like])).rows.length, 1);
  assert.equal((await db.query('select 1 from public.favorites where id=$1', [ids.favorite])).rows.length, 1);
  assert.equal((await db.query('select 1 from public.works where id=$1', [ids.work])).rows.length, 0);

  // 管理员合并想法照常工作。
  const target = (await db.query("insert into public.ideas(title) values('目标') returning id")).rows[0].id;
  const source = (await db.query("insert into public.ideas(title) values('来源') returning id")).rows[0].id;
  await db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)', [source, owner]);
  await as(db, { uid: admin });
  await db.query('select public.merge_ideas($1,$2,$3)', [target, [source], other]);
  await db.exec('reset role');
  assert.equal((await db.query('select status from public.ideas where id=$1', [source])).rows[0].status, 'closed');
  assert.equal((await db.query('select 1 from public.idea_votes where idea_id=$1 and user_id=$2', [target, owner])).rows.length, 1);
});

test('前提函数缺失时整体回滚', async t => {
  const db = await fixture(); t.after(() => db.close());
  await db.exec('drop function public.merge_ideas(uuid,uuid[],uuid)');
  const sig = async () => (await db.query("select p.oid::regprocedure::text as s, pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1")).rows;
  const before = await sig();
  await assert.rejects(db.exec(migration), { code: '42883' });
  await db.exec('rollback');
  assert.deepEqual(await sig(), before);
});
