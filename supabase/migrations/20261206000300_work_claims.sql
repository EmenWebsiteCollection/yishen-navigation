-- ============================================================================
-- 20261206000300_work_claims.sql
-- #237 第 05 项（PR 2）：作品认领 / 继任申请与站务审核
-- 依赖 20261206000200_work_maintainers.sql（PR 1）。
--
-- 流程：
--   1. 实际作者（或原维护者失联后的继任者）在详情页提交认领，附文字说明和证据链接。
--   2. 当前作者可直接同意（申请人成为作者，原作者默认留作维护者），或拒绝。
--   3. 作者拒绝、7 天未回应，或作者账号已不可用时，进入站务待办；站务（is_admin）
--      可随时裁决：转为作者 / 加为维护者 / 驳回，必须填写理由。
--   4. 被驳回后 14 天内不能对同一作品再次申请。
-- 证据只给申请人、当前作者和站务看（work_ownership_requests 的 SELECT 策略已限定当事人）。
-- 幂等：可重复执行。
-- ============================================================================
begin;

alter table public.work_ownership_requests
  add column if not exists owner_response text,
  add column if not exists owner_responded_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'work_ownership_requests_owner_response_check') then
    alter table public.work_ownership_requests
      add constraint work_ownership_requests_owner_response_check
      check (owner_response is null or owner_response in ('agreed', 'declined'));
  end if;
end $$;

create index if not exists idx_work_requests_claim_pending
  on public.work_ownership_requests(created_at) where kind = 'claim' and status = 'pending';

