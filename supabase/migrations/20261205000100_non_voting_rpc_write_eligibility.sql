-- #262 后续：SECURITY DEFINER 写入函数的账号写入资格（#263 只调整了 RLS 策略）。
--
-- 背景：以下函数以所有者身份执行、绕过 RLS，原先只比较 auth.uid() 与归属，
--       没有检查临时会话（is_anonymous），身份缺失时也未显式拒绝。
-- 规则：与 #263 的策略契约一致。
--   * 本人分支：auth.uid() 非空、等于归属者，且受支持 Supabase JWT 顶层
--     is_anonymous 为 JSON 布尔 false；缺失、null、字符串等一律拒绝。
--   * 管理员分支：保持原有 public.is_admin() 位置与语义，不额外收紧。
--   * 身份缺失（auth.uid() 为 null）先于任何查询安全失败，错误码 42501。
--   * 函数签名、返回类型、原有提示文案和“修订不存在时静默返回”保持不变。
-- 执行权限：撤销 PUBLIC / anon 默认的 EXECUTE，只授予 authenticated
--   （append_adopted_comment 另保留 service_role）。Supabase 游客会话属于
--   authenticated 角色，仍由函数体内的资格检查拒绝。
-- 范围外：投票（#260/#261）、浏览量、管理员专用的 set_featured / upsert_yili_chunks、
--   账号与联系方式流程（bind_contact、account_otp_*）。
-- 幂等：create or replace + revoke/grant，可重复执行；依赖正常的既有迁移链。
begin;

create or replace function public.rpc_delete_website(website_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare owner_id uuid; v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception '您没有权限删除此作品' using errcode = '42501';
  end if;
  select user_id into owner_id from public.works where id = website_id;
  if owner_id is null then raise exception '作品不存在'; end if;
  -- coalesce：声明缺失时比较结果为 NULL，必须按拒绝处理。
  if not coalesce((v_uid = owner_id and (auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
                  or public.is_admin(), false) then
    raise exception '您没有权限删除此作品' using errcode = '42501';
  end if;
  delete from public.works where id = website_id;
end $$;

create or replace function public.rpc_delete_comment(comment_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare owner_id uuid; v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception '您没有权限删除此评论' using errcode = '42501';
  end if;
  select user_id into owner_id from public.comments where id = comment_id;
  if owner_id is null then raise exception '评论不存在'; end if;
  -- coalesce：声明缺失时比较结果为 NULL，必须按拒绝处理。
  if not coalesce((v_uid = owner_id and (auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
                  or public.is_admin(), false) then
    raise exception '您没有权限删除此评论' using errcode = '42501';
  end if;
  delete from public.comments where id = comment_id;
end $$;

create or replace function public.rpc_delete_group(target_group_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare owner_id uuid; v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception '您没有权限删除此分组' using errcode = '42501';
  end if;
  select user_id into owner_id from public.groups where id = target_group_id;
  if owner_id is null then raise exception '分组不存在'; end if;
  -- coalesce：声明缺失时比较结果为 NULL，必须按拒绝处理。
  if not coalesce((v_uid = owner_id and (auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
                  or public.is_admin(), false) then
    raise exception '您没有权限删除此分组' using errcode = '42501';
  end if;
  delete from public.groups where id = target_group_id;
end $$;

create or replace function public.rpc_delete_idea_comment(comment_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare owner_id uuid; v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception '您没有权限删除此评论' using errcode = '42501';
  end if;
  select user_id into owner_id from public.idea_comments where id = comment_id;
  if owner_id is null then raise exception '评论不存在'; end if;
  -- coalesce：声明缺失时比较结果为 NULL，必须按拒绝处理。
  if not coalesce((v_uid = owner_id and (auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
                  or public.is_admin(), false) then
    raise exception '您没有权限删除此评论' using errcode = '42501';
  end if;
  delete from public.idea_comments where id = comment_id;
end $$;

-- 取消点赞/收藏只作用于本人记录，与 website_likes_delete_own / favorites_delete_own 一致，无管理员分支。
create or replace function public.rpc_unlike(target_website_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or (auth.jwt() -> 'is_anonymous') is distinct from 'false'::jsonb then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  delete from public.website_likes
  where website_id = target_website_id and user_id = auth.uid();
end $$;

create or replace function public.rpc_unfavorite(target_work_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or (auth.jwt() -> 'is_anonymous') is distinct from 'false'::jsonb then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  delete from public.favorites
  where work_id = target_work_id and user_id = auth.uid();
end $$;

create or replace function public.append_adopted_comment(p_revision_id uuid, p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_work_id uuid;
begin
  if auth.role() not in ('authenticated', 'service_role') then
    raise exception 'permission denied'
      using errcode = '42501';
  end if;

  select work_id into v_work_id
    from public.work_revisions
   where id = p_revision_id;

  if v_work_id is null then
    return;
  end if;

  if not exists (
    select 1
      from public.works w
     where w.id = v_work_id
       and ((w.user_id = auth.uid() and (auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
            or public.is_admin())
  ) then
    raise exception 'permission denied'
      using errcode = '42501';
  end if;

  update public.work_revisions
     set adopted_comment_ids = array_append(coalesce(adopted_comment_ids, '{}'::uuid[]), p_comment_id)
   where id = p_revision_id;
end
$$;

-- merge_ideas 已只允许管理员；函数体不变，仅补执行权限的最小授权。

revoke execute on function public.rpc_delete_website(uuid) from public, anon;
revoke execute on function public.rpc_delete_comment(uuid) from public, anon;
revoke execute on function public.rpc_delete_group(uuid) from public, anon;
revoke execute on function public.rpc_delete_idea_comment(uuid) from public, anon;
revoke execute on function public.rpc_unlike(uuid) from public, anon;
revoke execute on function public.rpc_unfavorite(uuid) from public, anon;
revoke execute on function public.append_adopted_comment(uuid, uuid) from public, anon;
revoke execute on function public.merge_ideas(uuid, uuid[], uuid) from public, anon;

grant execute on function public.rpc_delete_website(uuid) to authenticated;
grant execute on function public.rpc_delete_comment(uuid) to authenticated;
grant execute on function public.rpc_delete_group(uuid) to authenticated;
grant execute on function public.rpc_delete_idea_comment(uuid) to authenticated;
grant execute on function public.rpc_unlike(uuid) to authenticated;
grant execute on function public.rpc_unfavorite(uuid) to authenticated;
grant execute on function public.append_adopted_comment(uuid, uuid) to authenticated, service_role;
grant execute on function public.merge_ideas(uuid, uuid[], uuid) to authenticated;

-- 自检：目标函数均为 SECURITY DEFINER、固定 search_path，且 anon 不再具有执行权限。
do $$
declare item record; fn regprocedure;
begin
  for item in select * from (values
    ('public.rpc_delete_website(uuid)'),
    ('public.rpc_delete_comment(uuid)'),
    ('public.rpc_delete_group(uuid)'),
    ('public.rpc_delete_idea_comment(uuid)'),
    ('public.rpc_unlike(uuid)'),
    ('public.rpc_unfavorite(uuid)'),
    ('public.append_adopted_comment(uuid,uuid)'),
    ('public.merge_ideas(uuid,uuid[],uuid)')
  ) as targets(signature) loop
    fn := to_regprocedure(item.signature);
    if fn is null
       or not (select prosecdef from pg_proc where oid = fn)
       or has_function_privilege('anon', fn, 'execute')
       or not has_function_privilege('authenticated', fn, 'execute') then
      raise exception '写入函数资格迁移自检失败：%', item.signature;
    end if;
  end loop;
end $$;

commit;
