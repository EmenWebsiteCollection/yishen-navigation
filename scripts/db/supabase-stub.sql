-- ============================================================================
-- scripts/db/supabase-stub.sql
-- 仅供 CI / 本地空库回放迁移使用，不要在 Supabase 线上库执行。
--
-- 在原生 Postgres 上模拟 Supabase 平台自带、但不在本仓库迁移里的对象：
--   anon / authenticated / service_role 等角色，auth / storage / extensions
--   schema，auth.users、auth.uid() 等函数，storage.buckets / storage.objects。
-- 只覆盖本仓库迁移实际引用到的列和函数。角色是集群级对象，按存在性创建。
-- ============================================================================

do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role','supabase_admin','authenticator','supabase_auth_admin'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;
alter role service_role bypassrls;
create schema auth; create schema storage; create schema extensions;
grant usage on schema auth, storage, extensions to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}'::jsonb, raw_app_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now(), email_confirmed_at timestamptz, phone_confirmed_at timestamptz, encrypted_password text, last_sign_in_at timestamptz, updated_at timestamptz default now(), is_anonymous boolean default false);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '')::text $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), '')::text $$;
create table storage.buckets (id text primary key, name text not null unique, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz default now(), path_tokens text[] generated always as (string_to_array(name, '/')) stored);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'),1)-1] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'),1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select split_part(storage.filename(name), '.', 2) $$;
alter table storage.objects add column owner_id text;
alter table storage.objects add column version text;
alter table storage.objects add column user_metadata jsonb;
