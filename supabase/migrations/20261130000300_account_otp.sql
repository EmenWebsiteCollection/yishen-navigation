-- 仅安装接口。切换需要数据库组在验收后单独执行，默认保持现有账号登录。
begin;

create schema if not exists yimen_account;
revoke all on schema yimen_account from public, anon, authenticated;
create table if not exists yimen_account.settings (
  id boolean primary key default true check (id),
  cutover_at timestamptz,
  signups_enabled boolean not null default false
);
insert into yimen_account.settings (id) values (true) on conflict do nothing;
create table if not exists yimen_account.legacy_contacts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  login_alias text, email_hint text, phone_hint text
);
create table if not exists yimen_account.send_limits (
  bucket text primary key,
  hits integer not null default 1,
  expires_at timestamptz not null
);
create table if not exists yimen_account.bindings (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  channel text not null check (channel in ('email', 'phone')),
  contact text not null,
  digest text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  verified_at timestamptz,
  applied_xid bigint,
  applied_at timestamptz
);
create index if not exists account_otp_bindings_user_idx on yimen_account.bindings(user_id, expires_at);
create index if not exists account_otp_send_limits_expiry_idx on yimen_account.send_limits(expires_at);
revoke all on all tables in schema yimen_account from public, anon, authenticated;
alter table yimen_account.settings enable row level security;
alter table yimen_account.legacy_contacts enable row level security;
alter table yimen_account.send_limits enable row level security;
alter table yimen_account.bindings enable row level security;

create or replace function public.account_otp_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('cutover', cutover_at, 'signups', signups_enabled)
  from yimen_account.settings where id
$$;

create or replace function public.account_otp_hints(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('email', email_hint, 'phone', phone_hint)
    from yimen_account.legacy_contacts where user_id=p_user), '{}'::jsonb)
$$;

-- 只在验证码实际要送出时扣额度。单事务、按固定顺序锁行，避免并发越过上限。
create or replace function public.account_otp_charge(p_keys text[], p_limits int[], p_for_seconds int[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_row int;
  v_now timestamptz := clock_timestamp();
  v_i int;
begin
  if coalesce(array_length(p_keys,1),0) not between 1 and 5
     or array_length(p_keys,1) is distinct from array_length(p_limits,1)
     or array_length(p_keys,1) is distinct from array_length(p_for_seconds,1) then return false; end if;
  begin
    for v_i in 1 .. array_length(p_keys,1) loop
      if p_keys[v_i] is null or p_limits[v_i] not between 1 and 10000
         or p_for_seconds[v_i] not between 1 and 86400 then
        raise sqlstate 'P0100';
      end if;
      insert into yimen_account.send_limits as old (bucket, hits, expires_at)
        values (p_keys[v_i], 1, v_now + make_interval(secs => p_for_seconds[v_i]))
      on conflict (bucket) do update
      set hits = case when old.expires_at <= v_now then 1 else old.hits+1 end,
          expires_at = case when old.expires_at <= v_now then excluded.expires_at else old.expires_at end
      where old.expires_at <= v_now or old.hits < p_limits[v_i];
      get diagnostics v_row = row_count;
      if v_row=0 then raise sqlstate 'P0100'; end if;
    end loop;
  exception when sqlstate 'P0100' then return false;
  end;
  return true;
end $$;

create or replace function public.account_otp_begin_binding(
  p_id uuid, p_user uuid, p_session uuid, p_channel text, p_contact text, p_digest text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,17));
  if exists(select 1 from yimen_account.bindings where user_id=p_user and applied_at is null
    and verified_at is not null and expires_at>clock_timestamp()) then return false; end if;
  delete from yimen_account.bindings where user_id=p_user and applied_at is null;
  insert into yimen_account.bindings(id,user_id,session_id,channel,contact,digest,expires_at)
    values(p_id,p_user,p_session,p_channel,p_contact,p_digest,clock_timestamp()+interval '10 minutes');
  return true;
end $$;

create or replace function public.account_otp_verify_binding(p_id uuid, p_user uuid, p_session uuid, p_digest text, p_allow_apply boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v yimen_account.bindings%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,17));
  select * into v from yimen_account.bindings
    where id=p_id and user_id=p_user and session_id=p_session and expires_at>clock_timestamp()
    for update;
  if not found or v.attempts>=5 or (not p_allow_apply and v.applied_at is null) then return null; end if;
  if p_digest is distinct from v.digest then
    update yimen_account.bindings set attempts=attempts+1 where id=v.id;
    return null;
  end if;
  if v.verified_at is null then
    update yimen_account.bindings set verified_at=clock_timestamp() where id=v.id;
  end if;
  return jsonb_build_object('channel',v.channel,'contact',v.contact,'applied',v.applied_at is not null);
end $$;

create or replace function public.account_otp_abandon_binding(p_id uuid,p_user uuid,p_session uuid)
returns void language sql security definer set search_path = '' as $$
  delete from yimen_account.bindings
  where id=p_id and user_id=p_user and session_id=p_session and applied_at is null
