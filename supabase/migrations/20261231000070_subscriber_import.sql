-- Reprise des abonnés d'un autre outil : le média dépose son fichier, Klubo reprend les personnes et la date jusqu'à laquelle elles ont déjà payé.
-- Les cartes ne passent pas dans un fichier : l'accès reste ouvert jusqu'à cette date, puis se ferme si la personne n'a pas remis sa carte.
-- Rien ici n'écrit à un abonné.

create table public.subscriber_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  created integer not null default 0, -- personnes ajoutées
  updated integer not null default 0, -- déjà reprises, mises à jour
  unique (id, tenant_id)
);
create index subscriber_imports_tenant on public.subscriber_imports(tenant_id, created_at desc);
alter table public.subscriber_imports enable row level security;
revoke all on public.subscriber_imports from anon, authenticated;
grant select on public.subscriber_imports to authenticated;
create policy subscriber_imports_select on public.subscriber_imports for select to authenticated
  using (public.has_role(tenant_id, array['owner', 'admin']::public.member_role[]));

-- Rempli tant que la personne vit sur ce qu'elle a payé dans l'ancien outil ; vidé dès qu'elle paie par Klubo.
-- Pour elle, current_period_end est ce dernier jour payé (midi à Paris), et cancel_at_period_end est vrai : aucun journal n'est posté après.
alter table public.subscribers add column import_id uuid,
  add constraint subscribers_import_fk foreign key (import_id, tenant_id) references public.subscriber_imports(id, tenant_id) on delete set null (import_id);
create index subscribers_import on public.subscribers(tenant_id, current_period_end) where import_id is not null;

create function public.import_day(p_day date) returns timestamptz language sql stable set search_path = '' as $$
  select (p_day + time '12:00') at time zone 'Europe/Paris';
$$;

