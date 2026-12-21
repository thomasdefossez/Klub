-- Paywall : clés du média + codes de connexion des abonnés (lecteurs).
-- Le site du média appelle Klubo avec une clé publique (script) et une clé secrète (son serveur, API de droits).

-- Une paire de clés par marque. La clé secrète n'est jamais stockée en clair : seulement son empreinte SHA-256.
create table public.paywall_keys (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  site_key text not null unique check (site_key ~ '^pk_[a-z0-9]{24}$'),
  secret_hash text check (secret_hash ~ '^[0-9a-f]{64}$'),
  secret_hint text check (char_length(secret_hint) <= 8),
  secret_created_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.paywall_keys enable row level security;
-- Les membres voient la clé publique et l'indice de la clé secrète, jamais son empreinte ; écritures par le serveur uniquement.
create policy paywall_keys_read on public.paywall_keys for select to authenticated using (public.is_member(tenant_id));
revoke all on public.paywall_keys from anon, authenticated;
grant select (tenant_id, site_key, secret_hint, secret_created_at, created_at) on public.paywall_keys to authenticated;

-- Codes à 6 chiffres envoyés par email aux abonnés. Aucun accès depuis l'application : serveur uniquement.
create table public.reader_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (char_length(email) <= 120),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  attempts int not null default 0,
  used_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index reader_codes_lookup on public.reader_codes(tenant_id, email, created_at desc);
alter table public.reader_codes enable row level security;
revoke all on public.reader_codes from anon, authenticated;
