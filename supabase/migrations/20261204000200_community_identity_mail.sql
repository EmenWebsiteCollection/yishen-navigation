BEGIN;

CREATE TABLE yimen_community.identity_mail_events (
  revision text PRIMARY KEY,
  application_id text NOT NULL REFERENCES yimen_community.identity_applications(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pending','changes','approved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expanded_at timestamptz
);
CREATE INDEX identity_mail_unexpanded ON yimen_community.identity_mail_events(created_at,revision)
  WHERE expanded_at IS NULL;

CREATE TABLE yimen_community.identity_mail_deliveries (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  revision text NOT NULL REFERENCES yimen_community.identity_mail_events(revision) ON DELETE CASCADE,
  recipient text NOT NULL CHECK (recipient ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','submitted','failed','unknown','skipped')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (revision,recipient)
);
CREATE INDEX identity_mail_delivery_queue ON yimen_community.identity_mail_deliveries(updated_at,id)
  WHERE state IN ('queued','sending');

CREATE FUNCTION yimen_community.queue_identity_mail()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.status IN ('pending','changes','approved') THEN
    INSERT INTO yimen_community.identity_mail_events(revision,application_id,kind)
    VALUES(NEW.revision,NEW.id,NEW.status) ON CONFLICT(revision) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER identity_mail_event AFTER INSERT OR UPDATE OF revision ON yimen_community.identity_applications
  FOR EACH ROW EXECUTE FUNCTION yimen_community.queue_identity_mail();

-- Only return the verified address associated with a claimed and still-current delivery.
CREATE FUNCTION yimen_community.identity_mail_address(p_delivery text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT u.email FROM yimen_community.identity_mail_deliveries d
  JOIN yimen_community.identity_mail_events e ON e.revision=d.revision
  JOIN yimen_community.identity_applications a ON a.id=e.application_id AND a.revision=e.revision AND a.status=e.kind
  JOIN auth.users u ON encode(sha256(convert_to('yimen-campus/supabase/' || u.id::text,'UTF8')),'hex')=d.recipient
  WHERE d.id=p_delivery AND d.state='sending' AND u.email_confirmed_at IS NOT NULL
    AND e.created_at >= now() - interval '2 days'
    AND NOT coalesce(u.is_anonymous,false) AND (e.kind='pending' OR d.recipient=a.owner);
$$;

ALTER TABLE yimen_community.identity_mail_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE yimen_community.identity_mail_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY mail_events_runtime ON yimen_community.identity_mail_events
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
CREATE POLICY mail_deliveries_runtime ON yimen_community.identity_mail_deliveries
  FOR ALL TO yimen_community_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON yimen_community.identity_mail_events,yimen_community.identity_mail_deliveries FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION yimen_community.queue_identity_mail(),yimen_community.identity_mail_address(text) FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE,DELETE ON yimen_community.identity_mail_events TO yimen_community_runtime;
GRANT SELECT,INSERT,UPDATE ON yimen_community.identity_mail_deliveries TO yimen_community_runtime;
GRANT EXECUTE ON FUNCTION yimen_community.identity_mail_address(text) TO yimen_community_runtime;

COMMIT;
