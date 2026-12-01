import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../../supabase/migrations/20261201000200_idea_vote_integrity.sql', import.meta.url), 'utf8');
const base = await readFile(new URL('../../supabase/migrations/20260808_add_idea_camp.sql', import.meta.url), 'utf8');
const historical = await readFile(new URL('../../supabase/migrations/20260817_restrict_anon_read.sql', import.meta.url), 'utf8');
const ownRead = historical.slice(historical.indexOf('-- ---------- 4.'), historical.indexOf('-- ---------- 5.'));
const alice = '10000000-0000-4000-8000-000000000001';
const bob = '10000000-0000-4000-8000-000000000002';
const temporary = '10000000-0000-4000-8000-000000000003';
const idea = '20000000-0000-4000-8000-000000000001';

for (const upgrade of [false, true]) test(`投票数据库契约：${upgrade ? '已有结构和固定记录升级' : '空库初始化'}，仅执行修补后用户操作`, async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create role fixture_unprivileged;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('fixture.uid', true),'')::uuid $$;
    create function auth.role() returns text language sql as $$ select current_setting('fixture.role', true) $$;
    create function auth.jwt() returns jsonb language sql as $$ select coalesce(nullif(current_setting('fixture.claims', true),''),'{}')::jsonb $$;
    create function public.is_admin() returns boolean language sql as $$ select false $$;
    create function public.set_updated_at() returns trigger language plpgsql as $$ begin return new; end $$;
    create table public.profiles(id uuid primary key,username text,avatar_url text);
    create table public.works(id uuid primary key,user_id uuid,title text,url text,work_type text,visibility text);
    create table public.website_likes(website_id uuid); create table public.favorites(work_id uuid); create table public.comments(website_id uuid);
    grant select on public.profiles,public.works to anon,authenticated,service_role;
  `);
  await db.exec(base);
  if (upgrade) {
    await db.exec(ownRead);
    // 合成部署附加策略只用于验证新限制性契约，应用新迁移前不执行用户操作。
    await db.exec(`create policy fixture_extra_insert on public.idea_votes for insert to authenticated with check (true);
      create policy fixture_extra_delete on public.idea_votes for delete to authenticated using (true);`);
  }
  // 旧接口仅安装无写入的同签名占位，用户操作始终在新迁移应用后执行。
  await db.exec(`create function public.rpc_increment_idea_vote(p_idea_id uuid) returns void language sql as $$ select $$;
    grant execute on function public.rpc_increment_idea_vote(uuid) to anon,authenticated;
    grant select on public.ideas_with_stats to service_role;
    grant select on public.ideas,public.idea_votes,public.idea_comments,public.idea_favorites to service_role;`);
  await db.query('insert into public.profiles(id,username) values($1,\'甲\'),($2,\'乙\'),($3,\'临时\')', [alice,bob,temporary]);
  await db.query("insert into public.ideas(id,user_id,title) values($1,$2,'合成灵感')", [idea,alice]);
  if (upgrade) await db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)', [idea,alice]);
  const columns = async () => (await db.query("select column_name,data_type from information_schema.columns where table_schema='public' and table_name='ideas_with_stats' order by ordinal_position")).rows;
  const beforeColumns = await columns();
  const beforeVotes = (await db.query('select * from public.idea_votes order by id')).rows;
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual(await columns(), beforeColumns);
  assert.deepEqual((await db.query('select * from public.idea_votes order by id')).rows, beforeVotes);
  if (upgrade) assert.equal((await db.query("select count(*)::int as n from pg_policies where schemaname='public' and tablename='idea_votes' and policyname like 'fixture_extra_%'")).rows[0].n,2);
  assert.ok((await db.query("select reloptions from pg_class where oid='public.ideas_with_stats'::regclass")).rows[0].reloptions.includes('security_invoker=true'));
  assert.equal((await db.query("select prosecdef from pg_proc where oid='public.rpc_increment_idea_vote(uuid)'::regprocedure")).rows[0].prosecdef, false);
  for (const role of ['anon','fixture_unprivileged']) assert.equal((await db.query("select has_function_privilege($1,'public.rpc_increment_idea_vote(uuid)','EXECUTE') as allowed",[role])).rows[0].allowed, false);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.rpc_increment_idea_vote(uuid)','EXECUTE') as allowed")).rows[0].allowed,true);
  assert.equal((await db.query("select has_table_privilege('authenticated','public.idea_votes','UPDATE') as allowed")).rows[0].allowed,false);
  const session = async (role, uid, claims = {is_anonymous:false}) => {
    await db.exec('reset role');
    await db.query("select set_config('fixture.uid',$1,false),set_config('fixture.role',$2,false),set_config('fixture.claims',$3,false)", [uid || '',role,JSON.stringify(claims)]);
    await db.exec(`set role ${role}`);
  };
  const count = async () => (await db.query('select vote_count from public.ideas_with_stats where id=$1',[idea])).rows[0].vote_count;
  await session('authenticated',alice);
  if (!upgrade) await db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)',[idea,alice]);
  assert.equal(await count(),1);
  await assert.rejects(db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)',[idea,alice]),{code:'23505'});
  // 并发调度的重复提交由唯一约束和幂等接口兜底；PGlite执行器本身串行，不冒充多连接压力测试。
  await Promise.all(Array.from({length:4},()=>db.query('select public.rpc_increment_idea_vote($1)',[idea])));
  assert.equal(await count(),1);
  await session('authenticated',bob);
  await db.query('select public.rpc_increment_idea_vote($1)',[idea]);
  assert.equal(await count(),2);
  assert.deepEqual((await db.query('select user_id from public.idea_votes')).rows,[{user_id:bob}]);
  await db.query('delete from public.idea_votes where idea_id=$1 and user_id=$2',[idea,alice]);
  assert.equal(await count(),2);
  for (const uid of [alice,bob]) {
    await session('authenticated',uid);
    assert.equal(await count(),2);
    assert.deepEqual((await db.query('select user_id from public.idea_votes')).rows,[{user_id:uid}]);
  }
  await session('anon',null);
  assert.equal(await count(),2);
  assert.deepEqual((await db.query('select user_id from public.idea_votes')).rows,[]);
  await assert.rejects(db.query('select public.rpc_increment_idea_vote($1)',[idea]),{code:'42501'});
  await assert.rejects(db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)',[idea,temporary]),{code:'42501'});
  for (const claims of [{is_anonymous:true},{},{is_anonymous:'false'},{is_anonymous:null}]) {
    await session('authenticated',temporary,claims);
    await assert.rejects(db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)',[idea,temporary]),{code:'42501'});
    await assert.rejects(db.query('select public.rpc_increment_idea_vote($1)',[idea]),{code:'42501'});
    await db.query('delete from public.idea_votes where idea_id=$1',[idea]);
    assert.equal(await count(),2);
  }
  // 已有本人记录也必须遵守当前会话资格，不能只用无记录的临时身份验证撤回。
  for (const claims of [{is_anonymous:true},{},{is_anonymous:'false'},{is_anonymous:null}]) {
    await session('authenticated',alice,claims);
    await db.query('delete from public.idea_votes where idea_id=$1 and user_id=$2',[idea,alice]);
    assert.deepEqual((await db.query('select user_id from public.idea_votes')).rows,[{user_id:alice}]);
    assert.equal(await count(),2);
  }
  await session('authenticated',bob);
  await assert.rejects(db.query('insert into public.idea_votes(idea_id,user_id) values($1,$2)',[idea,temporary]),{code:'42501'});
  await session('authenticated',null);
  await assert.rejects(db.query('select public.rpc_increment_idea_vote($1)',[idea]),{code:'42501'});
  assert.equal(await count(),2);
  await session('service_role',null);
  assert.equal(await count(),2);
  await session('authenticated',alice);
  assert.equal((await db.query('select public.get_creator_stats($1) as stats',[alice])).rows[0].stats.idea_vote_count,2);
  await db.query('delete from public.idea_votes where idea_id=$1 and user_id=$2',[idea,alice]);
  assert.equal(await count(),1);
  await session('authenticated',bob);
  await db.query('delete from public.idea_votes where idea_id=$1 and user_id=$2',[idea,bob]);
  assert.equal(await count(),0);
  await session('anon',null);
  assert.equal(await count(),0);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int as n from public.idea_votes')).rows[0].n,0);
});
