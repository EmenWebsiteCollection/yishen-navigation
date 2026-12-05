-- ============================================================================
-- 依神导航 · 安全修复：rpc_increment_view 匿名可调
-- 2026-08-17
--
-- ⚠️ SUPERSEDED（#149）：本文件的函数体已被后续迁移覆盖：
--   1. 20260817_fix_increment_view_throttle.sql（同日修正版，恢复游客计数+限频）
--   2. 20260824_increment_view_return_count.sql（返回真实浏览量，当前最终形态）
--   本文件按文件名字典序排在 fix_ 版之前，若按文件名顺序重放迁移会以旧版收尾，
--   造成「禁止游客计数」功能回归。保留仅作历史记录，请勿单独执行。
--
-- 问题：rpc_increment_view 是 SECURITY DEFINER 且未在函数内校验角色，
--       匿名调用者可无限制触发视图计数。
-- 修复：函数内显式校验 auth.role()，非 authenticated / service_role 一律
--       返回 42501；grant 保留 anon/authenticated 以覆盖平台自动恢复，
--       实际匿名调用由函数体拦截。
-- 幂等：create or replace + grant，可重复执行。
-- ============================================================================

-- 已是 returns integer 的新版（20260824 / sql/014 已执行过）时跳过本段，
-- 否则 create or replace 会因返回类型不同报错（也避免把新版降级回 void）。
do $mig$
begin
  if exists (
    select 1 from pg_proc
    where oid = to_regprocedure('public.rpc_increment_view(uuid)')
      and prorettype <> 'void'::regtype
  ) then
    raise notice 'rpc_increment_view 已是新版返回类型，跳过';
    return;
  end if;

create or replace function public.rpc_increment_view(p_work_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() not in ('authenticated', 'service_role') then
    raise exception 'permission denied'
      using errcode = '42501';
  end if;

  update public.works
     set view_count = view_count + 1
   where id = p_work_id;
end
$$;
end $mig$;


grant execute on function public.rpc_increment_view(uuid) to anon, authenticated;