-- ---------- 内部：转移作者（交接、认领共用） ----------
create or replace function public.work_ownership_apply_transfer(
  p_work_id uuid, p_new_owner uuid, p_actor uuid, p_request_id uuid, p_keep_old boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old uuid;
begin
  select user_id into v_old from public.works where id = p_work_id for update;
  if v_old is null then raise exception '作品不存在'; end if;
  if v_old = p_new_owner then return; end if;

  perform set_config('yishen.work_ownership_rpc', 'on', true);
  update public.works set user_id = p_new_owner, group_id = null where id = p_work_id;
  perform set_config('yishen.work_ownership_rpc', '', true);

  delete from public.work_maintainers where work_id = p_work_id and user_id = p_new_owner;
  insert into public.work_ownership_events (work_id, action, actor_id, from_user_id, to_user_id, request_id)
  values (p_work_id, 'owner_transferred', p_actor, v_old, p_new_owner, p_request_id);

  if coalesce(p_keep_old, true) then
    insert into public.work_maintainers (work_id, user_id, added_by)
    values (p_work_id, v_old, p_actor)
    on conflict do nothing;
    insert into public.work_ownership_events (work_id, action, actor_id, to_user_id, request_id)
    values (p_work_id, 'maintainer_added', p_actor, v_old, p_request_id);
  end if;

  -- 新作者已不需要的待处理邀请 / 交接一并作废
  update public.work_ownership_requests
     set status = 'withdrawn', decided_at = now()
   where work_id = p_work_id and status = 'pending'
     and ((kind = 'invite' and target_user_id = p_new_owner) or kind = 'transfer');
end;
$$;

-- ---------- 申请认领 ----------
create or replace function public.request_work_claim(p_work_id uuid, p_evidence text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  v_owner uuid;
  v_visibility text;
  v_evidence text := btrim(coalesce(p_evidence, ''));
  v_id uuid;
begin
  select user_id, visibility into v_owner, v_visibility from public.works where id = p_work_id;
  if v_owner is null then raise exception '作品不存在'; end if;
  if v_visibility <> 'public'
     and not exists (select 1 from public.work_maintainers where work_id = p_work_id and user_id = v_uid) then
    raise exception '作品不存在';
  end if;
  if v_owner = v_uid then raise exception '你已是该作品作者'; end if;
  if char_length(v_evidence) < 10 then raise exception '请填写至少 10 个字的说明和证据链接'; end if;
  if char_length(v_evidence) > 2000 then raise exception '说明最多 2000 字'; end if;
  if exists (select 1 from public.work_ownership_requests
              where work_id = p_work_id and kind = 'claim' and target_user_id = v_uid and status = 'pending') then
    raise exception '你已提交过认领申请，请等待处理';
  end if;
  if exists (select 1 from public.work_ownership_requests
              where work_id = p_work_id and kind = 'claim' and target_user_id = v_uid
                and status = 'rejected' and decided_at > now() - interval '14 days') then
    raise exception '该作品的认领申请被驳回后 14 天内不能再次提交';
  end if;

  -- 认领不自动失效：作者 7 天未回应后进入站务待办，由站务处理
  insert into public.work_ownership_requests (work_id, kind, requester_id, target_user_id, evidence, expires_at)
  values (p_work_id, 'claim', v_uid, v_uid, v_evidence, 'infinity')
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------- 当前作者回应认领 ----------
create or replace function public.respond_work_claim(p_request_id uuid, p_agree boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  r public.work_ownership_requests%rowtype;
  v_owner uuid;
begin
  select * into r from public.work_ownership_requests where id = p_request_id and kind = 'claim' for update;
  if r.id is null then raise exception '请求不存在'; end if;
  select user_id into v_owner from public.works where id = r.work_id;
  if v_owner is distinct from v_uid then raise exception '请求不存在'; end if;
  if r.status <> 'pending' then raise exception '该请求已处理'; end if;

  if coalesce(p_agree, false) then
    perform public.work_ownership_apply_transfer(r.work_id, r.requester_id, v_uid, r.id, true);
    update public.work_ownership_requests
       set status = 'approved', result = 'owner', owner_response = 'agreed', owner_responded_at = now(),
           decided_by = v_uid, decided_at = now()
     where id = r.id;
    return 'approved';
  end if;

  update public.work_ownership_requests
     set owner_response = 'declined', owner_responded_at = now()
   where id = r.id;
  return 'escalated';
end;
$$;

-- ---------- 站务裁决 ----------
create or replace function public.decide_work_claim(
  p_request_id uuid, p_decision text, p_note text, p_keep_original boolean default true
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  r public.work_ownership_requests%rowtype;
  v_owner uuid;
  v_note text := btrim(coalesce(p_note, ''));
  v_count int;
begin
  if not public.is_admin() then raise exception '只有站务可以审核认领' using errcode = '42501'; end if;
  if p_decision not in ('owner', 'maintainer', 'reject') then raise exception '未知的处理结果'; end if;
  if char_length(v_note) < 2 then raise exception '请填写处理理由'; end if;
  if char_length(v_note) > 500 then raise exception '处理理由最多 500 字'; end if;

  select * into r from public.work_ownership_requests where id = p_request_id and kind = 'claim' for update;
  if r.id is null then raise exception '请求不存在'; end if;
  if r.status <> 'pending' then raise exception '该请求已处理'; end if;
  select user_id into v_owner from public.works where id = r.work_id for update;
  if v_owner is null then raise exception '作品不存在'; end if;

  if p_decision = 'owner' then
    perform public.work_ownership_apply_transfer(r.work_id, r.requester_id, v_uid, r.id, coalesce(p_keep_original, true));
  elsif p_decision = 'maintainer' then
    if v_owner = r.requester_id then raise exception '申请人已是作者'; end if;
    if not exists (select 1 from public.work_maintainers where work_id = r.work_id and user_id = r.requester_id) then
      select count(*) into v_count from public.work_maintainers where work_id = r.work_id;
      if v_count >= 5 then raise exception '维护者已满 5 人'; end if;
      insert into public.work_maintainers (work_id, user_id, added_by) values (r.work_id, r.requester_id, v_uid);
      insert into public.work_ownership_events (work_id, action, actor_id, to_user_id, request_id)
      values (r.work_id, 'maintainer_added', v_uid, r.requester_id, r.id);
    end if;
  end if;

  update public.work_ownership_requests
     set status = case when p_decision = 'reject' then 'rejected' else 'approved' end,
         result = case when p_decision = 'reject' then null else p_decision end,
         decided_by = v_uid, decision_note = v_note, decided_at = now()
   where id = r.id;
  return case when p_decision = 'reject' then 'rejected' else 'approved' end;
end;
$$;

-- ---------- 撤回：认领只能由申请人或站务撤回，作者不能撤掉别人的认领 ----------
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
     and not public.is_admin()
     and (r.kind = 'claim'
          or not exists (select 1 from public.works w where w.id = r.work_id and w.user_id = v_uid)) then
    raise exception '请求不存在';
  end if;
  if r.status <> 'pending' then raise exception '该请求已处理'; end if;
  update public.work_ownership_requests
     set status = 'withdrawn', decided_by = v_uid, decided_at = now()
   where id = r.id;
end;
$$;

-- ---------- 列表 ----------
-- 与我相关的认领：我提交的、针对我名下作品的；站务传 p_admin=true 看全部待办
create or replace function public.list_work_claims(p_admin boolean default false, p_work_id uuid default null)
returns table (
  id uuid, work_id uuid, work_title text, owner_id uuid, owner_name text,
  requester_id uuid, requester_name text, status text, evidence text,
  owner_response text, owner_responded_at timestamptz, result text, decision_note text,
  created_at timestamptz, decided_at timestamptz, ready_for_review boolean
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid uuid := public.work_ownership_require_member();
  v_admin boolean := coalesce(p_admin, false) and public.is_admin();
begin
  return query
  select q.id, q.work_id, w.title, w.user_id, op.username,
         q.requester_id, rp.username, q.status, q.evidence,
         q.owner_response, q.owner_responded_at, q.result, q.decision_note,
         q.created_at, q.decided_at,
         (q.status = 'pending' and (q.owner_response = 'declined' or q.created_at <= now() - interval '7 days'
                                    or op.id is null))
    from public.work_ownership_requests q
    join public.works w on w.id = q.work_id
    left join public.profiles op on op.id = w.user_id
    left join public.profiles rp on rp.id = q.requester_id
   where q.kind = 'claim'
     and (p_work_id is null or q.work_id = p_work_id)
     and (
       (v_admin and q.status = 'pending')
       or (not v_admin and (q.requester_id = v_uid or w.user_id = v_uid))
     )
   order by (q.status = 'pending') desc, q.created_at desc
   limit 100;
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.work_ownership_apply_transfer(uuid, uuid, uuid, uuid, boolean)',
    'public.request_work_claim(uuid, text)',
    'public.respond_work_claim(uuid, boolean)',
    'public.decide_work_claim(uuid, text, text, boolean)',
    'public.list_work_claims(boolean, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
  end loop;
end $$;

grant execute on function public.request_work_claim(uuid, text) to authenticated;
grant execute on function public.respond_work_claim(uuid, boolean) to authenticated;
grant execute on function public.decide_work_claim(uuid, text, text, boolean) to authenticated;
grant execute on function public.list_work_claims(boolean, uuid) to authenticated;

-- 断言：内部转账函数不对客户端开放。Supabase 默认给 public schema 新函数授权，
-- 漏撤 authenticated 就等于允许任意登录账号改任意作品的归属。
do $$
begin
  if has_function_privilege('anon', 'public.work_ownership_apply_transfer(uuid, uuid, uuid, uuid, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.work_ownership_apply_transfer(uuid, uuid, uuid, uuid, boolean)', 'execute') then
    raise exception '内部函数 work_ownership_apply_transfer 仍可被客户端角色执行，请检查 revoke/grant';
  end if;
end $$;

commit;
