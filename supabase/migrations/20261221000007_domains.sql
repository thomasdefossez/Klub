-- Domaine personnalisé de la page d'abonnement (ex. abonnement.lemedia.fr). Un domaine par compte.
-- Écritures : uniquement par le serveur (clé secrète) après contrôle du rôle et appel à l'API Vercel.
create table public.custom_domains (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  hostname text not null unique check (hostname ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' and char_length(hostname) <= 253),
  verified boolean not null default false,
  dns_ok boolean not null default false,
  records jsonb not null default '[]'::jsonb,
  checked_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.custom_domains enable row level security;
create policy domains_select on public.custom_domains for select to authenticated using (public.is_member(tenant_id));
revoke all on public.custom_domains from anon, authenticated;
grant select on public.custom_domains to authenticated;

-- Résolution domaine → page, appelée par le routeur pour chaque visite sur un domaine client.
-- Ne renvoie que l'identifiant public de la page, et seulement pour un domaine vérifié et bien configuré.
create or replace function public.domain_slug(h text) returns text
language sql stable security definer set search_path = '' as $$
  select t.slug from public.custom_domains d join public.tenants t on t.id = d.tenant_id
  where d.hostname = lower(h) and d.verified and d.dns_ok
$$;
revoke all on function public.domain_slug(text) from public;
grant execute on function public.domain_slug(text) to anon, authenticated;
