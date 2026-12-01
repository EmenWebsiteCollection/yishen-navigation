BEGIN;

-- #228 关闭回复：NULL 表示可以回复；'author' 是作者关的，作者和审核员都能重新开放；
-- 'reviewer' 是审核员关的，只有审核员能重新开放。运行时角色已有本 schema 全部表的读写权限，新列无需另行授权。
ALTER TABLE yimen_community.posts
  ADD COLUMN IF NOT EXISTS locked text
  CHECK (locked IN ('author', 'reviewer'));

COMMIT;
