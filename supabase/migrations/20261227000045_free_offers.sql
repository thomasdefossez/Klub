-- Offres libres : un média crée autant d'offres qu'il veut, avec un nom, des avantages, un prix de bienvenue, ou réservées à un lien.
-- `kind` dit désormais seulement à quel rythme on paie. « trial » et « duo », jamais vendables, ne servent plus.
alter type public.offer_kind add value if not exists 'quarter' after 'month';

alter table public.offers drop constraint offers_tenant_id_kind_key;
create index offers_tenant_idx on public.offers(tenant_id, created_at);
alter table public.offers
  add column name text check (char_length(btrim(name)) between 1 and 40), -- vide : « Mensuel », « Annuel »… dans la langue du lecteur
  add column perks text[] not null default '{}' check (cardinality(perks) <= 3 and array_position(perks, null) is null and char_length(array_to_string(perks, '')) <= 180),
  add column intro_price_cents integer,
  add column intro_periods integer,
  add column link_only boolean not null default false,
  add constraint offers_intro check (
    (intro_price_cents is null and intro_periods is null)
    or (intro_price_cents is not null and intro_periods is not null and intro_price_cents >= 0 and intro_price_cents < price_cents and intro_periods between 1 and 6));

delete from public.offers o where o.kind in ('trial', 'duo') and not exists (select 1 from public.subscribers s where s.offer_id = o.id);
update public.offers set active = false where kind in ('trial', 'duo');

-- Le compte et le rythme ne changent plus une fois l'offre créée : ses abonnés paient à ce rythme-là.
revoke update on public.offers from authenticated;
grant insert (name, perks, intro_price_cents, intro_periods, link_only) on public.offers to authenticated;
grant update (price_cents, active, print, name, perks, intro_price_cents, intro_periods, link_only) on public.offers to authenticated;

-- Un prix Stripe est immuable et porte le nom de l'offre : s'ils changent, le prochain achat en crée un nouveau.
-- Les abonnés actuels restent sur l'ancien, donc à leur prix.
create function public.offers_reset_stripe_price() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.price_cents is distinct from old.price_cents or new.name is distinct from old.name then
    new.stripe_price_id := null;
    new.stripe_price_cents := null;
  end if;
  return new;
end $$;
create trigger offers_reset_stripe_price before update on public.offers for each row execute function public.offers_reset_stripe_price();
revoke all on function public.offers_reset_stripe_price() from public, anon, authenticated;

-- Ce que paie vraiment chaque abonné, écrit par le serveur depuis Stripe : le prix de l'offre peut avoir changé depuis.
alter table public.subscribers add column price_cents integer check (price_cents >= 0);

-- « Offres et prix choisis » : mêmes conditions que la page publique
create or replace function public.admin_clients()
returns table (id uuid, name text, created_at timestamptz, stripe_ok boolean, offers_ok boolean, brand_ok boolean, active_count bigint, suspended_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select t.id, t.name, t.created_at,
      exists (select 1 from public.stripe_accounts a where a.tenant_id = t.id and a.charges_enabled),
      exists (select 1 from public.offers o where o.tenant_id = t.id and o.active and not o.link_only and o.price_cents > 0 and o.kind not in ('trial', 'duo')),
      exists (select 1 from public.brand_settings b where b.tenant_id = t.id),
      (select count(*) from public.subscribers s where s.tenant_id = t.id and s.status = 'active'),
      t.suspended_at
    from public.tenants t
    order by t.created_at;
end;
$$;
