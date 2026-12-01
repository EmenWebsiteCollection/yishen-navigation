-- #262：仅调整已核对生效的非投票业务资格；不恢复已被替换/移除的历史条件。
-- USING / WITH CHECK 其余条件、命令、角色和宽松/限制性属性均保留。
-- 顶层标记只接受JSON布尔false，缺失/其他类型由RLS安全拒绝；管理员例外保留原位置。
-- 依赖正常的既有迁移链，不修改投票、公开读取、浏览量或其他Storage策略。
begin;

-- sql/001_works_generalization.sql
alter policy "groups_insert_own" on public.groups
  with check (auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- sql/001_works_generalization.sql
alter policy "groups_update_own" on public.groups
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- sql/001_works_generalization.sql
alter policy "groups_delete_own" on public.groups
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- sql/001_works_generalization.sql
alter policy "works_update_own" on public.works
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- sql/001_works_generalization.sql
alter policy "works_delete_own" on public.works
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_add_discovery.sql
alter policy "work_relations_insert_own" on public.work_relations
  with check (auth.uid() = created_by
    and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
    and (
      exists (select 1 from public.works w where w.id = source_work_id and w.user_id = auth.uid())
      or exists (select 1 from public.works w where w.id = target_work_id and w.user_id = auth.uid())
      or is_admin()
    ));

-- supabase/migrations/20260808_add_discovery.sql
alter policy "work_relations_delete_own" on public.work_relations
  using ((auth.uid() = created_by and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "ideas_insert_own" on public.ideas
  with check (auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "ideas_update_own" on public.ideas
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "ideas_delete_own" on public.ideas
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "idea_favorites_insert_own" on public.idea_favorites
  with check (auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "idea_favorites_delete_own" on public.idea_favorites
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "idea_comments_insert_own" on public.idea_comments
  with check (auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "idea_comments_delete_own" on public.idea_comments
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "idea_updates_insert_own" on public.idea_updates
  with check (auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260808_add_idea_camp.sql
alter policy "idea_updates_delete_own" on public.idea_updates
  using ((auth.uid() = user_id and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)) or is_admin());

-- supabase/migrations/20260808_backend_security_fix.sql
alter policy "works_insert_own" on public.works
  with check ((auth.role() = 'authenticated'::text)
    and (auth.uid() = user_id)
    and (((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "website_likes_insert_own" on public.website_likes
  with check ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "website_likes_delete_own" on public.website_likes
  using ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "favorites_insert_own" on public.favorites
  with check ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "favorites_delete_own" on public.favorites
  using ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "follows_insert_own" on public.follows
  with check ((auth.uid() = follower_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "follows_delete_own" on public.follows
  using ((auth.uid() = follower_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "work_revisions_insert_own" on public.work_revisions
  with check ((auth.uid() = created_by) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "work_revisions_update_own" on public.work_revisions
  using ((auth.uid() = created_by) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb))
  with check ((auth.uid() = created_by) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "comment_feedback_insert_own" on public.comment_feedback
  with check ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "user_memories_insert_own" on public.user_memories
  with check ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "user_memories_update_own" on public.user_memories
  using ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb))
  with check ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- supabase/migrations/20260817_restrict_anon_read.sql
alter policy "user_memories_delete_own" on public.user_memories
  using ((auth.uid() = user_id) and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb));

-- 无Storage的独立环境允许跳过；有表则必须存在对应部署写入策略，缺前置依赖时整体回滚。
do $$ begin
  if to_regclass('storage.objects') is not null then
    alter policy "work_deploys_owner_insert" on storage.objects
      with check (bucket_id = 'work_deploys'
    and auth.role() = 'authenticated'
    and ((auth.jwt() -> 'is_anonymous') = 'false'::jsonb)
    and (storage.foldername(name))[1] in (
      select w.id::text from public.works w where w.user_id = auth.uid()
    ));
  end if;
end $$;

-- 只核对本迁移目标，不因无关自定义策略、只读规则或其他对象而误报失败。
do $$
declare item record; expression text;
begin
  for item in select * from (values
    ('public','groups','groups_insert_own'),
    ('public','groups','groups_update_own'),
    ('public','groups','groups_delete_own'),
    ('public','works','works_update_own'),
    ('public','works','works_delete_own'),
    ('public','work_relations','work_relations_insert_own'),
    ('public','work_relations','work_relations_delete_own'),
    ('public','ideas','ideas_insert_own'),
    ('public','ideas','ideas_update_own'),
    ('public','ideas','ideas_delete_own'),
    ('public','idea_favorites','idea_favorites_insert_own'),
    ('public','idea_favorites','idea_favorites_delete_own'),
    ('public','idea_comments','idea_comments_insert_own'),
    ('public','idea_comments','idea_comments_delete_own'),
    ('public','idea_updates','idea_updates_insert_own'),
    ('public','idea_updates','idea_updates_delete_own'),
    ('public','works','works_insert_own'),
    ('storage','objects','work_deploys_owner_insert'),
    ('public','website_likes','website_likes_insert_own'),
    ('public','website_likes','website_likes_delete_own'),
    ('public','favorites','favorites_insert_own'),
    ('public','favorites','favorites_delete_own'),
    ('public','follows','follows_insert_own'),
    ('public','follows','follows_delete_own'),
    ('public','work_revisions','work_revisions_insert_own'),
    ('public','work_revisions','work_revisions_update_own'),
    ('public','comment_feedback','comment_feedback_insert_own'),
    ('public','user_memories','user_memories_insert_own'),
    ('public','user_memories','user_memories_update_own'),
    ('public','user_memories','user_memories_delete_own')
  ) as targets(schema_name, table_name, policy_name) loop
    if item.schema_name='storage' and to_regclass('storage.objects') is null then continue; end if;
    select coalesce(qual,'') || ' ' || coalesce(with_check,'') into expression
      from pg_policies where schemaname=item.schema_name and tablename=item.table_name and policyname=item.policy_name;
    if expression is null or position('app_metadata' in expression)>0
       or position('is_anonymous' in expression)=0 then
      raise exception '非投票资格迁移前提或目标校验失败：%.%/%',item.schema_name,item.table_name,item.policy_name;
    end if;
  end loop;
end $$;
commit;
