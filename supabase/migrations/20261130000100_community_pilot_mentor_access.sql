BEGIN;

-- 旧邀请按原来的 30 天规则处理。宗主开通和停用由已授权审核员操作。
ALTER TABLE yimen_community.pilot_members
  ADD COLUMN IF NOT EXISTS mentor_granted integer NOT NULL DEFAULT 0
  CHECK (mentor_granted IN (0, 1));

COMMIT;