$$;

-- 只有服务端证明过的待绑定记录可以修改 auth.users 中现有账号的联系方式。
-- Auth 的 /user、迟到的原生变更码和原密码找回不能绕过这道检查。
create or replace function yimen_account.guard_auth_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cutover timestamptz;
  v_final auth.users%rowtype;
  v_email_changed boolean := coalesce(lower(old.email),'') is distinct from coalesce(lower(new.email),'');
  v_phone_changed boolean := coalesce(ltrim(old.phone,'+'),'') is distinct from coalesce(ltrim(new.phone,'+'),'');
  v_marker_changed boolean := (new.raw_app_meta_data->>'yimen_binding_id') is distinct from
    (old.raw_app_meta_data->>'yimen_binding_id');
  v_binding yimen_account.bindings%rowtype;
  v_xid bigint := txid_current();
begin
  select cutover_at into v_cutover from yimen_account.settings where id;
  if v_cutover is null or new.deleted_at is not null then return null; end if;
  if not v_marker_changed and (new.raw_app_meta_data->'yimen_verified_contacts') is distinct from
    (old.raw_app_meta_data->'yimen_verified_contacts') then
    raise exception '联系方式须经过依门验证' using errcode='42501';
  end if;
  if not v_marker_changed and not v_email_changed and not v_phone_changed then
    if (old.created_at>=v_cutover or old.raw_app_meta_data ? 'yimen_verified_contacts')
       and new.encrypted_password is distinct from old.encrypted_password then
      raise exception '此账号使用验证码登录' using errcode='42501';
    end if;
    return null;
  end if;
  -- GoTrue 的管理接口在同一事务内分开更新字段。只在事务结束时检查最终值。
  select * into v_final from auth.users where id=new.id;
  if not found or v_final.deleted_at is not null then return null; end if;
  select * into v_binding from yimen_account.bindings
    where id::text=v_final.raw_app_meta_data->>'yimen_binding_id' and user_id=new.id
      and verified_at is not null and (applied_at is null or applied_xid=v_xid) and expires_at>clock_timestamp()
    for update;
  if not found
     or (v_final.raw_app_meta_data->>'yimen_binding_id') is not distinct from (old.raw_app_meta_data->>'yimen_binding_id')
     or (v_binding.channel='email' and (v_phone_changed or lower(v_final.email) is distinct from v_binding.contact or v_final.email_confirmed_at is null))
     or (v_binding.channel='phone' and (v_email_changed or ltrim(v_final.phone,'+') is distinct from ltrim(v_binding.contact,'+') or v_final.phone_confirmed_at is null))
     or v_final.raw_app_meta_data->'yimen_verified_contacts'->>v_binding.channel is distinct from v_binding.contact
     or ((v_final.raw_app_meta_data->'yimen_verified_contacts') - v_binding.channel)
        is distinct from (coalesce(old.raw_app_meta_data->'yimen_verified_contacts','{}'::jsonb) - v_binding.channel) then
    raise exception '联系方式须经过依门验证' using errcode='42501';
  end if;
  update yimen_account.bindings set applied_at=clock_timestamp(),applied_xid=v_xid
    where id=v_binding.id and applied_at is null;
  return null;
end $$;
drop trigger if exists yimen_guard_auth_contact on auth.users;
create constraint trigger yimen_guard_auth_contact after update on auth.users
deferrable initially deferred for each row execute function yimen_account.guard_auth_contact();

-- 旧资料字段原本可公开查询。切换时搬入私有表，不把新登录联系方式写回这两列。
create or replace function yimen_account.guard_profile_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- 兼容已有 Auth 建档触发器，禁止用新用户的邮件或号码生成公开昵称。
  if tg_op='INSERT' and exists (select 1 from auth.users u join yimen_account.settings s on s.id
      where u.id=new.id and not u.is_anonymous and u.created_at>=s.cutover_at) then
    new.username := '创作者·' || right(replace(new.id::text,'-',''),12);
  end if;
  if (new.email is not null or new.phone is not null)
     and exists (select 1 from yimen_account.settings where id and cutover_at is not null) then
    if tg_op='INSERT' then raise exception '请在账号安全中验证联系方式' using errcode='42501'; end if;
    if new.email is distinct from old.email or new.phone is distinct from old.phone then
      raise exception '请在账号安全中验证联系方式' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists yimen_otp_guard_profile_contact on public.profiles;
create trigger yimen_otp_guard_profile_contact before insert or update of email,phone on public.profiles
for each row execute function yimen_account.guard_profile_contact();

