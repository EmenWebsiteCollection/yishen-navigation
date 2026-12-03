import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const anchors = JSON.parse(await readFile(new URL('./fixtures/non-voting-policy-contract.json', import.meta.url),'utf8'));
// 从仓库的明确来源定位策略，不在测试中重复保存历史判定文本。
const policies = await Promise.all(anchors.map(async anchor => {
  const source = await readFile(new URL('../../' + anchor.source, import.meta.url), 'utf8');
  const name = anchor.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const object = `${anchor.schema}\\.${anchor.table}`;
  const sql = source.match(new RegExp(`create\\s+policy\\s+"?${name}"?\\s+on\\s+${object}\\b[^;]*;`, 'i'))?.[0];
  assert.ok(sql, `来源策略应存在：${anchor.source}/${anchor.name}`);
  function clause(pattern) {
    const match = pattern.exec(sql);
    if (!match) return null;
    let depth = 1, quoted = false;
    for (let i = match.index + match[0].length, start = i; i < sql.length; i++) {
      if (sql[i] === "'") {
        if (quoted && sql[i+1] === "'") { i++; continue; }
        quoted = !quoted;
      } else if (!quoted) {
        if (sql[i] === '(') depth++;
        if (sql[i] === ')' && --depth === 0) return sql.slice(start, i).trim();
      }
    }
    throw new Error('策略括号不完整');
  }
  const using = clause(/\busing\s*\(/i);
  const check = clause(/\bwith\s+check\s*\(/i);
  const strict = "((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)";
  const expected = value => value === null ? null : value.includes('app_metadata')
    ? value.replace(/not\s+coalesce\((?:(?!\bfalse\b)[\s\S])*\bfalse\s*\)/i, strict)
    : `(${value}) and ${strict}`;
  return {...anchor, sql, using, check, final_using:expected(using), final_check:expected(check)};
}));
const migration = await readFile(new URL('../../supabase/migrations/20261201000300_non_voting_write_eligibility.sql',import.meta.url),'utf8');
const owner='10000000-0000-4000-8000-000000000001';
const other='10000000-0000-4000-8000-000000000002';
const sourceWork='20000000-0000-4000-8000-000000000001';
const targetWork='20000000-0000-4000-8000-000000000002';
const catalog = async db => (await db.query(`select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
  from pg_policies where schemaname in ('public','storage') order by schemaname,tablename,policyname`)).rows;

async function fixture(storage) {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to anon,authenticated;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
    create function auth.role() returns text language sql as $$select current_setting('fixture.role',true)$$;
    create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('fixture.claims',true),''),'{}')::jsonb$$;
    create function public.is_admin() returns boolean language sql as $$select coalesce(nullif(current_setting('fixture.admin',true),'')::boolean,false)$$;`);
  for (const table of new Set(policies.filter(p=>p.schema==='public').map(p=>p.table))) {
    await db.exec(`create table public.${table}(id uuid primary key default gen_random_uuid(),user_id uuid,created_by uuid,
      follower_id uuid,work_id uuid,${table==='works'?'':'source_work_id uuid,target_work_id uuid,'}visibility text default 'public',note text);
      alter table public.${table} enable row level security;grant select,insert,update,delete on public.${table} to authenticated;
      grant select on public.${table} to anon;`);
    const own=['website_likes','favorites','follows','work_revisions','comment_feedback','user_memories','groups'].includes(table);
    const field=table==='follows'?'follower_id':table==='work_revisions'?'created_by':'user_id';
    await db.exec(`create policy fixture_read on public.${table} for select using (${own?`auth.uid()=${field}`:"visibility='public' or auth.uid()=user_id or is_admin()"});`);
  }
  await db.exec(`create policy fixture_unrelated on public.groups for select using ((auth.jwt()->'app_metadata') is not null and false);`);
  if (storage) await db.exec(`create schema storage;grant usage on schema storage to anon,authenticated;
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,note text);
    alter table storage.objects enable row level security;grant select on storage.objects to anon;grant select,insert on storage.objects to authenticated;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    create policy fixture_storage_read on storage.objects for select using (true);
    create policy fixture_storage_exception on storage.objects for insert with check(bucket_id='fixture-public');`);
  for(const p of policies){if(p.schema==='storage'&&!storage)continue;await db.exec(p.sql);}
  // 仅用库所有者准备固定记录；用户操作全部发生在新迁移应用之后。
  await db.query('insert into public.works(id,user_id) values($1,$2),($3,$4)',[sourceWork,owner,targetWork,other]);
  return db;
}

for(const storage of [false,true])test(`非投票资格：${storage?'包含Storage':'不含Storage'}的最终策略矩阵与修补后契约`,async t=>{
  const db=await fixture(storage);t.after(()=>db.close());
  const before=await catalog(db);
  await db.exec(migration);
  const after=await catalog(db);
  await db.exec(migration);
  assert.deepEqual(await catalog(db),after);
  const targets=new Set(policies.filter(p=>storage||p.schema!=='storage').map(p=>`${p.schema}.${p.table}.${p.name}`));
  assert.equal(after.filter(p=>targets.has(`${p.schemaname}.${p.tablename}.${p.policyname}`)).length,storage?30:29);
  for(const old of before){
    const current=after.find(p=>p.schemaname===old.schemaname&&p.tablename===old.tablename&&p.policyname===old.policyname);
    assert.ok(current);
    assert.deepEqual({roles:current.roles,cmd:current.cmd,permissive:current.permissive},{roles:old.roles,cmd:old.cmd,permissive:old.permissive});
    const selected=policies.find(p=>p.schema===old.schemaname&&p.table===old.tablename&&p.name===old.policyname);
    if(!selected){assert.deepEqual(current,old);continue;}
    // 让PostgreSQL解析期望的完整前后条件，比较USING和CHECK，含原本隐式CHECK=null。
    const qualifier=[selected.final_using===null?'':`using (${selected.final_using})`,selected.final_check===null?'':`with check (${selected.final_check})`].join(' ');
    await db.exec(`create policy fixture_expected on ${selected.schema}.${selected.table} for ${selected.command} to ${selected.roles} ${qualifier}`);
    const expected=(await db.query("select qual,with_check from pg_policies where schemaname=$1 and tablename=$2 and policyname='fixture_expected'",[selected.schema,selected.table])).rows[0];
    assert.deepEqual({qual:current.qual,with_check:current.with_check},expected);
    await db.exec(`drop policy fixture_expected on ${selected.schema}.${selected.table}`);
  }
  const session=async(claims={is_anonymous:false},admin=false,uid=owner,role='authenticated')=>{
    await db.exec('reset role');await db.query("select set_config('fixture.uid',$1,false),set_config('fixture.claims',$2,false),set_config('fixture.admin',$3,false),set_config('fixture.role',$4,false)",[uid||'',JSON.stringify(claims),String(admin),role]);await db.exec(`set role ${role}`);
  };
  const fields={user_id:owner,created_by:owner,follower_id:owner,source_work_id:sourceWork,target_work_id:targetWork};
  for(const table of new Set(policies.filter(p=>p.schema==='public').map(p=>p.table))){
    const defs=policies.filter(p=>p.schema==='public'&&p.table===table);
    const names=Object.keys(fields).filter(key=>table!=='works'||!['source_work_id','target_work_id'].includes(key));
    const data=names.map(key=>fields[key]);const insert=`insert into public.${table}(${names.join(',')},note) values(${names.map((_,i)=>'$'+(i+1)).join(',')},'initial') returning id`;
    await session();const inserted=await db.query(insert,data);const id=inserted.rows[0].id;
    for(const claims of [{is_anonymous:true},{},{is_anonymous:'false'},{is_anonymous:null},{is_anonymous:0}]){
      await session(claims);
      if(defs.some(p=>p.command==='INSERT'))await assert.rejects(db.query(insert,data),{code:'42501'});
      if(defs.some(p=>p.command==='UPDATE'))assert.equal((await db.query(`update public.${table} set note='changed' where id=$1 returning id`,[id])).rows.length,0);
      if(defs.some(p=>p.command==='DELETE'))assert.equal((await db.query(`delete from public.${table} where id=$1 returning id`,[id])).rows.length,0);
    }
    await session();
    assert.equal((await db.query(`select note from public.${table} where id=$1`,[id])).rows[0].note,'initial');
    if(defs.some(p=>p.command==='UPDATE'))assert.equal((await db.query(`update public.${table} set note='valid' where id=$1 returning id`,[id])).rows.length,1);
    if(defs.some(p=>p.command==='DELETE'))assert.equal((await db.query(`delete from public.${table} where id=$1 returning id`,[id])).rows.length,1);
  }
  // 原有管理员分支仍能管理其他所有者；不把旧已被替换的管理员条件恢复到个人表。
  await session();const group=(await db.query('insert into public.works(user_id) values($1) returning id',[owner])).rows[0].id;
  await session({},true,other);
  assert.equal((await db.query('update public.works set note=\'admin\' where id=$1 returning id',[group])).rows.length,1);
  assert.equal((await db.query('delete from public.works where id=$1 returning id',[group])).rows.length,1);
  await session({},false,null,'anon');
  assert.ok((await db.query('select id from public.works where visibility=\'public\'')).rows.length>=2);
  if(storage){
    await session();await db.query("insert into storage.objects(bucket_id,name) values('work_deploys',$1)",[sourceWork+'/synthetic.txt']);
    await session({is_anonymous:true});
    await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('work_deploys',$1)",[sourceWork+'/synthetic.txt']),{code:'42501'});
    // 无关Storage例外保持原样，本迁移不宣称收紧所有存储桶。
    await db.query("insert into storage.objects(bucket_id,name) values('fixture-public','synthetic.txt')");
  }
});

test('缺少已要求的目标策略时原子回滚，不扫描无关策略',async t=>{
  const db=await fixture(true);t.after(()=>db.close());
  await db.exec('drop policy work_deploys_owner_insert on storage.objects');
  const before=await catalog(db);
  await assert.rejects(db.exec(migration),{code:'42704'});
  await db.exec('rollback');
  assert.deepEqual(await catalog(db),before);
});
