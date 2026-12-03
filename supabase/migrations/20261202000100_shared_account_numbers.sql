BEGIN;

CREATE SCHEMA IF NOT EXISTS yimen_account;
REVOKE ALL ON SCHEMA yimen_account FROM PUBLIC, anon, authenticated;

CREATE TABLE yimen_account.account_numbers (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  uid integer GENERATED ALWAYS AS IDENTITY (MAXVALUE 9999999 NO CYCLE) UNIQUE,
  join_code text NOT NULL UNIQUE CHECK (join_code ~ '^[23456789A-HJ-NP-Z]{12}$')
);

ALTER TABLE yimen_account.account_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON yimen_account.account_numbers FROM PUBLIC, anon, authenticated, yimen_community_runtime;
REVOKE ALL ON SEQUENCE yimen_account.account_numbers_uid_seq FROM PUBLIC, anon, authenticated, yimen_community_runtime;

CREATE FUNCTION yimen_account.ensure_account_numbers(p_user uuid)
RETURNS TABLE(uid text, "joinCode" text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_uuid bytea;
  v_bytes bytea;
  v_code text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_user AND NOT coalesce(u.is_anonymous,false)) THEN
    RETURN;
  END IF;
  FOR attempt IN 1..8 LOOP
    RETURN QUERY SELECT lpad(n.uid::text,7,'0'),n.join_code
      FROM yimen_account.account_numbers n WHERE n.user_id=p_user;
    IF FOUND THEN RETURN; END IF;
    v_uuid := uuid_send(gen_random_uuid());
    v_bytes := substr(v_uuid,1,6) || substr(v_uuid,10,6);
    SELECT string_agg(substr(v_alphabet,1+get_byte(v_bytes,i)%32,1),'' ORDER BY i)
      INTO v_code FROM generate_series(0,11) AS i;
    RETURN QUERY INSERT INTO yimen_account.account_numbers AS n(user_id,join_code)
      VALUES(p_user,v_code) ON CONFLICT DO NOTHING
      RETURNING lpad(n.uid::text,7,'0'),n.join_code;
    IF FOUND THEN RETURN; END IF;
  END LOOP;
  RAISE EXCEPTION 'account number allocation could not be completed' USING ERRCODE = '40001';
END
$$;

CREATE FUNCTION public.my_account_numbers()
RETURNS TABLE(uid text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT n.uid FROM yimen_account.ensure_account_numbers(auth.uid()) n;
$$;

CREATE FUNCTION yimen_account.find_community_account(p_uid integer, p_join_code text)
RETURNS TABLE(owner text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT encode(sha256(convert_to('yimen-campus/supabase/' || n.user_id::text,'UTF8')),'hex')
  FROM yimen_account.account_numbers n
  WHERE (p_uid IS NOT NULL AND p_join_code IS NULL AND n.uid=p_uid)
     OR (p_uid IS NULL AND p_join_code IS NOT NULL AND n.join_code=p_join_code);
$$;

REVOKE ALL ON FUNCTION public.my_account_numbers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_account_numbers() TO authenticated;
REVOKE ALL ON FUNCTION yimen_account.ensure_account_numbers(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION yimen_account.find_community_account(integer,text) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA yimen_account TO yimen_community_runtime;
GRANT EXECUTE ON FUNCTION yimen_account.ensure_account_numbers(uuid),
  yimen_account.find_community_account(integer,text) TO yimen_community_runtime;

COMMIT;
