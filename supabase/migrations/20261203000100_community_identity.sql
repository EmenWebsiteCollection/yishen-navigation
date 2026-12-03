BEGIN;

CREATE TABLE yimen_community.identity_applications (
  id text NOT NULL UNIQUE,
  owner text PRIMARY KEY,
  group_name text NOT NULL,
  group_nickname text NOT NULL,
  uid text,
  join_code text,
  status text NOT NULL CHECK (status IN ('pending','changes','approved','rejected','revoked')),
  evidence text,
  evidence_count integer NOT NULL DEFAULT 0 CHECK (evidence_count BETWEEN 0 AND 2),
  note text NOT NULL DEFAULT '',
  revision text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX identity_pending ON yimen_community.identity_applications(status,updated_at,id);
ALTER TABLE yimen_community.identity_applications ENABLE ROW LEVEL SECURITY;
CREATE POLICY identity_runtime ON yimen_community.identity_applications
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.identity_applications FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON yimen_community.identity_applications TO yimen_community_runtime;
ALTER TABLE yimen_community.pilot_members ADD COLUMN application_invite text;

COMMIT;
