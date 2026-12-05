-- 依门社区 · 身份通知事务邮件（一次性执行）
-- 应用顺序：在 20261204000100_community_topics.sql 之后执行；数据库组评审后在测试环境执行一次。
-- 作用：身份申请状态（待审核 / 补交 / 批准）落库时由触发器记录待发事件，`npm run mail:run` 再把事件展开为投递记录并发送。
-- 重复执行安全：建表、索引、函数、触发器和策略都带 IF NOT EXISTS / IF EXISTS，可在同一库上重跑而不报错。
-- 空操作约定：没有待发事件（或事件超出 2 天窗口）时，发信任务不发送任何邮件，只返回 0 条并正常退出。

BEGIN;

CREATE TABLE IF NOT EXISTS yimen_community.identity_mail_events (
  revision text PRIMARY KEY,
  application_id text NOT NULL REFERENCES yimen_community.identity_applications(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pending','changes','approved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expanded_at timestamptz
);
CREATE INDEX IF NOT EXISTS identity_mail_unexpanded ON yimen_community.identity_mail_events(created_at,revision)
  WHERE expanded_at IS NULL;

CREATE TABLE IF NOT EXISTS yimen_community.identity_mail_deliveries (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  revision text NOT NULL REFERENCES yimen_community.identity_mail_events(revision) ON DELETE CASCADE,
  recipient text NOT NULL CHECK (recipient ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','submitted','failed','unknown','skipped')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (revision,recipient)
);
CREATE INDEX IF NOT EXISTS identity_mail_delivery_queue ON yimen_community.identity_mail_deliveries(updated_at,id)
  WHERE state IN ('queued','sending');

CREATE OR REPLACE FUNCTION yimen_community.queue_identity_mail()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.status IN ('pending','changes','approved') THEN
    INSERT INTO yimen_community.identity_mail_events(revision,application_id,kind)
    VALUES(NEW.revision,NEW.id,NEW.status) ON CONFLICT(revision) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS identity_mail_event ON yimen_community.identity_applications;
CREATE TRIGGER identity_mail_event AFTER INSERT OR UPDATE OF revision ON yimen_community.identity_applications
  FOR EACH ROW EXECUTE FUNCTION yimen_community.queue_identity_mail();

-- Only return the verified address associated with a claimed and still-current delivery.
CREATE OR REPLACE FUNCTION yimen_community.identity_mail_address(p_delivery text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT u.email FROM yimen_community.identity_mail_deliveries d
  JOIN yimen_community.identity_mail_events e ON e.revision=d.revision
  JOIN yimen_community.identity_applications a ON a.id=e.application_id AND a.revision=e.revision AND a.status=e.kind
  JOIN auth.users u ON encode(sha256(convert_to('yimen-campus/supabase/' || u.id::text,'UTF8')),'hex')=d.recipient
  WHERE d.id=p_delivery AND d.state='sending' AND u.email_confirmed_at IS NOT NULL
    AND e.created_at >= now() - interval '2 days'
    AND NOT coalesce(u.is_anonymous,false) AND (e.kind='pending' OR d.recipient=a.owner);
$$;

ALTER TABLE yimen_community.identity_mail_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE yimen_community.identity_mail_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mail_events_runtime ON yimen_community.identity_mail_events;
CREATE POLICY mail_events_runtime ON yimen_community.identity_mail_events
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS mail_deliveries_runtime ON yimen_community.identity_mail_deliveries;
CREATE POLICY mail_deliveries_runtime ON yimen_community.identity_mail_deliveries
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.identity_mail_events,yimen_community.identity_mail_deliveries FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION yimen_community.queue_identity_mail(),yimen_community.identity_mail_address(text) FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE,DELETE ON yimen_community.identity_mail_events TO yimen_community_runtime;
GRANT SELECT,INSERT,UPDATE ON yimen_community.identity_mail_deliveries TO yimen_community_runtime;
GRANT EXECUTE ON FUNCTION yimen_community.identity_mail_address(text) TO yimen_community_runtime;

COMMIT;
