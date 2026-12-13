-- #306 板块精选帖：每个板块（帖子类型）或每个圈子最多 3 篇精选。
-- 与 posts.pinned（置顶，排序用）区分：featured 是内容推荐标记，由审核员或宗主设置。
BEGIN;

ALTER TABLE yimen_community.posts ADD COLUMN featured integer NOT NULL DEFAULT 0;
ALTER TABLE yimen_community.posts ADD COLUMN featured_at text;
CREATE INDEX posts_featured ON yimen_community.posts(featured, featured_at);

COMMIT;
