import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const sql = await readFile(new URL('../../supabase/migrations/20261130000300_account_otp.sql',import.meta.url),'utf8');
const old='d0000000-0000-4000-8000-000000000001';
const newUser='d0000000-0000-4000-8000-000000000002';
const session='a0000000-0000-4000-8000-000000000001';
const different='a0000000-0000-4000-8000-000000000002';
const binding='b0000000-0000-4000-8000-000000000001';

test('PostgreSQL：切换前不动旧账号；激活后保护资料、限流，沿用同一账号安全换绑', async t => {
  const db=new PGlite();
  t.after(()=>db.close());
  const val=async (query,args=[])=>Object.values((await db.query(query,args)).rows[0]||{})[0];
  await db.exec([
    'create role anon; create role authenticated; create role service_role; create role supabase_auth_admin;',
    'create schema auth;',
    'create table auth.users(id uuid primary key,email text unique,phone text unique,raw_app_meta_data jsonb default \'{}\',',
    'created_at timestamptz default now(),deleted_at timestamptz,encrypted_password text,',
    'is_anonymous boolean not null default false,email_confirmed_at timestamptz,phone_confirmed_at timestamptz);',
    'create table public.profiles(id uuid primary key references auth.users(id),username text not null,email text,phone text);',
    'create table public.works(user_id uuid references auth.users(id),title text);',
    'create table public.favorites(user_id uuid references auth.users(id));',
    'create table public.pilot_members(user_id uuid references auth.users(id));',
    'create table public.password_reset_codes(code_hash text);',
    'create function public.test_existing_contact_trigger() returns trigger language plpgsql as $$ begin',
    ' if old.email is not null and new.email is null then raise exception \'guard\'; end if;',
    ' return new; end; $$;',
    'create trigger trg_validate_profile_contact before update on public.profiles for each row execute function public.test_existing_contact_trigger();',
  ].join('\n'));
  await db.query("insert into auth.users(id,email,encrypted_password,created_at) values($1,'reader@nav.local','old-hash','2025-01-01')",[old]);
  await db.query("insert into profiles(id,username,email,phone) values($1,'原昵称','stored@example.test','13800138000')",[old]);
  await db.query("insert into works values($1,'原作品')",[old]);
  await db.query("insert into favorites values($1)",[old]);
  await db.query("insert into pilot_members values($1)",[old]);
  await db.exec("insert into password_reset_codes values('legacy');");
  await db.exec(sql);
  await db.exec(sql);
  assert.equal(await val('select cutover_at from yimen_account.settings'),null);
  assert.equal(await val('select email from profiles where id=$1',[old]),'stored@example.test');
  assert.equal(await val("select has_function_privilege('authenticated','public.account_otp_hints(uuid)','EXECUTE')"),false);
  assert.equal(await val("select has_function_privilege('supabase_auth_admin','public.account_otp_access_token(jsonb)','EXECUTE')"),true);
  const cutover=await val('select yimen_account.activate()');
  assert.equal(String(await val('select yimen_account.activate()')),String(cutover));
  assert.equal(await val('select email from profiles where id=$1',[old]),null);
  assert.equal(await val('select password_reset_codes.code_hash from password_reset_codes'),undefined);
  assert.equal((await val('select public.account_otp_hints($1)',[old])).email,'stored@example.test');
  assert.equal(await val('select login_alias from yimen_account.legacy_contacts where user_id=$1',[old]),'reader');
  await assert.rejects(db.query("update profiles set phone='13900000001' where id=$1",[old]),/请在账号安全/);

  const createEvent = user => val('select public.account_otp_before_create($1)',[JSON.stringify({user})]);
  assert.equal((await createEvent({email:'new@nav.local'})).error.http_code,403);
  assert.equal((await createEvent({phone:'8531234567'})).error.http_code,403);
  assert.deepEqual(await createEvent({phone:'8613900000001'}),{});
  await db.exec('update yimen_account.settings set signups_enabled=false;');
  assert.equal((await createEvent({email:'reader@example.test'})).error.http_code,403);
  assert.deepEqual(await createEvent({is_anonymous:true}),{});
  const method=(authentication_method,user_id=old,amr=[])=>val('select public.account_otp_access_token($1)',[
    JSON.stringify({user_id,authentication_method,claims:{amr}}),
  ]);
  assert.ok((await method('password')).claims);
  assert.equal((await method('otp')).error.http_code,403);
  await assert.rejects(db.query("update auth.users set phone='8613900000001' where id=$1",[old]),/须经过依门验证/);
  assert.equal(await val('select phone from auth.users where id=$1',[old]),null);

  const charge=()=>val("select public.account_otp_charge(array['global','contact'],array[10,1],array[600,600])");
  assert.equal(await charge(),true);
  assert.equal(await charge(),false);
  assert.equal(await val("select hits from yimen_account.send_limits where bucket='global'"),1);
  const begin=()=>val("select public.account_otp_begin_binding($1,$2,$3,'phone','+8613900000001','hash')",[binding,old,session]);
  const verify=(sess,digest,allowed=true)=>val('select public.account_otp_verify_binding($1,$2,$3,$4,$5)',[binding,old,sess,digest,allowed]);
  assert.equal(await begin(),true);
  assert.equal(await verify(different,'hash'),null);
  assert.equal(await verify(session,'hash',false),null);
  for(let i=0;i<5;i++) assert.equal(await verify(session,'wrong'),null);
  assert.equal(await verify(session,'hash'),null);
  assert.equal(await begin(),true);
  await db.exec("update yimen_account.bindings set expires_at=now()-interval '1 second';");
  assert.equal(await verify(session,'hash'),null);
  assert.equal(await begin(),true);
  assert.equal((await verify(session,'hash')).applied,false);
  const appMeta=JSON.stringify({yimen_binding_id:binding,yimen_verified_contacts:{phone:'+8613900000001'}});
  // 验码通过也不能直接用旧 Auth 请求换绑；需要同一事务更新服务端专用的标记。
  await assert.rejects(db.query("update auth.users set phone='8613900000001',phone_confirmed_at=now() where id=$1",[old]),/须经过依门验证/);
  await db.transaction(async tx=>{
    await tx.query("update auth.users set phone_confirmed_at=now() where id=$1",[old]);
    await tx.query("update auth.users set encrypted_password='rotated' where id=$1",[old]);
    await tx.query("update auth.users set phone='8613900000001' where id=$1",[old]);
    await tx.query("update auth.users set raw_app_meta_data=$2 where id=$1",[old,appMeta]);
  });
  assert.equal((await verify(session,'hash',false)).applied,true);
  assert.equal(await val('select user_id from works'),old);
  assert.equal(await val('select user_id from favorites'),old);
  assert.equal(await val('select user_id from pilot_members'),old);
  assert.equal(await val('select username from profiles where id=$1',[old]),'原昵称');
  assert.equal((await method('password')).error.http_code,403);
  assert.ok((await method('otp')).claims);
  assert.equal((await method('token_refresh',old,[{method:'password'}])).error.http_code,403);
  await assert.rejects(db.query("update auth.users set encrypted_password='changed' where id=$1",[old]),/使用验证码登录/);
  await assert.rejects(db.query("update auth.users set phone='8613900000002' where id=$1",[old]),/须经过依门验证/);

  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'new@example.test',now())",[newUser]);
  assert.match(await val('select username from profiles where id=$1',[newUser]),/^创作者·/);
  assert.equal((await method('password',newUser)).error.http_code,403);
  assert.ok((await method('otp',newUser)).claims);
  const next='b0000000-0000-4000-8000-000000000003';
  const applyEmail=async address=>{
    assert.equal(await val("select public.account_otp_begin_binding($1,$2,$3,'email',$4,'hash')",[next,old,session,address]),true);
    await val('select public.account_otp_verify_binding($1,$2,$3,$4,true)',[next,old,session,'hash']);
    const metadata=JSON.stringify({yimen_binding_id:next,yimen_verified_contacts:{phone:'+8613900000001',email:address}});
    await db.transaction(async tx=>{
      await tx.query("update auth.users set email_confirmed_at=now() where id=$1",[old]);
      await tx.query("update auth.users set email=$2 where id=$1",[old,address]);
      await tx.query("update auth.users set raw_app_meta_data=$2 where id=$1",[old,metadata]);
    });
  };
  await assert.rejects(applyEmail('new@example.test'),{code:'23505'});
  assert.equal(await val('select email from auth.users where id=$1',[old]),'reader@nav.local');
  await db.query('select public.account_otp_abandon_binding($1,$2,$3)',[next,old,session]);
  await applyEmail('reader@example.test');
  assert.equal(await val('select phone from auth.users where id=$1',[old]),'8613900000001');
  assert.equal(await val('select email from auth.users where id=$1',[old]),'reader@example.test');
  assert.equal(await val('select username from profiles where id=$1',[old]),'原昵称');
  await db.exec(sql);
  assert.equal(String(await val('select cutover_at from yimen_account.settings')),String(cutover));
});