-- « zy » : après set_cancelled_at, avant le gel des anonymisés.
create function public.import_follow() returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(new.stripe_subscription_id, new.paypal_subscription_id::text, new.stancer_subscription_id::text) is not null then
    -- Elle paie par Klubo : abonné ordinaire, qui garde son ancienneté (ce n'est pas un nouvel abonné du mois)
    new.import_id := null;
    new.source := 'checkout';
    if old.status <> 'cancelled' then new.started_at := least(old.started_at, new.started_at); end if;
  elsif old.status = 'cancelled' and new.status <> 'cancelled' and new.current_period_end < now() then
    -- L'équipe rouvre un accès arrivé à son terme : il reste ouvert jusqu'à ce qu'elle le ferme
    new.current_period_end := null;
    new.cancel_at_period_end := false;
  end if;
  return new;
end;
$$;
create trigger subscribers_zy_import before update on public.subscribers
  for each row when (old.import_id is not null and old.anonymized_at is null) execute function public.import_follow();

create function public.import_guard(p_tenant uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
end;
$$;

-- Avant de reprendre : combien de ces e-mails sont nouveaux, déjà repris (mis à jour), ou abonnés autrement (jamais touchés).
create function public.import_check(p_tenant uuid, p_emails text[])
returns table (fresh bigint, known bigint, kept bigint) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.import_guard(p_tenant);
  if cardinality(p_emails) > 5000 then raise exception 'too many' using errcode = '22023'; end if;
  return query select count(*) filter (where s.id is null), count(*) filter (where s.import_id is not null), count(*) filter (where s.id is not null and s.import_id is null)
    from (select distinct lower(btrim(x)) as email from unnest(p_emails) x) e
    left join public.subscribers s on s.tenant_id = p_tenant and s.email = e.email and s.kind = 'individual';
end;
$$;

create function public.import_start(p_tenant uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.import_guard(p_tenant);
  if (select count(*) from public.subscriber_imports i where i.tenant_id = p_tenant and i.created_at > now() - interval '1 day') >= 50 then
    raise exception 'too many' using errcode = '22023';
  end if;
  insert into public.subscriber_imports(tenant_id, created_by) values (p_tenant, (select auth.uid())) returning id into v_id;
  perform public.log_action(p_tenant, 'import.started', v_id::text);
  return v_id;
end;
$$;

-- Reprend un paquet de lignes, déjà lues et vérifiées par l'application, revérifiées ici. Rejouable : une même ligne envoyée deux fois ne crée rien de plus.
-- [{email, first, last, offer, status: active|paused|ended, start, end, line1, line2, postcode, city, country}]
-- « ended » ne crée personne : il ferme l'accès d'une personne déjà reprise.
create function public.import_rows(p_tenant uuid, p_import uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := public.paris_today();
  v_new integer := 0;
  v_known integer := 0;
  v_kept integer := 0;
  v_bad integer := 0;
  r record;
  s public.subscribers;
  v_id uuid;
  v_end timestamptz;
begin
  perform public.import_guard(p_tenant);
  -- Un paquet à la fois par reprise : les comptes restent justes
  perform 1 from public.subscriber_imports i where i.id = p_import and i.tenant_id = p_tenant and i.created_at > now() - interval '1 day' for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'rows' using errcode = '22023'; end if;
  if (select count(*) from public.subscribers x where x.tenant_id = p_tenant and x.import_id is not null) > 50000 then raise exception 'too many' using errcode = '22023'; end if;

  for r in
    select lower(btrim(x.email)) as email, left(nullif(btrim(x.first), ''), 60) as first, left(nullif(btrim(x.last), ''), 60) as last,
      o.id as offer, x.status, x."start", x."end", x.line1, x.line2, x.postcode, x.city, x.country
    from jsonb_to_recordset(p_rows) as x(email text, first text, last text, offer uuid, status text, "start" date, "end" date, line1 text, line2 text, postcode text, city text, country text)
    left join public.offers o on o.id = x.offer and o.tenant_id = p_tenant
  loop
    if r.email is null or r.email !~ '^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,24}$' or char_length(r.email) > 120 or r.status is null or r.status not in ('active', 'paused', 'ended')
      or r."start" < date '1900-01-01' or (r.status <> 'ended' and (r."end" < v_today or r."end" > v_today + 3660)) then
      v_bad := v_bad + 1;
      continue;
    end if;
    v_id := null;
    v_end := public.import_day(r."end");
    if r.status <> 'ended' then
      insert into public.subscribers(tenant_id, email, first_name, last_name, offer_id, status, started_at, source, import_id, current_period_end, cancel_at_period_end)
        values (p_tenant, r.email, r.first, r.last, r.offer, r.status::public.subscriber_status, least(coalesce(public.import_day(r."start"), now()), now()), 'import', p_import, v_end, v_end is not null)
        on conflict (tenant_id, email, kind) do nothing returning id into v_id;
    end if;
    if v_id is not null then
      v_new := v_new + 1;
    else
      select * into s from public.subscribers x where x.tenant_id = p_tenant and x.email = r.email and x.kind = 'individual' for update;
      if not found then continue; end if; -- fini dans l'ancien outil, inconnu ici
      if s.import_id is null then v_kept := v_kept + 1; continue; end if; -- paie par Klubo, ou ajouté autrement
      if r.status = 'ended' then
        if s.status = 'cancelled' then continue; end if;
        update public.subscribers set status = 'cancelled', current_period_end = least(v_end, public.import_day(v_today - 1)), cancel_at_period_end = true where id = s.id;
      else
        -- Un accès fermé à son terme se rouvre ; résilié par l'équipe avant, il le reste
        if s.status = 'cancelled' and not coalesce((s.current_period_end at time zone 'Europe/Paris')::date < (s.cancelled_at at time zone 'Europe/Paris')::date, false) then
          v_kept := v_kept + 1;
          continue;
        end if;
        update public.subscribers set
          status = case when s.status = 'cancelled' then r.status::public.subscriber_status else s.status end,
          first_name = coalesce(r.first, first_name), last_name = coalesce(r.last, last_name), offer_id = coalesce(r.offer, offer_id),
          started_at = least(coalesce(public.import_day(r."start"), started_at), now()),
          current_period_end = v_end, cancel_at_period_end = v_end is not null
          where id = s.id;
      end if;
      v_id := s.id;
      v_known := v_known + 1;
    end if;
    -- Adresse : seulement s'il n'y en a pas encore, l'équipe a pu la corriger. Non vérifiée, comme une adresse à l'étranger.
    if r.status <> 'ended' and char_length(btrim(r.line1)) between 1 and 100 and char_length(btrim(r.postcode)) between 1 and 12 and char_length(btrim(r.city)) between 1 and 60
      and coalesce(r.country, 'FR') ~ '^[A-Z]{2}$' and public.has_option(p_tenant, 'print') then
      insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, line2, postcode, city, country, status, reason)
        values (v_id, p_tenant, btrim(r.line1), left(nullif(btrim(r.line2), ''), 100), btrim(r.postcode), btrim(r.city), coalesce(r.country, 'FR'), 'unchecked', 'imported')
        on conflict (subscriber_id) do nothing;
    end if;
  end loop;
  update public.subscriber_imports set created = created + v_new, updated = updated + v_known where id = p_import;
  return jsonb_build_object('created', v_new, 'updated', v_known, 'kept', v_kept, 'refused', v_bad);
end;
$$;

alter table public.subscriber_addresses drop constraint subscriber_addresses_reason_check;
alter table public.subscriber_addresses add constraint subscriber_addresses_reason_check
  check (reason in ('number', 'postcode', 'city', 'street', 'foreign', 'unavailable', 'manual', 'returned', 'imported'));

-- Annule une reprise dans les 7 jours : retire les personnes qu'elle a ajoutées, sauf celles qui paient déjà par Klubo.
create function public.import_undo(p_tenant uuid, p_import uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform public.import_guard(p_tenant);
  perform 1 from public.subscriber_imports where id = p_import and tenant_id = p_tenant and created_at > now() - interval '7 days' for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  delete from public.subscribers where tenant_id = p_tenant and import_id = p_import;
  get diagnostics n = row_count;
  delete from public.subscriber_imports where id = p_import;
  perform public.log_action(p_tenant, 'import.undone', p_import::text);
  return n;
end;
$$;

-- Chaque matin : le dernier jour payé dans l'ancien outil est passé, l'accès se ferme.
create function public.end_imports() returns void language sql security definer set search_path = '' as $$
  update public.subscribers set status = 'cancelled'
    where import_id is not null and status <> 'cancelled' and (current_period_end at time zone 'Europe/Paris')::date < public.paris_today();
$$;

revoke all on function public.import_day(date), public.import_follow(), public.import_guard(uuid), public.import_check(uuid, text[]), public.import_start(uuid),
  public.import_rows(uuid, uuid, jsonb), public.import_undo(uuid, uuid), public.end_imports() from public, anon, authenticated;
grant execute on function public.import_check(uuid, text[]), public.import_start(uuid), public.import_rows(uuid, uuid, jsonb), public.import_undo(uuid, uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.end_imports() to service_role';
  end if;
end $$;
