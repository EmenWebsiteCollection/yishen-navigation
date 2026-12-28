-- #304 资格续期申请：成员到期前 7 天内可提交，审核员在审核台一键延长 30 天或拒绝。
-- 一个账号同时只有一条待处理申请（owner 主键，重复提交覆盖时间与理由）；
-- 已停用（verified_at 为 NULL）的账号不能续期，由函数层拒绝。
BEGIN;

CREATE TABLE yimen_community.membership_renewals (
  owner text PRIMARY KEY,
  reason text NOT NULL DEFAULT '',
  requested_at text NOT NULL,
  result text CHECK (result IN ('extended','rejected')),
  handled_at text,
  handled_by text
);
CREATE INDEX membership_renewal_pending ON yimen_community.membership_renewals(result, requested_at);

ALTER TABLE yimen_community.membership_renewals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS membership_renewal_runtime ON yimen_community.membership_renewals;
CREATE POLICY membership_renewal_runtime ON yimen_community.membership_renewals
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.membership_renewals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON yimen_community.membership_renewals TO yimen_community_runtime;

COMMIT;
