-- 依门社区 · 可选提醒邮件偏好（一次性执行）
-- 应用顺序：在 20261204000200_community_identity_mail.sql 之后执行；数据库组评审后在测试环境执行一次。
-- 作用：让收件人自己决定是否接收「可选提醒」类邮件。首版只覆盖审核员的「有身份申请待审核」提醒；
-- 身份审核结果（补交要求 / 批准通知）属于事务性通知，不受本开关影响，仍在触发时发送。
-- 重复执行安全：建表、策略都带 IF NOT EXISTS / IF EXISTS，可在同一库上重跑而不报错。
-- 默认值：没有记录时视为开启（reminders = true），与既有行为一致。

BEGIN;

CREATE TABLE IF NOT EXISTS yimen_community.identity_mail_preferences (
  recipient text PRIMARY KEY CHECK (recipient ~ '^[a-f0-9]{64}$'),
  reminders boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE yimen_community.identity_mail_preferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mail_preferences_runtime ON yimen_community.identity_mail_preferences;
CREATE POLICY mail_preferences_runtime ON yimen_community.identity_mail_preferences
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.identity_mail_preferences FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON yimen_community.identity_mail_preferences TO yimen_community_runtime;

COMMIT;
