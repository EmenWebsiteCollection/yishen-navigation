-- ============================================================================
-- 20260805_baseline.sql
-- supabase/migrations 空库基线（001 之前的初始对象）
--
-- 背景：线上库的 profiles / websites / website_likes / comments 和 is_admin()
--   最初是在 Supabase Dashboard 手工建的，从未进入迁移。sql/ 目录用
--   000_bootstrap.sql 补上了这一步；supabase/migrations 之前没有对应文件，
--   空库从 20260806_fix_rls_insert.sql 起就会因 public.websites 不存在而中断。
--
-- 本文件与 sql/000_bootstrap.sql 内容一致，唯一区别：表按 001 之前的历史名
--   websites 创建（20260806_fix_rls_insert 针对 websites 建策略），随后由
--   20260806_works_generalization.sql（镜像 sql/001）更名为 works。
--
-- 已有库：全部对象 IF NOT EXISTS / 存在性检查，websites 或 works 任一已存在
--   即跳过建表，可安全重复执行，不改动已有表和数据。
-- 不含任何数据、密钥或环境配置。
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------- 1. profiles ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- ---------- 2. websites（001 之前的历史表名；20260806_fix_rls_insert 针对它，
--                20260806_works_generalization 再把它更名为 works） ----------
do $$
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name in ('websites', 'works')
  ) then
    create table public.websites (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references public.profiles(id) on delete cascade,
      url text unique,
      title text not null,
      description text,
      image_url text,
      view_count integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'works'
  ) then
    execute 'alter table public.works enable row level security';
  elsif exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'websites'
  ) then
    execute 'alter table public.websites enable row level security';
  end if;
end $$;

-- ---------- 3. website_likes ----------
create table if not exists public.website_likes (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint website_likes_unique unique (website_id, user_id)
);

alter table public.website_likes enable row level security;

-- ---------- 4. comments ----------
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.comments enable row level security;

-- ---------- 5. ideas ----------
-- 不在此处建表：ideas 及 idea_votes / idea_favorites / idea_comments / idea_updates
-- 由 008b_idea_camp.sql 按最终结构创建（含 tags / related_work_id / pinned 等列）。
-- 若在这里先建一个简化版 ideas，008b 的 create table if not exists 会被跳过，
-- 随后 ideas_with_stats 视图因缺列失败。

-- ---------- 5. is_admin() ----------
-- 001/002/004 的 RLS 策略引用 is_admin()，必须在 001 之前存在。
-- 与 006_is_admin_function.sql 同一实现；仅缺失时创建，不覆盖线上已有版本。
do $do$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.proname = 'is_admin' and n.nspname = 'public'
  ) then
    execute 'create function public.is_admin() returns boolean language sql security definer set search_path = public stable as $fn$ select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $fn$';
  end if;
end $do$;

grant execute on function public.is_admin() to anon, authenticated;

-- ---------- set_updated_at() ----------
-- 通用 updated_at 触发器函数，线上库早期在 Dashboard 建过。idea_camp 直接引用它，
-- 而 supabase/migrations 里 20260808_add_idea_camp 排在 add_yili_ai_v3（就地建函数）之前，
-- 空库会因函数不存在中断。与 007_yili_ai_v3 同一实现；仅缺失时创建，不覆盖线上版本。
do $do$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.proname = 'set_updated_at' and n.nspname = 'public'
  ) then
    execute 'create function public.set_updated_at() returns trigger language plpgsql as $fn$ begin new.updated_at := now(); return new; end $fn$';
  end if;
end $do$;

-- ---------- 6. 基础索引 ----------
create index if not exists idx_website_likes_website_id on public.website_likes (website_id);
create index if not exists idx_comments_website_id on public.comments (website_id);
