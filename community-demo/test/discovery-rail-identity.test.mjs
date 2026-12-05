import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// #133 的归属校验：个性化 rail（favorites / following）只允许本人使用。
// 合成身份与固定夹具，无真实服务或数据；先装入 20260817 版本作为升级起点，再应用新迁移。
const read = path => readFile(new URL('../../' + path, import.meta.url), 'utf8');
const previous = await read('supabase/migrations/20260817_fix_discovery_rail_idor.sql');
const migration = await read('supabase/migrations/20261205000200_discovery_rail_null_identity.sql');

const owner = '10000000-0000-4000-8000-000000000001';
const author = '10000000-0000-4000-8000-000000000002';

async function fixture() {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to anon,authenticated;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
    create table public.works(id uuid primary key default gen_random_uuid(),user_id uuid,visibility text default 'public',
      tags text[],styles text[],tools text[],work_type text);
    create table public.works_discovery(id uuid primary key,user_id uuid,visibility text,created_at timestamptz default now(),
      updated_at timestamptz default now(),featured boolean default false,like_count int default 0,favorite_count int default 0,
      comment_count int default 0,tags text[],styles text[],tools text[],work_type text);
    create table public.favorites(work_id uuid,user_id uuid);
    create table public.follows(follower_id uuid,following_id uuid);`);
  await db.exec(previous);
  // 固定数据：owner 收藏了一件带 tag 的作品，并关注 author；另有一件 author 的同 tag 作品。
  const fav = '20000000-0000-4000-8000-000000000001';
  const rec = '20000000-0000-4000-8000-000000000002';
  await db.query(`insert into public.works(id,user_id,tags) values($1,$2,'{synthetic}'),($3,$2,'{synthetic}')`, [fav, author, rec]);
  await db.query(`insert into public.works_discovery(id,user_id,visibility,tags,created_at)
    values($1,$2,'public','{synthetic}',now()-interval '1 day'),($3,$2,'public','{synthetic}',now())`, [fav, author, rec]);
  await db.query('insert into public.favorites values($1,$2)', [fav, owner]);
  await db.query('insert into public.follows values($1,$2)', [owner, author]);
  return db;
}

async function as(db, uid, role) {
  await db.exec('reset role');
  await db.query("select set_config('fixture.uid',$1,false)", [uid || '']);
  await db.exec(`set role ${role}`);
}
const rail = (db, name, user) => db.query('select id from public.get_discovery_rail($1,$2,null,12,$3)', [name, user, []]);

test('discovery rail：未登录调用方不能读取他人个性化 rail', async t => {
  const db = await fixture(); t.after(() => db.close());
  await db.exec(migration);
  await db.exec(migration);
  for (const name of ['favorites', 'following']) {
    await as(db, null, 'anon');
    await assert.rejects(rail(db, name, owner), { code: '42501' }, name);
    await as(db, author, 'authenticated');
    await assert.rejects(rail(db, name, owner), { code: '42501' }, name);
  }
});

test('discovery rail：本人、游客降级与公开 rail 保持原行为', async t => {
  const db = await fixture(); t.after(() => db.close());
  await db.exec(migration);
  await as(db, owner, 'authenticated');
  assert.equal((await rail(db, 'following', owner)).rows.length, 2);
  assert.equal((await rail(db, 'favorites', owner)).rows.length, 2);
  // p_user_id 为空时降级为 latest，未登录也可用。
  await as(db, null, 'anon');
  assert.equal((await rail(db, 'favorites', null)).rows.length, 2);
  assert.equal((await rail(db, 'latest', owner)).rows.length, 2);
  await db.exec('reset role');
  const fn = (await db.query(`select p.prosecdef, has_function_privilege('anon', p.oid, 'execute') as anon_exec
    from pg_proc p where p.proname='get_discovery_rail'`)).rows;
  assert.deepEqual(fn, [{ prosecdef: true, anon_exec: true }]);
});
