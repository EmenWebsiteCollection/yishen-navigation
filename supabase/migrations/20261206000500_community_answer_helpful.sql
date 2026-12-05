-- #305 社区问答回答「有用」：一人对一条回答最多一票，取消即删除。
-- 只由社区 Worker 的运行角色读写；计数时再按回答和帖子的公开状态过滤，撤回或下架的回答不计入。
BEGIN;

CREATE TABLE yimen_community.answer_helpful (
  reply text NOT NULL REFERENCES yimen_community.replies(id),
  owner text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (reply,owner)
);

ALTER TABLE yimen_community.answer_helpful ENABLE ROW LEVEL SECURITY;
CREATE POLICY answer_helpful_runtime ON yimen_community.answer_helpful
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.answer_helpful FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON yimen_community.answer_helpful TO yimen_community_runtime;

COMMIT;
