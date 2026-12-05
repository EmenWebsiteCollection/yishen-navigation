BEGIN;

-- #226 圈子成员与版主范围。
-- visibility：'public' 公开圈（与改动前一致，所有试点成员可读可发）；'private' 私密圈，只对成员可见。
-- circle_members.role：'owner' 圈主、'moderator' 版主、'member' 成员。圈主和版主只能处置本圈内容。
-- 已有圈子保持公开，建圈人回填为圈主。成员变动写入 moderation_events，target 为「圈子:账号」。
ALTER TABLE yimen_community.circles
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public'
  CHECK (visibility IN ('public','private'));

CREATE TABLE IF NOT EXISTS yimen_community.circle_members (
  circle text NOT NULL REFERENCES yimen_community.circles(id),
  owner text NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','moderator','member')),
  joined_at text NOT NULL,
  PRIMARY KEY (circle,owner)
);
CREATE INDEX IF NOT EXISTS circle_member_owner ON yimen_community.circle_members(owner);

INSERT INTO yimen_community.circle_members(circle,owner,role,joined_at)
  SELECT id,owner,'owner','' FROM yimen_community.circles WHERE owner IS NOT NULL
  ON CONFLICT (circle,owner) DO NOTHING;

ALTER TABLE yimen_community.circle_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS circle_member_runtime ON yimen_community.circle_members;
CREATE POLICY circle_member_runtime ON yimen_community.circle_members
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.circle_members FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON yimen_community.circle_members TO yimen_community_runtime;

COMMIT;
