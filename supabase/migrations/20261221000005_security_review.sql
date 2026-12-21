-- Revue de sécurité du 21/12 : privilèges au plus juste et cohérence entre clients.

-- 1) Aucun droit inutile pour les rôles de l'API. TRUNCATE, REFERENCES et TRIGGER ne sont pas soumis à la RLS :
--    on les retire partout, même si PostgREST ne les expose pas aujourd'hui.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
-- tenants : création via create_tenant uniquement, jamais de suppression depuis l'API
revoke insert, delete on public.tenants from authenticated;
-- invitations : le membre ne choisit ni l'expiration, ni la date d'acceptation, ni l'identifiant
revoke insert on public.invitations from authenticated;
grant insert (tenant_id, email, role, invited_by, token_hash) on public.invitations to authenticated;

-- 2) Les tables et fonctions créées plus tard ne sont plus ouvertes d'office aux visiteurs anonymes :
--    chaque migration doit accorder explicitement ce dont l'app a besoin.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from public, anon;

-- 3) Un abonné ne peut être rattaché qu'à une formule de SON compte, un paiement qu'à un abonné de SON compte
--    (un membre ou une métadonnée Stripe ne peut pas pointer vers la formule d'un autre client).
alter table public.offers add constraint offers_id_tenant_key unique (id, tenant_id);
alter table public.subscribers add constraint subscribers_id_tenant_key unique (id, tenant_id);
alter table public.subscribers drop constraint subscribers_offer_id_fkey;
alter table public.subscribers add constraint subscribers_offer_same_tenant_fk
  foreign key (offer_id, tenant_id) references public.offers(id, tenant_id) on delete set null (offer_id);
alter table public.payments drop constraint payments_subscriber_id_fkey;
alter table public.payments add constraint payments_subscriber_same_tenant_fk
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade;

-- 4) Une invitation ne s'accepte qu'avec une adresse e-mail confirmée (même si la confirmation était désactivée par erreur).
create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  mail text;
  inv public.invitations;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select email into mail from auth.users where id = uid and email_confirmed_at is not null;
  select * into inv from public.invitations
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and accepted_at is null and expires_at > now()
    for update;
  if mail is null or inv.id is null or lower(inv.email) <> lower(mail) then
    raise exception 'invalid invitation' using errcode = 'P0001';
  end if;
  insert into public.memberships(tenant_id, user_id, role) values (inv.tenant_id, uid, inv.role)
    on conflict (tenant_id, user_id) do nothing;
  update public.invitations set accepted_at = now() where id = inv.id;
  perform public.log_action(inv.tenant_id, 'member.join', mail);
  return inv.tenant_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;
