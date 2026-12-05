-- ============================================================================
-- 000_bootstrap.sql (Issue #225)
-- 全新 Supabase 环境初始化基线表（供未建过初始表的新库在 001 之前执行）
--
-- 说明：
--   - 老环境原本通过 Supabase Dashboard 建过 profiles / websites / comments /
--     website_likes / ideas，随后按序跑 001~014；
--   - 全新空库或独立测试环境可先执行本脚本，再按 sql/README.md 顺序跑 001~014；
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
create table if not exists public.ideas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  description text,
  category text default 'other',
  status text not null default 'open',
  implemented_work_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.ideas enable row level security;

-- ---------- 6. 基础索引 ----------
create index if not exists idx_website_likes_website_id on public.website_likes (website_id);
create index if not exists idx_comments_website_id on public.comments (website_id);
create index if not exists idx_ideas_user_id on public.ideas (user_id);
