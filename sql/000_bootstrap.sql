-- ============================================================================
-- 000_bootstrap.sql (Issue #225)
-- 全新 Supabase 环境初始化基线表（供未建过初始表的新库在 001 之前执行）
--
-- 说明：
--   - 老环境原本通过 Supabase Dashboard 建过 profiles / websites / comments /
--     website_likes / ideas 和 is_admin()，随后按序跑 001~014；
--   - 全新空库或独立测试环境可先执行本脚本，再按 sql/README.md 顺序跑 001~014；
--   - 本脚本只建 001 之前必须存在的对象：profiles / works / website_likes /
--     comments 四张表和 is_admin() 函数；ideas 由 008b_idea_camp.sql 创建；
--   - 不含任何数据、密钥或环境配置；
--   - 全程幂等（IF NOT EXISTS），重复执行不会破坏已有表或数据。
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

-- ---------- 2. works（历史初始名 websites；若已存在 websites 则跳过） ----------
do $$
begin
  if not exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name in ('websites', 'works')
  ) then
    create table public.works (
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
