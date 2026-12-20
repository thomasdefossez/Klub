-- Durcissement suite aux conseils de sécurité Supabase.
-- 1) Les fonctions internes ne sont pas appelables sans connexion.
revoke all on function public.has_role(uuid, public.member_role[]) from public, anon;
grant execute on function public.has_role(uuid, public.member_role[]) to authenticated;
revoke all on function public.is_member(uuid) from public, anon;
grant execute on function public.is_member(uuid) to authenticated;
-- Fonction de déclencheur : jamais appelable via l'API
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- 2) Un utilisateur ne peut écrire dans le journal que pour un compte dont il est membre (LOG-01).
create or replace function public.log_action(tid uuid, act text, tgt text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member(tid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.audit_log(tenant_id, actor, action, target)
  values (tid, (select auth.uid()), left(act, 60), left(tgt, 200));
end;
$$;
revoke all on function public.log_action(uuid, text, text) from public, anon;
grant execute on function public.log_action(uuid, text, text) to authenticated;
