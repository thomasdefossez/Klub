-- Offrir un article : un abonné envoie un lien à un ami, qui lit l'article contre son e-mail. Éteint au départ (0 par mois).
-- Klubo n'écrit jamais à l'ami tant qu'il n'a pas lui-même laissé son adresse : l'abonné envoie le lien avec ses propres outils.
-- L'identifiant (uuid tiré au hasard) sert de lien. Il ne vaut que pour un article, un temps et un nombre de lecteurs limités.
alter table public.paywall_settings
  add column gift_per_month smallint not null default 0 check (gift_per_month between 0 and 20);

create table public.article_gifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid not null references public.subscribers(id) on delete cascade,
  page_key text not null check (char_length(page_key) = 8), -- empreinte de l'article (src/lib/meter.ts), jamais son adresse
  seats smallint not null check (seats between 1 and 20),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index article_gifts_subscriber on public.article_gifts(subscriber_id, created_at desc);
create index article_gifts_tenant on public.article_gifts(tenant_id, created_at desc);
create trigger article_gifts_refuse_anonymized before insert or update on public.article_gifts
  for each row execute function public.refuse_anonymized();

-- Les amis qui ont ouvert l'article : une empreinte de l'e-mail, pour compter les places et les abonnements qui suivent.
create table public.article_gift_readers (
  gift_id uuid not null references public.article_gifts(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email_hash text not null,
  opened_at timestamptz not null default now(),
  primary key (gift_id, email_hash)
);
create index article_gift_readers_hash on public.article_gift_readers(tenant_id, email_hash);

-- Aucune lecture directe : un membre du média pourrait sinon récupérer les liens de ses abonnés.
alter table public.article_gifts enable row level security;
alter table public.article_gift_readers enable row level security;
revoke all on public.article_gifts, public.article_gift_readers from public, anon, authenticated;

-- L'abonné offre un article. Le même article redonne le même lien, tant qu'il lui reste des places.
create function public.article_gift_create(p_tenant uuid, p_subscriber uuid, p_key text, p_days integer, p_seats integer)
returns table (state text, id uuid, expires_at timestamptz, seats integer, per_month integer, remaining integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_max integer;
  v_used integer;
  v_gift public.article_gifts;
begin
  select s.gift_per_month into v_max from public.paywall_settings s where s.tenant_id = p_tenant;
  -- Une demande à la fois par abonné : deux clics simultanés ne dépassent pas le nombre permis
  perform 1 from public.subscribers s where s.id = p_subscriber and s.tenant_id = p_tenant and s.status = 'active' and s.anonymized_at is null for update;
  if not found or coalesce(v_max, 0) = 0 then return query select 'off', null::uuid, null::timestamptz, 0, 0, 0; return; end if;

  select count(*) into v_used from public.article_gifts g
    where g.subscriber_id = p_subscriber and g.created_at >= (date_trunc('month', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris');
  select g.* into v_gift from public.article_gifts g
    where g.subscriber_id = p_subscriber and g.page_key = p_key and g.expires_at > now()
      and (select count(*) from public.article_gift_readers r where r.gift_id = g.id) < g.seats
    order by g.created_at desc limit 1;
  if not found then
    if v_used >= v_max then return query select 'limit', null::uuid, null::timestamptz, 0, v_max, 0; return; end if;
    insert into public.article_gifts(tenant_id, subscriber_id, page_key, seats, expires_at)
      values (p_tenant, p_subscriber, p_key, p_seats, now() + make_interval(days => p_days)) returning * into v_gift;
    v_used := v_used + 1;
  end if;
  return query select 'ok', v_gift.id, v_gift.expires_at, v_gift.seats::integer, v_max, greatest(v_max - v_used, 0);
end;
$$;

-- L'ami ouvre le lien. Sans e-mail : le lien est-il encore bon ? Avec : prend une place (une seule par adresse).
create function public.article_gift_open(p_tenant uuid, p_gift uuid, p_key text, p_email text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_seats integer;
  v_hash text := public.institution_email_hash(p_tenant, p_email);
begin
  -- Un ami à la fois par lien : deux lecteurs ne prennent pas la dernière place
  select g.seats into v_seats from public.article_gifts g join public.paywall_settings s on s.tenant_id = g.tenant_id and s.gift_per_month > 0
    where g.id = p_gift and g.tenant_id = p_tenant and g.page_key = p_key and g.expires_at > now() for update of g;
  if not found then return false; end if;
  if v_hash is not null and exists (select 1 from public.article_gift_readers r where r.gift_id = p_gift and r.email_hash = v_hash) then return true; end if;
  if (select count(*) from public.article_gift_readers r where r.gift_id = p_gift) >= v_seats then return false; end if;
  if v_hash is not null then
    insert into public.article_gift_readers(gift_id, tenant_id, email_hash) values (p_gift, p_tenant, v_hash);
  end if;
  return true;
end;
$$;

-- Ce que le média voit : des totaux, sans savoir qui a offert ni qui a lu.
create function public.article_gift_stats(p_tenant uuid)
returns table (gifts integer, readers integer, subscribed integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(p_tenant) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select
    (select count(*)::integer from public.article_gifts g where g.tenant_id = p_tenant),
    (select count(distinct r.email_hash)::integer from public.article_gift_readers r where r.tenant_id = p_tenant),
    (select count(*)::integer from public.subscribers s where s.tenant_id = p_tenant and s.anonymized_at is null
      and s.created_at > (select min(r.opened_at) from public.article_gift_readers r
        where r.tenant_id = p_tenant and r.email_hash = public.institution_email_hash(p_tenant, s.email)));
end;
$$;

-- Un ami demande à être effacé : son empreinte disparaît.
create function public.article_gift_forget(p_tenant uuid, p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_tenant, array['owner','admin','manager']::public.member_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.article_gift_readers where tenant_id = p_tenant and email_hash = public.institution_email_hash(p_tenant, p_email);
  return found;
end;
$$;

-- Anonymiser un abonné efface les articles qu'il a offerts et ceux qu'il a reçus.
-- Un déclencheur, et non une nouvelle version d'anonymize_subscriber : cette fonction est modifiée par d'autres migrations.
create function public.article_gifts_anonymized()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.article_gifts where subscriber_id = old.id;
  delete from public.article_gift_readers where tenant_id = old.tenant_id and email_hash = public.institution_email_hash(old.tenant_id, old.email);
  return null;
end;
$$;
create trigger subscribers_gifts_anonymized after update on public.subscribers for each row
  when (old.anonymized_at is null and new.anonymized_at is not null) execute function public.article_gifts_anonymized();

revoke all on function public.article_gift_create(uuid, uuid, text, integer, integer), public.article_gift_open(uuid, uuid, text, text),
  public.article_gift_stats(uuid), public.article_gift_forget(uuid, text), public.article_gifts_anonymized() from public, anon, authenticated;
grant execute on function public.article_gift_stats(uuid), public.article_gift_forget(uuid, text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, delete on public.article_gifts to service_role';
    execute 'grant execute on function public.article_gift_create(uuid, uuid, text, integer, integer), public.article_gift_open(uuid, uuid, text, text) to service_role';
  end if;
end $$;
