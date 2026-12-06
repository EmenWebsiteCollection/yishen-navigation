BEGIN;

ALTER TABLE yimen_community.community_profiles
  ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '';

COMMIT;
