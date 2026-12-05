-- ============================================================================
-- 20261206000200_work_maintainers.sql
-- #237 第 05 项（PR 1）：作品共同维护与主动交接
--
--   - works.user_id 仍是唯一「作者」，含义不变，已有数据零回填。
--   - work_maintainers：作者以外的共同维护者（上限 5 人）。
--   - work_ownership_requests：邀请（invite）/ 交接（transfer）请求，对方接受才生效；
--     claim（认领）先预留取值，流程在 PR 2 实现。
--   - work_ownership_events：只追加的归属变更记录。
--   - can_maintain_work()：作者 / 维护者 / 管理员，且非临时会话。作品编辑、部署桶、
--     作品关联的写权限改为调用它；删除作品仍只限作者和管理员。
--   - user_id / visibility / group_id 保护触发器：维护者能编辑作品后，RLS 拦不住其改写
--     这三列，故 user_id 只能经交接 RPC 或管理员修改，可见性和分组只能由作者或管理员修改。
--
-- 三张表只开放 SELECT，写入全部走下方 SECURITY DEFINER RPC。
-- 临时会话判定沿用 #262：JWT 顶层 is_anonymous 必须为 JSON 布尔 false。
-- 幂等：可重复执行。依赖 sql/006（is_admin）、20260809（work_deploys）、20260808_add_discovery。
-- ============================================================================
begin;

-- ---------- 1. 表 ----------
create table if not exists public.work_maintainers (
  work_id uuid not null references public.works(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (work_id, user_id)
);
create index if not exists idx_work_maintainers_user on public.work_maintainers(user_id);

create table if not exists public.work_ownership_requests (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.works(id) on delete cascade,
  kind text not null check (kind in ('invite', 'transfer', 'claim')),
  requester_id uuid references public.profiles(id) on delete set null,
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'withdrawn', 'expired')),
  evidence text check (evidence is null or char_length(evidence) <= 2000),
  result text check (result is null or result in ('owner', 'maintainer')),
  decided_by uuid references public.profiles(id) on delete set null,
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '14 days'),
  decided_at timestamptz
);
-- 同一作品对同一用户同类请求只能有一条待处理；同一作品同时只能有一条待处理交接
create unique index if not exists uq_work_requests_pending
  on public.work_ownership_requests(work_id, kind, target_user_id) where status = 'pending';
create unique index if not exists uq_work_transfer_pending
  on public.work_ownership_requests(work_id) where status = 'pending' and kind = 'transfer';
create index if not exists idx_work_requests_target
  on public.work_ownership_requests(target_user_id, status);
create index if not exists idx_work_requests_requester
  on public.work_ownership_requests(requester_id, status);

