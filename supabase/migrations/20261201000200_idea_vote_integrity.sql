-- #260：投票资格、本人写入与公开总票数。保持原有投票状态读取范围。
begin;

alter table public.idea_votes enable row level security;
-- 仅替换仓库已知策略，保留部署自定义策略；限制性写策略提供共同底线。
drop policy if exists idea_votes_select_public on public.idea_votes;
drop policy if exists idea_votes_select_own on public.idea_votes;
drop policy if exists idea_votes_insert_own on public.idea_votes;
drop policy if exists idea_votes_delete_own on public.idea_votes;
drop policy if exists idea_votes_insert_eligible on public.idea_votes;
drop policy if exists idea_votes_delete_eligible on public.idea_votes;

create policy idea_votes_select_own on public.idea_votes
  for select to anon, authenticated using (auth.uid() = user_id);
create policy idea_votes_insert_own on public.idea_votes
  for insert to authenticated with check (auth.uid() = user_id);
create policy idea_votes_delete_own on public.idea_votes
  for delete to authenticated using (auth.uid() = user_id);
-- 额外宽松策略不会放宽资格或本人边界；自定义限制性策略仍可进一步收紧。
create policy idea_votes_insert_eligible on public.idea_votes as restrictive
  for insert to public with check (
    auth.role() = 'authenticated' and auth.uid() is not null and auth.uid() = user_id
    and (auth.jwt()->'is_anonymous') = 'false'::jsonb
  );
create policy idea_votes_delete_eligible on public.idea_votes as restrictive
  for delete to public using (
    auth.role() = 'authenticated' and auth.uid() is not null and auth.uid() = user_id
    and (auth.jwt()->'is_anonymous') = 'false'::jsonb
  );
revoke all on public.idea_votes from public, anon, authenticated;
grant select on public.idea_votes to anon, authenticated;
grant insert, delete on public.idea_votes to authenticated;

-- 仓库当前前端直接投/撤票。保留历史函数签名兼容已有客户端，但改为执行者权限，
-- 与直接写表共用RLS；只接受已验证JWT顶层布尔false，缺失/异常类型均拒绝。
create or replace function public.rpc_increment_idea_vote(p_idea_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated'
     or (auth.jwt()->'is_anonymous') is distinct from 'false'::jsonb then
    raise exception '请先登录正式账号后再投票' using errcode='42501';
  end if;
  insert into public.idea_votes(idea_id,user_id) values(p_idea_id,auth.uid())
    on conflict(idea_id,user_id) do nothing;
end $$;
revoke execute on function public.rpc_increment_idea_vote(uuid) from public, anon;
grant execute on function public.rpc_increment_idea_vote(uuid) to authenticated;

-- 当前ideas全部公开。仅提供存在灵感的总票数，不返回任何投票人或原始投票记录。
-- 独立schema不加入API exposed schemas；父视图继续security_invoker并保留原列和权限。
-- 若未来引入私有灵感，须同时重新审阅此公开计数契约。
create schema if not exists yimen_idea_stats;
revoke all on schema yimen_idea_stats from public, anon, authenticated;
create or replace function yimen_idea_stats.vote_count(p_idea_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.idea_votes v
  where v.idea_id=p_idea_id and exists(select 1 from public.ideas i where i.id=p_idea_id)
$$;
revoke all on function yimen_idea_stats.vote_count(uuid) from public, anon, authenticated;
grant usage on schema yimen_idea_stats to anon, authenticated;
grant execute on function yimen_idea_stats.vote_count(uuid) to anon, authenticated;
-- 保留Supabase运维角色沿原父视图读取的函数依赖；不额外授权读取投票原始表。
do $$ begin
  if exists(select 1 from pg_roles where rolname='service_role') then
    grant usage on schema yimen_idea_stats to service_role;
    grant execute on function yimen_idea_stats.vote_count(uuid) to service_role;
  end if;
end $$;

create or replace view public.ideas_with_stats
with (security_invoker = true) as
select
  i.id,
  i.user_id,
  i.title,
  i.description,
  i.category,
  i.tags,
  i.status,
  i.related_work_id,
  i.pinned,
  i.created_at,
  i.updated_at,
  p.username,
  p.avatar_url,
  yimen_idea_stats.vote_count(i.id) as vote_count,
  (select count(*)::int from public.idea_comments c where c.idea_id = i.id) as comment_count,
  (select count(*)::int from public.idea_favorites f where f.idea_id = i.id) as favorite_count,
  w.title as related_work_title,
  w.url as related_work_url,
  w.work_type as related_work_type
from public.ideas i
left join public.profiles p on p.id = i.user_id
left join public.works w on w.id = i.related_work_id;


commit;
