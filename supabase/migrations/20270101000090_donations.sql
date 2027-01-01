-- Don ponctuel sur la page publique d'un média, payé sur son propre compte Stripe. Éteint au départ.
create table public.donation_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  purpose text check (char_length(purpose) between 1 and 300), -- à quoi sert l'argent, montré au lecteur
  amounts integer[] not null default array[500, 1000, 2000]
    check (cardinality(amounts) = 3 and array_position(amounts, null) is null and 100 <= all(amounts) and 100000 >= all(amounts)),
  updated_at timestamptz not null default now(),
  check (not enabled or purpose is not null) -- Stripe demande un but précis, annoncé au donateur
);
alter table public.donation_settings enable row level security;
create policy donation_settings_select on public.donation_settings for select to authenticated using (public.is_member(tenant_id));
create policy donation_settings_insert on public.donation_settings for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy donation_settings_update on public.donation_settings for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke all on public.donation_settings from anon, authenticated;
grant select, insert, update on public.donation_settings to authenticated;

-- Un don reçu : un montant et une date. Ni nom ni e-mail : ils restent dans le compte Stripe du média.
create table public.donations (
  payment_ref text primary key, -- PaymentIntent
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  amount_cents integer not null check (amount_cents > 0),
  refunded_cents integer not null default 0 check (refunded_cents between 0 and amount_cents),
  paid_at timestamptz not null
);
create index donations_tenant_idx on public.donations(tenant_id, paid_at desc);
alter table public.donations enable row level security;
create policy donations_select on public.donations for select to authenticated using (public.is_member(tenant_id));
revoke all on public.donations from anon, authenticated;
grant select on public.donations to authenticated;

-- Totaux du média, remboursements déduits. Lue avec les droits du membre.
create function public.donation_totals(p_tenant uuid) returns table (month_cents bigint, month_count bigint, year_cents bigint, year_count bigint)
language sql stable set search_path = '' as $$
  select coalesce(sum(d.amount_cents - d.refunded_cents) filter (where d.paid_at >= m.start), 0), count(*) filter (where d.paid_at >= m.start),
    coalesce(sum(d.amount_cents - d.refunded_cents), 0), count(*)
  from public.donations d, (select date_trunc('month', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris' as start) m
  where d.tenant_id = p_tenant and d.refunded_cents < d.amount_cents and d.paid_at > now() - interval '1 year' $$;

-- Passage de Stripe du test au réel : les dons de test sont fictifs, comme les paiements (voir stripe_go_live).
create function public.donations_go_live() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.donations where tenant_id = new.tenant_id;
  return null;
end $$;
create trigger stripe_accounts_donations_go_live after update on public.stripe_accounts
  for each row when (new.livemode and not old.livemode) execute function public.donations_go_live();

revoke all on function public.donation_totals(uuid), public.donations_go_live() from public, anon, authenticated;
grant execute on function public.donation_totals(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.donation_settings, public.donations to service_role';
  end if;
end $$;