-- 不设作品外键：作品删除后变更记录仍保留，便于站务追溯
create table if not exists public.work_ownership_events (
  id bigint generated always as identity primary key,
  work_id uuid not null,
  action text not null check (action in (
    'maintainer_added', 'maintainer_removed', 'maintainer_left', 'owner_transferred'
  )),
  actor_id uuid,
  from_user_id uuid,
  to_user_id uuid,
  request_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_work_events_work on public.work_ownership_events(work_id, created_at);

-- ---------- 2. 权限函数 ----------
create or replace function public.is_work_maintainer(p_work_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and exists (select 1 from public.work_maintainers m
                  where m.work_id = p_work_id and m.user_id = auth.uid());
$$;

create or replace function public.can_maintain_work(p_work_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() -> 'is_anonymous') = 'false'::jsonb, false)
     and (
       public.is_admin()
       or exists (select 1 from public.works w where w.id = p_work_id and w.user_id = auth.uid())
       or exists (select 1 from public.work_maintainers m
                   where m.work_id = p_work_id and m.user_id = auth.uid())
     );
$$;

-- 存储路径首段是文本，非 uuid 时直接拒绝而不是抛类型转换错误
create or replace function public.can_maintain_work_folder(p_folder text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select case
    when p_folder ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.can_maintain_work(p_folder::uuid)
    else false
  end;
$$;

revoke all on function public.is_work_maintainer(uuid) from public;
revoke all on function public.can_maintain_work(uuid) from public;
revoke all on function public.can_maintain_work_folder(text) from public;
grant execute on function public.is_work_maintainer(uuid) to anon, authenticated;
grant execute on function public.can_maintain_work(uuid) to anon, authenticated;
grant execute on function public.can_maintain_work_folder(text) to anon, authenticated;

-- ---------- 3. 表级 RLS（只读；写入只走 RPC） ----------
alter table public.work_maintainers enable row level security;
alter table public.work_ownership_requests enable row level security;
alter table public.work_ownership_events enable row level security;

drop policy if exists work_maintainers_select on public.work_maintainers;
create policy work_maintainers_select on public.work_maintainers
  for select using (exists (select 1 from public.works w where w.id = work_id));

drop policy if exists work_requests_select_party on public.work_ownership_requests;
create policy work_requests_select_party on public.work_ownership_requests
  for select using (
    auth.uid() = requester_id
    or auth.uid() = target_user_id
    or exists (select 1 from public.works w where w.id = work_id and w.user_id = auth.uid())
    or public.is_admin()
  );

drop policy if exists work_events_select_maintainers on public.work_ownership_events;
create policy work_events_select_maintainers on public.work_ownership_events
  for select using (public.can_maintain_work(work_id));

revoke all on public.work_maintainers, public.work_ownership_requests, public.work_ownership_events
  from public, anon, authenticated;
grant select on public.work_maintainers to anon, authenticated;
grant select on public.work_ownership_requests, public.work_ownership_events to authenticated;

-- ---------- 4. 作品及相关写权限改用 can_maintain_work ----------
alter policy "works_select_public_or_owner" on public.works
  using (visibility = 'public' or auth.uid() = user_id or is_admin() or public.is_work_maintainer(id));

alter policy "works_update_own" on public.works
  using (public.can_maintain_work(id));

alter policy "work_relations_insert_own" on public.work_relations
  with check (auth.uid() = created_by
    and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
    and (public.can_maintain_work(source_work_id) or public.can_maintain_work(target_work_id)));

do $$ begin
  if to_regclass('storage.objects') is not null then
    alter policy "work_deploys_owner_insert" on storage.objects
      with check (bucket_id = 'work_deploys'
        and auth.role() = 'authenticated'
        and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
        and public.can_maintain_work_folder((storage.foldername(name))[1]));
    alter policy "work_deploys_owner_update" on storage.objects
      using (bucket_id = 'work_deploys'
        and auth.role() = 'authenticated'
        and public.can_maintain_work_folder((storage.foldername(name))[1]));
    alter policy "work_deploys_owner_delete" on storage.objects
      using (bucket_id = 'work_deploys'
        and auth.role() = 'authenticated'
        and public.can_maintain_work_folder((storage.foldername(name))[1]));
  end if;
end $$;

-- ---------- 5. 作者 / 可见性 / 分组保护触发器 ----------
create or replace function public.protect_work_owner_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- auth.uid() 为空：服务端（service_role）或控制台直连，沿用原有信任边界
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     and coalesce(current_setting('yishen.work_ownership_rpc', true), '') <> 'on' then
    raise exception 'permission denied: 作者只能通过交接流程变更'
      using errcode = '42501';
  end if;

  if auth.uid() is distinct from old.user_id
     and coalesce(current_setting('yishen.work_ownership_rpc', true), '') <> 'on'
     and (new.visibility is distinct from old.visibility
          or new.group_id is distinct from old.group_id) then
    raise exception 'permission denied: 只有作者可以修改可见性和分组'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_work_owner_fields on public.works;
create trigger trg_protect_work_owner_fields
  before update on public.works
  for each row execute function public.protect_work_owner_fields();

-- ---------- 6. RPC ----------
-- 内部：要求已登录且非临时会话
create or replace function public.work_ownership_require_member()
returns uuid
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if auth.uid() is null or not coalesce((auth.jwt() -> 'is_anonymous') = 'false'::jsonb, false) then
    raise exception '请先登录正式账号' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- 内部：把过期的待处理请求标记为 expired
create or replace function public.work_ownership_expire_stale(p_work_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.work_ownership_requests
     set status = 'expired', decided_at = now()
   where status = 'pending' and expires_at <= now()
     and (p_work_id is null or work_id = p_work_id);
$$;

create or replace function public.invite_work_maintainer(p_work_id uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  v_owner uuid;
  v_count int;
  v_id uuid;
begin
  select user_id into v_owner from public.works where id = p_work_id for update;
  if v_owner is null then raise exception '作品不存在'; end if;
  if v_uid <> v_owner and not public.is_admin() then
    raise exception '只有作者可以邀请维护者' using errcode = '42501';
  end if;
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception '用户不存在';
  end if;
  if p_user_id = v_owner then raise exception '作者本人无需邀请'; end if;
  if exists (select 1 from public.work_maintainers where work_id = p_work_id and user_id = p_user_id) then
    raise exception '对方已是维护者';
  end if;

  perform public.work_ownership_expire_stale(p_work_id);
  if exists (select 1 from public.work_ownership_requests
              where work_id = p_work_id and kind = 'invite'
                and target_user_id = p_user_id and status = 'pending') then
    raise exception '已邀请过对方，请等待回应';
  end if;

  select (select count(*) from public.work_maintainers where work_id = p_work_id)
       + (select count(*) from public.work_ownership_requests
           where work_id = p_work_id and kind = 'invite' and status = 'pending')
    into v_count;
  if v_count >= 5 then raise exception '维护者（含待接受邀请）最多 5 人'; end if;

  insert into public.work_ownership_requests (work_id, kind, requester_id, target_user_id)
  values (p_work_id, 'invite', v_uid, p_user_id)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.request_work_transfer(p_work_id uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  v_owner uuid;
  v_id uuid;
begin
  select user_id into v_owner from public.works where id = p_work_id for update;
  if v_owner is null then raise exception '作品不存在'; end if;
  if v_uid <> v_owner and not public.is_admin() then
    raise exception '只有作者可以发起交接' using errcode = '42501';
  end if;
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception '用户不存在';
  end if;
  if p_user_id = v_owner then raise exception '不能交接给作者本人'; end if;

  perform public.work_ownership_expire_stale(p_work_id);
  if exists (select 1 from public.work_ownership_requests
              where work_id = p_work_id and kind = 'transfer' and status = 'pending') then
    raise exception '已有待接受的交接，请先撤回';
  end if;

  insert into public.work_ownership_requests (work_id, kind, requester_id, target_user_id)
  values (p_work_id, 'transfer', v_uid, p_user_id)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.respond_work_request(p_request_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  r public.work_ownership_requests%rowtype;
  v_owner uuid;
  v_count int;
begin
  select * into r from public.work_ownership_requests where id = p_request_id for update;
  if r.id is null or r.target_user_id <> v_uid or r.kind not in ('invite', 'transfer') then
    raise exception '请求不存在';
  end if;
  if r.status <> 'pending' then raise exception '该请求已处理'; end if;
  if r.expires_at <= now() then
    update public.work_ownership_requests set status = 'expired', decided_at = now() where id = r.id;
    return 'expired';
  end if;

  if not coalesce(p_accept, false) then
    update public.work_ownership_requests
       set status = 'rejected', decided_by = v_uid, decided_at = now()
     where id = r.id;
    return 'rejected';
  end if;

  select user_id into v_owner from public.works where id = r.work_id for update;
  if v_owner is null then raise exception '作品不存在'; end if;

  if r.kind = 'invite' then
    if v_owner = v_uid then raise exception '你已是该作品作者'; end if;
    select count(*) into v_count from public.work_maintainers where work_id = r.work_id;
    if v_count >= 5 then raise exception '维护者已满 5 人'; end if;
    insert into public.work_maintainers (work_id, user_id, added_by)
    values (r.work_id, v_uid, r.requester_id)
    on conflict do nothing;
    insert into public.work_ownership_events (work_id, action, actor_id, to_user_id, request_id)
    values (r.work_id, 'maintainer_added', v_uid, v_uid, r.id);
  else
    -- 交接发起后作者已变（例如管理员改过），旧请求作废
    if r.requester_id is distinct from v_owner
       and not exists (select 1 from public.profiles p where p.id = r.requester_id and p.is_admin) then
      update public.work_ownership_requests set status = 'expired', decided_at = now() where id = r.id;
      raise exception '作品作者已变更，该交接已失效';
    end if;
    perform set_config('yishen.work_ownership_rpc', 'on', true);
    -- 原作者默认留作维护者；分组属于原作者，交接后清空
    update public.works set user_id = v_uid, group_id = null where id = r.work_id;
    perform set_config('yishen.work_ownership_rpc', '', true);
    delete from public.work_maintainers where work_id = r.work_id and user_id = v_uid;
    insert into public.work_maintainers (work_id, user_id, added_by)
    values (r.work_id, v_owner, v_uid)
    on conflict do nothing;
    insert into public.work_ownership_events (work_id, action, actor_id, from_user_id, to_user_id, request_id)
    values (r.work_id, 'owner_transferred', v_uid, v_owner, v_uid, r.id);
    insert into public.work_ownership_events (work_id, action, actor_id, to_user_id, request_id)
    values (r.work_id, 'maintainer_added', v_uid, v_owner, r.id);
    -- 新作者若有待接受的维护邀请，一并作废
    update public.work_ownership_requests
       set status = 'withdrawn', decided_at = now()
     where work_id = r.work_id and status = 'pending' and kind = 'invite' and target_user_id = v_uid;
  end if;

  update public.work_ownership_requests
     set status = 'approved', decided_by = v_uid, decided_at = now(),
         result = case when r.kind = 'transfer' then 'owner' else 'maintainer' end
   where id = r.id;
  return 'approved';
end;
$$;

create or replace function public.withdraw_work_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  r public.work_ownership_requests%rowtype;
begin
  select * into r from public.work_ownership_requests where id = p_request_id for update;
  if r.id is null then raise exception '请求不存在'; end if;
  if r.requester_id is distinct from v_uid
     and not exists (select 1 from public.works w where w.id = r.work_id and w.user_id = v_uid)
     and not public.is_admin() then
    raise exception '请求不存在';
  end if;
  if r.status <> 'pending' then raise exception '该请求已处理'; end if;
  update public.work_ownership_requests
     set status = 'withdrawn', decided_by = v_uid, decided_at = now()
   where id = r.id;
end;
$$;

create or replace function public.remove_work_maintainer(p_work_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  v_owner uuid;
  v_self boolean := (p_user_id = v_uid);
begin
  select user_id into v_owner from public.works where id = p_work_id for update;
  if v_owner is null then raise exception '作品不存在'; end if;
  if not v_self and v_uid <> v_owner and not public.is_admin() then
    raise exception '只有作者可以移除维护者' using errcode = '42501';
  end if;
  delete from public.work_maintainers where work_id = p_work_id and user_id = p_user_id;
  if not found then raise exception '对方不是该作品的维护者'; end if;
  insert into public.work_ownership_events (work_id, action, actor_id, from_user_id)
  values (p_work_id, case when v_self then 'maintainer_left' else 'maintainer_removed' end, v_uid, p_user_id);
end;
$$;

-- 详情页：维护者列表（作品对调用者可见时才返回）
create or replace function public.get_work_maintainers(p_work_id uuid)
returns table (user_id uuid, username text, avatar_url text, created_at timestamptz)
language sql
security invoker
set search_path = public
stable
as $$
  select m.user_id, p.username, p.avatar_url, m.created_at
    from public.work_maintainers m
    join public.profiles p on p.id = m.user_id
   where m.work_id = p_work_id
   order by m.created_at;
$$;

-- 个人中心 / 编辑页：与我相关的请求（我收到的、我发出的、我作为作者的作品上的）
create or replace function public.list_work_requests(p_work_id uuid default null)
returns table (
  id uuid, work_id uuid, work_title text, kind text, status text,
  requester_id uuid, requester_name text, target_user_id uuid, target_name text,
  created_at timestamptz, expires_at timestamptz, decided_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
begin
  perform public.work_ownership_expire_stale(p_work_id);
  return query
  select q.id, q.work_id, w.title, q.kind, q.status,
         q.requester_id, rp.username, q.target_user_id, tp.username,
         q.created_at, q.expires_at, q.decided_at
    from public.work_ownership_requests q
    join public.works w on w.id = q.work_id
    left join public.profiles rp on rp.id = q.requester_id
    left join public.profiles tp on tp.id = q.target_user_id
   where (p_work_id is null or q.work_id = p_work_id)
     and (q.requester_id = v_uid or q.target_user_id = v_uid or w.user_id = v_uid
          or (p_work_id is not null and public.is_admin()))
     and q.kind in ('invite', 'transfer')
   order by (q.status = 'pending') desc, q.created_at desc
   limit 100;
end;
$$;

-- 个人中心：我参与维护的作品
create or replace function public.list_my_maintained_works()
returns table (id uuid, title text, owner_id uuid, owner_name text, visibility text, since timestamptz)
language sql
security definer
set search_path = public
stable
as $$
  select w.id, w.title, w.user_id, p.username, w.visibility, m.created_at
    from public.work_maintainers m
    join public.works w on w.id = m.work_id
    left join public.profiles p on p.id = w.user_id
   where m.user_id = auth.uid()
   order by m.created_at desc;
$$;

-- 邀请 / 交接时按昵称查找用户（只返回公开昵称和头像）
create or replace function public.search_profiles_for_work(p_query text)
returns table (id uuid, username text, avatar_url text)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_q text := btrim(coalesce(p_query, ''));
begin
  perform public.work_ownership_require_member();
  if char_length(v_q) < 1 then return; end if;
  return query
  select p.id, p.username, p.avatar_url
    from public.profiles p
   where p.username ilike '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
   order by (p.username = v_q) desc, char_length(p.username), p.username
   limit 8;
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.work_ownership_require_member()',
    'public.work_ownership_expire_stale(uuid)',
    'public.invite_work_maintainer(uuid, uuid)',
    'public.request_work_transfer(uuid, uuid)',
    'public.respond_work_request(uuid, boolean)',
    'public.withdraw_work_request(uuid)',
    'public.remove_work_maintainer(uuid, uuid)',
    'public.list_work_requests(uuid)',
    'public.list_my_maintained_works()',
    'public.search_profiles_for_work(text)',
    'public.get_work_maintainers(uuid)',
    'public.protect_work_owner_fields()'
  ] loop
    -- Supabase 会给 public schema 的新函数默认授予 anon/authenticated，必须三个角色都撤，
    -- 否则内部辅助函数可被任意登录账号直接 rpc 调用（例如绕过触发器改 user_id）。
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end $$;

-- 内部辅助函数不对客户端开放
grant execute on function public.invite_work_maintainer(uuid, uuid) to authenticated;
grant execute on function public.request_work_transfer(uuid, uuid) to authenticated;
grant execute on function public.respond_work_request(uuid, boolean) to authenticated;
grant execute on function public.withdraw_work_request(uuid) to authenticated;
grant execute on function public.remove_work_maintainer(uuid, uuid) to authenticated;
grant execute on function public.list_work_requests(uuid) to authenticated;
grant execute on function public.list_my_maintained_works() to authenticated;
grant execute on function public.search_profiles_for_work(text) to authenticated;
grant execute on function public.get_work_maintainers(uuid) to anon, authenticated;

-- 断言：内部辅助函数不得对客户端角色可执行。Supabase 默认给 public schema 的新函数授权，
-- 漏掉 authenticated 就会留下「任意登录用户可改任意作品归属」的洞。
do $$
declare fn text;
begin
  foreach fn in array array[
    'public.work_ownership_require_member()',
    'public.work_ownership_expire_stale(uuid)',
    'public.protect_work_owner_fields()'
  ] loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute') then
      raise exception '内部函数 % 仍可被客户端角色执行，请检查 revoke/grant', fn;
    end if;
  end loop;
end $$;

commit;
