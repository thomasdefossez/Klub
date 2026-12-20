-- Klubo : schéma initial multi-clients.
-- Règle d'or (ACC-01/02) : chaque donnée métier porte tenant_id, et la Row Level Security
-- de Postgres vérifie l'appartenance à chaque requête, même si le code applicatif se trompe.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create type public.member_role as enum ('owner', 'admin', 'manager', 'viewer');
create type public.offer_kind as enum ('month', 'year', 'trial', 'duo');
create type public.subscriber_status as enum ('active', 'paused', 'cancelled');
create type public.payment_status as enum ('paid', 'failed', 'refunded', 'pending');

-- Comptes clients (les clients de Klubo : un média, une salle de sport...)
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  kind text not null default 'media' check (kind in ('media','soft','sport','box','learn','asso')),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  skin smallint not null default 0 check (skin between 0 and 4),
  access_mode text not null default 'meter' check (access_mode in ('meter','hard','free')),
  locale text not null default 'en' check (locale in ('en','fr','it','es','de')),
  onboarding_step smallint not null default 1 check (onboarding_step between 1 and 5),
  created_at timestamptz not null default now()
);

-- Qui a accès à quel compte, avec quel rôle (ACC-04)
create table public.memberships (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index memberships_user_idx on public.memberships(user_id);

-- Invitations d'équipe : le jeton n'est stocké que haché, expire en 7 jours
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 120),
  role public.member_role not null check (role <> 'owner'),
  token_hash text not null,
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, email)
);

-- Formules vendues par le client. Prix en centimes, vérifiés par la base (PAY-03)
create table public.offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind public.offer_kind not null,
  price_cents integer not null check (price_cents between 0 and 1000000),
  currency char(3) not null default 'EUR' check (currency in ('EUR')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, kind)
);

-- Abonnés finaux (les clients des clients)
create table public.subscribers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (char_length(email) <= 120),
  first_name text check (char_length(first_name) <= 60),
  last_name text check (char_length(last_name) <= 60),
  offer_id uuid references public.offers(id) on delete set null,
  status public.subscriber_status not null default 'active',
  started_at timestamptz not null default now(),
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  unique (tenant_id, email)
);
create index subscribers_tenant_idx on public.subscribers(tenant_id, created_at desc);

-- Paiements : écrits uniquement par le serveur à réception d'un webhook signé (PAY-04)
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid not null references public.subscribers(id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 0),
  currency char(3) not null default 'EUR',
  status public.payment_status not null,
  provider text not null,
  provider_ref text not null,
  paid_at timestamptz not null default now(),
  unique (provider, provider_ref)
);

-- Journal d'audit en ajout seul (LOG-01)
create table public.audit_log (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id) on delete set null,
  actor uuid,
  action text not null check (char_length(action) <= 60),
  target text check (char_length(target) <= 200),
  at timestamptz not null default now()
);

-- ---------- Fonctions d'autorisation ----------
-- security definer + search_path vide : évite la récursion RLS et le détournement de schéma.
create or replace function public.has_role(tid uuid, roles public.member_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = tid and m.user_id = (select auth.uid()) and m.role = any(roles)
  );
$$;

create or replace function public.is_member(tid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role(tid, array['owner','admin','manager','viewer']::public.member_role[]);
$$;

create or replace function public.log_action(tid uuid, act text, tgt text)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log(tenant_id, actor, action, target) values (tid, (select auth.uid()), left(act, 60), left(tgt, 200));
$$;

-- Création d'un compte client : le créateur devient propriétaire, en une transaction.
create or replace function public.create_tenant(p_name text, p_kind text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  base text;
  s text;
  n int := 0;
  tid uuid;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if (select count(*) from public.memberships where user_id = uid and role = 'owner') >= 5 then
    raise exception 'too many accounts' using errcode = 'P0001';
  end if;
  base := trim(both '-' from regexp_replace(lower(public.unaccent_simple(p_name)), '[^a-z0-9]+', '-', 'g'));
  if base = '' then base := 'brand'; end if;
  base := left(base, 50);
  s := base;
  while exists (select 1 from public.tenants where slug = s) loop
    n := n + 1; s := base || '-' || n;
  end loop;
  insert into public.tenants(name, kind, slug) values (trim(p_name), p_kind, s) returning id into tid;
  insert into public.memberships(tenant_id, user_id, role) values (tid, uid, 'owner');
  perform public.log_action(tid, 'tenant.create', s);
  return tid;
end;
$$;

-- Petite translittération sans dépendre de l'extension unaccent
create or replace function public.unaccent_simple(t text)
returns text language sql immutable set search_path = '' as $$
  select translate(t, 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY');
$$;

revoke all on function public.create_tenant(text, text) from public, anon;
grant execute on function public.create_tenant(text, text) to authenticated;
revoke all on function public.log_action(uuid, text, text) from public, anon;
grant execute on function public.log_action(uuid, text, text) to authenticated;

-- ---------- Row Level Security ----------
alter table public.tenants enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.offers enable row level security;
alter table public.subscribers enable row level security;
alter table public.payments enable row level security;
alter table public.audit_log enable row level security;

-- Personne n'accède aux tables sans être connecté
revoke all on all tables in schema public from anon;

-- tenants : lecture par les membres ; modification par propriétaire/admin ; création via create_tenant uniquement
create policy tenants_select on public.tenants for select to authenticated using (public.is_member(id));
create policy tenants_update on public.tenants for update to authenticated
  using (public.has_role(id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(id, array['owner','admin']::public.member_role[]));
-- Les colonnes modifiables sont limitées
revoke update on public.tenants from authenticated;
grant update (name, kind, skin, access_mode, locale, onboarding_step) on public.tenants to authenticated;

-- memberships : visibles par les membres du même compte ; retrait par propriétaire/admin, jamais du propriétaire
create policy memberships_select on public.memberships for select to authenticated using (public.is_member(tenant_id));
create policy memberships_delete on public.memberships for delete to authenticated
  using (role <> 'owner' and public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke insert, update on public.memberships from authenticated;

-- invitations : gérées par propriétaire/admin
create policy invitations_select on public.invitations for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy invitations_insert on public.invitations for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]) and invited_by = (select auth.uid()));
create policy invitations_delete on public.invitations for delete to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke update on public.invitations from authenticated;

-- offers : lecture par les membres ; écriture par propriétaire/admin
create policy offers_select on public.offers for select to authenticated using (public.is_member(tenant_id));
create policy offers_write on public.offers for all to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- subscribers : lecture par les membres ; modification par propriétaire/admin/gestionnaire
create policy subscribers_select on public.subscribers for select to authenticated using (public.is_member(tenant_id));
create policy subscribers_update on public.subscribers for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
revoke insert, delete on public.subscribers from authenticated;
revoke update on public.subscribers from authenticated;
grant update (status, offer_id, note) on public.subscribers to authenticated;

-- payments : lecture seule pour les membres ; écritures réservées au serveur (clé secrète)
create policy payments_select on public.payments for select to authenticated using (public.is_member(tenant_id));
revoke insert, update, delete on public.payments from authenticated;

-- audit_log : lecture par propriétaire/admin ; aucune écriture directe (log_action uniquement)
create policy audit_select on public.audit_log for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke insert, update, delete on public.audit_log from authenticated;
