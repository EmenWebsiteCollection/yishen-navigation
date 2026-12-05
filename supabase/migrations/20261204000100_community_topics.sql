BEGIN;

CREATE TABLE yimen_community.topic_rounds (
  id text PRIMARY KEY,
  title text NOT NULL,
  created_at text NOT NULL,
  closed integer NOT NULL DEFAULT 0 CHECK (closed IN (0,1))
);
CREATE UNIQUE INDEX topic_one_open ON yimen_community.topic_rounds(closed) WHERE closed = 0;

ALTER TABLE yimen_community.posts
  ADD COLUMN topic_round text REFERENCES yimen_community.topic_rounds(id),
  ADD COLUMN topic_selected integer NOT NULL DEFAULT 0 CHECK (topic_selected IN (0,1)),
  ADD COLUMN answers_topic text REFERENCES yimen_community.posts(id);
CREATE INDEX post_topic_round ON yimen_community.posts (topic_round,decision);
CREATE INDEX post_answers_topic ON yimen_community.posts (answers_topic,decision);

CREATE TABLE yimen_community.topic_supports (
  post text NOT NULL REFERENCES yimen_community.posts(id),
  owner text NOT NULL,
  PRIMARY KEY (post,owner)
);

ALTER TABLE yimen_community.topic_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE yimen_community.topic_supports ENABLE ROW LEVEL SECURITY;
CREATE POLICY topic_round_runtime ON yimen_community.topic_rounds
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
CREATE POLICY topic_support_runtime ON yimen_community.topic_supports
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.topic_rounds,yimen_community.topic_supports FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON yimen_community.topic_rounds TO yimen_community_runtime;
GRANT SELECT,INSERT,DELETE ON yimen_community.topic_supports TO yimen_community_runtime;

COMMIT;
