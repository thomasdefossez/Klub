-- TVA des abonnements : chaque média choisit son taux. Les prix des formules sont TTC, l'abonné ne paie rien de plus.
-- En centièmes de point (210 = 2,10 %). 0 : pas de TVA (article 293 B du CGI). Vide : pas encore choisi.
alter table public.tenants add column vat_bps integer check (vat_bps in (0, 210, 550, 1000, 2000));
grant update (vat_bps) on public.tenants to authenticated;

-- Taux créés sur le compte Stripe du média (un taux Stripe est immuable). Lié au compte : le passage du test au réel en recrée un.
create table public.stripe_tax_rates (
  account_id text not null check (account_id ~ '^acct_[A-Za-z0-9]+$'),
  vat_bps integer not null,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  tax_rate_id text not null check (tax_rate_id ~ '^txr_[A-Za-z0-9]+$'),
  created_at timestamptz not null default now(),
  primary key (account_id, vat_bps)
);
create index stripe_tax_rates_tenant_idx on public.stripe_tax_rates(tenant_id);
alter table public.stripe_tax_rates enable row level security;
revoke all on public.stripe_tax_rates from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.stripe_tax_rates to service_role';
  end if;
end $$;
