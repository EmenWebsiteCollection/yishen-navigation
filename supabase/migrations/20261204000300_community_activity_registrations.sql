BEGIN;

CREATE TABLE yimen_community.activities (
  post text PRIMARY KEY REFERENCES yimen_community.posts(id),
  starts_at text NOT NULL,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 500)
);
CREATE INDEX activity_schedule ON yimen_community.activities(starts_at,post);
CREATE TABLE yimen_community.activity_registrations (
  activity text NOT NULL REFERENCES yimen_community.activities(post),
  owner text NOT NULL,
  PRIMARY KEY (activity,owner)
);

ALTER TABLE yimen_community.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE yimen_community.activity_registrations ENABLE ROW LEVEL SECURITY;
CREATE POLICY activity_runtime ON yimen_community.activities
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
CREATE POLICY activity_registration_runtime ON yimen_community.activity_registrations
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.activities,yimen_community.activity_registrations FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON yimen_community.activities TO yimen_community_runtime;
GRANT SELECT,INSERT,DELETE ON yimen_community.activity_registrations TO yimen_community_runtime;

COMMIT;