create or replace function yimen_account.ensure_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.is_anonymous and (new.email_confirmed_at is not null or new.phone_confirmed_at is not null)
    and exists (select 1 from yimen_account.settings where id and cutover_at is not null and
      (new.created_at>=cutover_at or new.raw_app_meta_data ? 'yimen_verified_contacts')) then
    insert into public.profiles(id,username)
      values(new.id,'创作者·' || right(replace(new.id::text,'-',''),12))
      on conflict(id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists yimen_otp_profile on auth.users;
create trigger yimen_otp_profile after insert or update of email_confirmed_at,phone_confirmed_at,raw_app_meta_data on auth.users
for each row execute function yimen_account.ensure_profile();

-- 运维批准后才执行；不修改 Auth IDs、昵称、作品、收藏、社区成员记录或密码散列。
create or replace function yimen_account.activate() returns timestamptz
language plpgsql set search_path = '' as $$
declare v_cutover timestamptz; v_has_trigger boolean;
begin
  lock table auth.users in share row exclusive mode;
  lock table public.profiles in share row exclusive mode;
  select cutover_at into v_cutover from yimen_account.settings where id for update;
  if v_cutover is not null then return v_cutover; end if;
  select exists(select 1 from pg_trigger where tgrelid='public.profiles'::regclass
    and tgname='trg_validate_profile_contact' and tgenabled='O') into v_has_trigger;
  insert into yimen_account.legacy_contacts(user_id,login_alias,email_hint,phone_hint)
    select u.id, case when u.email ilike '%@nav.local' then split_part(u.email,'@',1) end,
      coalesce(nullif(p.email,''), case when u.email not ilike '%@nav.local' then nullif(u.email,'') end),
      coalesce(nullif(p.phone,''),nullif(u.phone,''))
    from auth.users u left join public.profiles p on p.id=u.id where not coalesce(u.is_anonymous,false)
  on conflict(user_id) do nothing;
  if v_has_trigger then alter table public.profiles disable trigger trg_validate_profile_contact; end if;
  update public.profiles set email=null,phone=null where email is not null or phone is not null;
  if v_has_trigger then alter table public.profiles enable trigger trg_validate_profile_contact; end if;
  if to_regclass('public.password_reset_codes') is not null then delete from public.password_reset_codes; end if;
  v_cutover := clock_timestamp();
  update yimen_account.settings set cutover_at=v_cutover, signups_enabled=true where id;
  return v_cutover;
end $$;

create or replace function public.account_otp_before_create(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_email text := lower(coalesce(event->'user'->>'email',''));
  v_phone text := ltrim(coalesce(event->'user'->>'phone',''),'+');
  v yimen_account.settings%rowtype;
begin
  select * into v from yimen_account.settings where id;
  if v.cutover_at is null or coalesce((event->'user'->>'is_anonymous')::boolean,false) then return '{}'::jsonb; end if;
  if not v.signups_enabled or (v_email='' and v_phone='')
     or v_email like '%.local' or (v_phone<>'' and v_phone !~ '^861[3-9][0-9]{9}$') then
    return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','暂时无法创建账号'));
  end if;
  return '{}'::jsonb;
end $$;

create or replace function public.account_otp_access_token(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_cutover timestamptz;
  v_legacy boolean;
  v_method text := event->>'authentication_method';
  v_amr jsonb := coalesce(event->'claims'->'amr','[]'::jsonb);
begin
  select cutover_at into v_cutover from yimen_account.settings where id;
  if v_cutover is null or v_method='anonymous' then return jsonb_build_object('claims',event->'claims'); end if;
  select created_at<v_cutover and not (coalesce(raw_app_meta_data,'{}'::jsonb) ? 'yimen_verified_contacts')
    into v_legacy from auth.users where id=(event->>'user_id')::uuid;
  if (v_method='password' and not coalesce(v_legacy,false))
     or (v_method in ('otp','magiclink','email/signup') and coalesce(v_legacy,false))
     or v_method in ('recovery','email_change','phone_change')
     or (v_method='token_refresh' and not coalesce(v_legacy,false)
         and exists (select 1 from jsonb_array_elements(v_amr) a where a->>'method'='password')) then
    return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','请使用已验证的登录方式'));
  end if;
  return jsonb_build_object('claims',event->'claims');
end $$;

revoke execute on all functions in schema yimen_account from public, anon, authenticated;
revoke execute on function public.account_otp_settings(), public.account_otp_hints(uuid),
  public.account_otp_charge(text[],int[],int[]),
  public.account_otp_begin_binding(uuid,uuid,uuid,text,text,text),
  public.account_otp_verify_binding(uuid,uuid,uuid,text,boolean), public.account_otp_abandon_binding(uuid,uuid,uuid),
  public.account_otp_before_create(jsonb), public.account_otp_access_token(jsonb)
  from public, anon, authenticated;
grant execute on function public.account_otp_settings(), public.account_otp_hints(uuid),
  public.account_otp_charge(text[],int[],int[]),
  public.account_otp_begin_binding(uuid,uuid,uuid,text,text,text),
  public.account_otp_verify_binding(uuid,uuid,uuid,text,boolean), public.account_otp_abandon_binding(uuid,uuid,uuid) to service_role;
grant execute on function public.account_otp_before_create(jsonb), public.account_otp_access_token(jsonb)
  to supabase_auth_admin;

commit;
