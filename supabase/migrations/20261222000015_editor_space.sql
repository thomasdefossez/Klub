-- Espace éditeur : l'éditeur de Klubo suit ses clients (les médias) et règle sa grille tarifaire.
-- Règle : aucun accès direct aux tables. Tout passe par des fonctions qui vérifient d'abord que la personne est éditeur,
-- avec une session en double authentification (aal2), et qui ne renvoient que des chiffres : jamais le nom ni l'e-mail d'un abonné.

-- Qui est éditeur. S'ajoute uniquement en SQL (voir README) : aucune route de l'application n'écrit ici.
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Clients invités qui n'ont pas encore créé leur compte
create table public.client_invites (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  email text not null unique check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 120),
  created_at timestamptz not null default now()
);

-- Grille Klubo, une ligne par changement : un nouveau tarif vaut à partir du premier du mois suivant, jamais sur le mois en cours.
-- Paliers fixes : jusqu'à 10 000, jusqu'à 50 000, au-delà.
create table public.klubo_pricing (
  effective_from date primary key check (extract(day from effective_from) = 1),
  free_subscribers integer not null check (free_subscribers between 0 and 10000),
  rate_10k numeric(6,3) not null check (rate_10k between 0 and 100),
  rate_50k numeric(6,3) not null check (rate_50k between 0 and 100),
  rate_above numeric(6,3) not null check (rate_above between 0 and 100),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.klubo_pricing(effective_from, free_subscribers, rate_10k, rate_50k, rate_above)
values ('2026-12-01', 1000, 0.10, 0.06, 0.03);

alter table public.platform_admins enable row level security;
alter table public.client_invites enable row level security;
alter table public.klubo_pricing enable row level security;
revoke all on public.platform_admins, public.client_invites, public.klubo_pricing from public, anon, authenticated;

-- Client suspendu : plus de nouveaux abonnés, lecteurs actuels conservés. Colonne non modifiable par le client
-- (les droits UPDATE sur tenants sont accordés colonne par colonne).
alter table public.tenants add column suspended_at timestamptz;

create function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = (select auth.uid()));
$$;

-- Le mot de passe seul ne suffit pas : la session doit avoir passé le code à usage unique (aal2).
create function public.assert_platform_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() or coalesce((select auth.jwt())->>'aal', '') <> 'aal2' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

-- Journal des actions de l'éditeur. Sans compte client (tenant_id vide), la ligne n'est lisible par aucun client.
create function public.log_editor(p_tenant uuid, p_action text, p_target text)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, (select auth.uid()), p_action, left(p_target, 200));
$$;

create function public.admin_clients()
returns table (id uuid, name text, created_at timestamptz, stripe_ok boolean, offers_ok boolean, brand_ok boolean, active_count bigint, suspended_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select t.id, t.name, t.created_at,
      exists (select 1 from public.stripe_accounts a where a.tenant_id = t.id and a.charges_enabled),
      -- mêmes conditions que la page publique : une formule mensuelle ou annuelle active, avec un prix
      exists (select 1 from public.offers o where o.tenant_id = t.id and o.active and o.price_cents > 0 and o.kind in ('month', 'year')),
      exists (select 1 from public.brand_settings b where b.tenant_id = t.id),
      (select count(*) from public.subscribers s where s.tenant_id = t.id and s.status = 'active'),
      t.suspended_at
    from public.tenants t
    order by t.created_at;
end;
$$;

-- Une invitation disparaît de la liste dès que son destinataire possède un compte client.
create function public.admin_invites()
returns table (id uuid, name text, email text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select i.id, i.name, i.email, i.created_at from public.client_invites i
    where not exists (
      select 1 from public.profiles p join public.memberships m on m.user_id = p.id
      where lower(p.email) = i.email and m.role = 'owner')
    order by i.created_at;
end;
$$;

create function public.admin_invite(p_name text, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  insert into public.client_invites(name, email) values (trim(p_name), lower(trim(p_email)))
  on conflict (email) do update set name = excluded.name, created_at = now();
  perform public.log_editor(null, 'editor.invite', lower(trim(p_email)));
end;
$$;

create function public.admin_remove_invite(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  delete from public.client_invites where id = p_id;
  if found then perform public.log_editor(null, 'editor.invite_remove', p_id::text); end if;
end;
$$;

create function public.admin_set_suspended(p_tenant uuid, p_suspended boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  update public.tenants set suspended_at = case when p_suspended then now() end
    where id = p_tenant and (suspended_at is not null) <> p_suspended;
  if found then
    perform public.log_editor(p_tenant, case when p_suspended then 'tenant.suspend' else 'tenant.resume' end, null);
  elsif not exists (select 1 from public.tenants where id = p_tenant) then
    raise exception 'unknown client' using errcode = 'P0002';
  end if;
end;
$$;

-- Grille du mois en cours : publique (elle est affichée sur la page d'accueil de Klubo).
create function public.current_pricing()
returns table (free_subscribers integer, rate_10k numeric, rate_50k numeric, rate_above numeric)
language sql stable security definer set search_path = '' as $$
  select p.free_subscribers, p.rate_10k, p.rate_50k, p.rate_above from public.klubo_pricing p
  where p.effective_from <= (now() at time zone 'Europe/Paris')::date
  order by p.effective_from desc limit 1;
$$;

-- Grille déjà enregistrée pour le mois prochain, s'il y en a une
create function public.admin_next_pricing()
returns table (effective_from date, free_subscribers integer, rate_10k numeric, rate_50k numeric, rate_above numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select p.effective_from, p.free_subscribers, p.rate_10k, p.rate_50k, p.rate_above from public.klubo_pricing p
    where p.effective_from > (now() at time zone 'Europe/Paris')::date
    order by p.effective_from limit 1;
end;
$$;

create function public.admin_save_pricing(p_free integer, p_rate_10k numeric, p_rate_50k numeric, p_rate_above numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  insert into public.klubo_pricing(effective_from, free_subscribers, rate_10k, rate_50k, rate_above, updated_by)
  values ((date_trunc('month', now() at time zone 'Europe/Paris') + interval '1 month')::date, p_free, p_rate_10k, p_rate_50k, p_rate_above, (select auth.uid()))
  on conflict (effective_from) do update set
    free_subscribers = excluded.free_subscribers, rate_10k = excluded.rate_10k, rate_50k = excluded.rate_50k,
    rate_above = excluded.rate_above, updated_by = excluded.updated_by, updated_at = now();
  perform public.log_editor(null, 'editor.pricing', concat_ws(' / ', p_free, p_rate_10k, p_rate_50k, p_rate_above));
end;
$$;

revoke all on function
  public.is_platform_admin(), public.assert_platform_admin(), public.log_editor(uuid, text, text), public.admin_clients(), public.admin_invites(),
  public.admin_invite(text, text), public.admin_remove_invite(uuid), public.admin_set_suspended(uuid, boolean),
  public.current_pricing(), public.admin_next_pricing(), public.admin_save_pricing(integer, numeric, numeric, numeric)
  from public, anon, authenticated;
grant execute on function
  public.is_platform_admin(), public.admin_clients(), public.admin_invites(),
  public.admin_invite(text, text), public.admin_remove_invite(uuid), public.admin_set_suspended(uuid, boolean),
  public.admin_next_pricing(), public.admin_save_pricing(integer, numeric, numeric, numeric)
  to authenticated;
grant execute on function public.current_pricing() to anon, authenticated;
