BEGIN;

ALTER TABLE yimen_account.account_numbers DROP CONSTRAINT account_numbers_join_code_check;
ALTER TABLE yimen_account.account_numbers ADD CONSTRAINT account_numbers_join_code_check
  CHECK (join_code ~ '^([23456789A-HJ-NP-Z]{8}|[23456789A-HJ-NP-Z]{12})$');

CREATE OR REPLACE FUNCTION yimen_account.ensure_account_numbers(p_user uuid)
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
    v_bytes := substr(v_uuid,1,6) || substr(v_uuid,10,2);
    SELECT string_agg(substr(v_alphabet,1+get_byte(v_bytes,i)%32,1),'' ORDER BY i)
      INTO v_code FROM generate_series(0,7) AS i;
    RETURN QUERY INSERT INTO yimen_account.account_numbers AS n(user_id,join_code)
      VALUES(p_user,v_code) ON CONFLICT DO NOTHING
      RETURNING lpad(n.uid::text,7,'0'),n.join_code;
    IF FOUND THEN RETURN; END IF;
  END LOOP;
  RAISE EXCEPTION '无法分配账号编号' USING ERRCODE = '40001';
END
$$;

COMMIT;
