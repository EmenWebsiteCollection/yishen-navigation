-- 旧版账号设置只读取当前用户的脱敏找回联系方式。
begin;

create or replace function public.get_my_recovery_contact_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  recovery_email text;
  recovery_phone text;
begin
  if account_id is null or auth.jwt()->>'is_anonymous' = 'true' then
    raise exception '请先登录' using errcode = '42501';
  end if;

  select nullif(btrim(p.email), ''), nullif(btrim(p.phone), '')
  into recovery_email, recovery_phone
  from public.profiles p
  where p.id = account_id;

  return jsonb_build_object(
    'email', case
      when recovery_email is null then null
      when strpos(recovery_email, '@') > 1 then left(recovery_email, 1) || '***@' || split_part(recovery_email, '@', 2)
      else '***'
    end,
    'phone', case
      when recovery_phone is null then null
      when char_length(recovery_phone) > 4 then '****' || right(recovery_phone, 4)
      else '****'
    end
  );
end;
$$;

revoke all on function public.get_my_recovery_contact_status() from public, anon;
grant execute on function public.get_my_recovery_contact_status() to authenticated;

commit;
