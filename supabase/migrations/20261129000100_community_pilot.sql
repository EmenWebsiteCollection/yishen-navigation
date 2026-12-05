BEGIN;

CREATE SCHEMA IF NOT EXISTS yimen_community;
REVOKE ALL ON SCHEMA yimen_community FROM PUBLIC, anon, authenticated;
-- 角色是集群级对象：同一集群里第二个库（supabase db reset、CI 多库）不能再 CREATE ROLE。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yimen_community_runtime') THEN
    CREATE ROLE yimen_community_runtime NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA yimen_community TO yimen_community_runtime;

CREATE TABLE IF NOT EXISTS yimen_community.posts (
  id text PRIMARY KEY,
  type text NOT NULL,
  title text NOT NULL,
  pinned integer NOT NULL DEFAULT 0,
  circle text,
  accepted text,
  policy text,
  owner text NOT NULL,
  author text NOT NULL,
  author_name text NOT NULL,
  date text NOT NULL,
  published text,
  body text NOT NULL,
  resource text,
  attachment text,
  decision text NOT NULL DEFAULT 'allow',
  reason text NOT NULL DEFAULT '',
  reviewed integer NOT NULL DEFAULT 0,
  token text,
  UNIQUE (owner, token)
);

CREATE TABLE IF NOT EXISTS yimen_community.replies (
  id text PRIMARY KEY,
  post text NOT NULL REFERENCES yimen_community.posts(id),
  parent text,
  owner text NOT NULL,
  author text NOT NULL,
  author_name text NOT NULL,
  date text NOT NULL,
  published text,
  body text NOT NULL,
  resource text,
  attachment text,
  decision text NOT NULL DEFAULT 'allow',
  reason text NOT NULL DEFAULT '',
  reviewed integer NOT NULL DEFAULT 0,
  token text,
  UNIQUE (owner, post, token)
);
CREATE INDEX IF NOT EXISTS reply_visibility ON yimen_community.replies(post, parent, decision);

CREATE TABLE IF NOT EXISTS yimen_community.saves (
  owner text NOT NULL,
  post text NOT NULL REFERENCES yimen_community.posts(id),
  PRIMARY KEY (owner, post)
);

CREATE TABLE IF NOT EXISTS yimen_community.limits (
  owner text PRIMARY KEY,
  "window" bigint NOT NULL,
  count integer NOT NULL
);

CREATE TABLE IF NOT EXISTS yimen_community.pilot_members (
  owner text PRIMARY KEY,
  verifier text NOT NULL,
  code_hash text,
  code_expires bigint NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  verified_at bigint
);

CREATE TABLE IF NOT EXISTS yimen_community.circles (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_key text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  owner text
);

CREATE TABLE IF NOT EXISTS yimen_community.community_profiles (
  owner text PRIMARY KEY,
  public_id text NOT NULL UNIQUE,
  handle text NOT NULL UNIQUE,
  display_name text NOT NULL,
  avatar_key text UNIQUE
);

CREATE TABLE IF NOT EXISTS yimen_community.reports (
  id text PRIMARY KEY,
  post text NOT NULL REFERENCES yimen_community.posts(id),
  reply text NOT NULL DEFAULT '',
  reporter text NOT NULL,
  reason text NOT NULL,
  date text NOT NULL,
  closed integer NOT NULL DEFAULT 0,
  UNIQUE (reporter, post, reply)
);

CREATE TABLE IF NOT EXISTS yimen_community.moderation_events (
  id text PRIMARY KEY,
  target text NOT NULL,
  actor text NOT NULL,
  action text NOT NULL,
  reason text NOT NULL,
  date text NOT NULL
);

REVOKE ALL ON ALL TABLES IN SCHEMA yimen_community FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA yimen_community TO yimen_community_runtime;

INSERT INTO storage.buckets(id, name, public, file_size_limit)
VALUES ('yimen-community-private', 'yimen-community-private', false, 5242880)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS yimen_community_objects_server_only ON storage.objects;
CREATE POLICY yimen_community_objects_server_only ON storage.objects
AS RESTRICTIVE FOR ALL TO anon, authenticated
USING (bucket_id <> 'yimen-community-private')
WITH CHECK (bucket_id <> 'yimen-community-private');

COMMIT;
