-- #195 学校与院系：个人资料新增 school（必填，界面强制）、department（选填），
-- 学校进搜索与标签筛选（帖子按作者学校筛）。
BEGIN;

ALTER TABLE yimen_community.community_profiles ADD COLUMN school text;
ALTER TABLE yimen_community.community_profiles ADD COLUMN department text;
CREATE INDEX community_profiles_school ON yimen_community.community_profiles(school);

COMMIT;
