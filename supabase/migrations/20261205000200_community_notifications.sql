-- #303 社区站内通知：回答、追问、采纳和版务处理。
-- 只存引用（帖子、回复、版务流水），标题和正文在读取时按当前可见性取，内容下架或撤回后通知自然隐藏。
BEGIN;

CREATE TABLE yimen_community.notifications (
  id text PRIMARY KEY,
  recipient text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reply','followup','accepted','hidden','restored','locked')),
  post text NOT NULL REFERENCES yimen_community.posts(id),
  reply text NOT NULL DEFAULT '',
  source text NOT NULL,
  created_at text NOT NULL,
  read_at text,
  UNIQUE (recipient,kind,source)
);
CREATE INDEX notification_inbox ON yimen_community.notifications(recipient,created_at,id);

ALTER TABLE yimen_community.notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_runtime ON yimen_community.notifications
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.notifications FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON yimen_community.notifications TO yimen_community_runtime;

COMMIT;
