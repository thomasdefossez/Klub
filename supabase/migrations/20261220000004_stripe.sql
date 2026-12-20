-- Paiements Stripe (Connect, paiements directs sur le compte du client).
-- Règle : tout ce qui vient de Stripe est écrit par le serveur (clé secrète, après webhook signé), jamais par le navigateur (PAY-04).

-- Compte Stripe connecté de chaque client (aucune clé secrète stockée : Klubo agit via Connect, SEC-02)
create table public.stripe_accounts (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  account_id text not null unique check (account_id ~ '^acct_[A-Za-z0-9]+$'),
  charges_enabled boolean not null default false,
  details_submitted boolean not null default false,
  livemode boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.stripe_accounts enable row level security;
revoke all on public.stripe_accounts from anon, authenticated;
grant select on public.stripe_accounts to authenticated;
create policy stripe_accounts_select on public.stripe_accounts for select to authenticated using (public.is_member(tenant_id));

-- Prix Stripe associé à chaque formule (recréé quand le prix change : un prix Stripe est immuable)
alter table public.offers
  add column stripe_price_id text,
  add column stripe_price_cents integer;

-- Lien abonné <-> abonnement Stripe
alter table public.subscribers
  add column stripe_customer_id text,
  add column stripe_subscription_id text unique,
  add column current_period_end timestamptz,
  add column cancel_at_period_end boolean not null default false,
  add column source text not null default 'manual' check (source in ('checkout','import','manual'));

-- Les membres ne peuvent écrire que les colonnes métier des formules, jamais les identifiants Stripe
revoke insert, update on public.offers from authenticated;
grant insert (tenant_id, kind, price_cents, active) on public.offers to authenticated;
-- (upsert : PostgREST réécrit toutes les colonnes envoyées, la RLS vérifie le compte)
grant update (tenant_id, kind, price_cents, active) on public.offers to authenticated;

-- Événements Stripe déjà traités (idempotence, SEC-05). Inaccessible depuis l'API publique.
create table public.webhook_events (
  provider text not null,
  event_id text not null,
  type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (provider, event_id)
);
alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon, authenticated;
