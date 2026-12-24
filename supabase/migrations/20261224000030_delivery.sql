-- Portage : option payante « delivery », qui s'ajoute à « Envois papier ». Chaque porteur a son secteur (des codes postaux) et son ordre de passage.
-- À la validation d'un envoi, chaque exemplaire part chez un porteur ou à la poste. Le relevé compte les exemplaires livrés, au tarif du jour de l'envoi.
-- Un exemplaire non livré n'est pas payé ; Klubo ne retient rien d'autre et ne fait pas la paie.
update public.klubo_options set position = 7 where key = 'onboarding';
insert into public.klubo_options(key, position, billing, available) values ('delivery', 6, 'month', true);

-- Le portage ne marche pas sans les envois : on ne le vend pas seul, et il s'arrête avec eux.
create function public.delivery_needs_print()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'DELETE' and new.option_key = 'delivery' then
    if new.ends_on is null and not exists (select 1 from public.klubo_options o where o.key = 'print' and o.available and (o.mode = 'incl'
      or exists (select 1 from public.tenant_options x where x.tenant_id = new.tenant_id and x.option_key = 'print' and x.ends_on is null))) then
      raise exception 'needs print' using errcode = 'P0001';
    end if;
  elsif coalesce(new.option_key, old.option_key) = 'print' and not exists (select 1 from public.klubo_options o where o.key = 'print' and o.mode = 'incl') then
    if tg_op = 'DELETE' then
      delete from public.tenant_options where tenant_id = old.tenant_id and option_key = 'delivery';
      delete from public.klubo_charges where tenant_id = old.tenant_id and option_key = 'delivery' and invoice_id is null;
    elsif new.ends_on is not null then
      update public.tenant_options set ends_on = new.ends_on where tenant_id = new.tenant_id and option_key = 'delivery' and (ends_on is null or ends_on > new.ends_on);
    end if;
  end if;
  return null;
end;
$$;
create trigger tenant_options_delivery after insert or update or delete on public.tenant_options
  for each row execute function public.delivery_needs_print();

create table public.carriers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  postcodes text[] not null default '{}' check (cardinality(postcodes) <= 60 and array_to_string(postcodes, ',', '?') ~ '^([0-9]{5}(,[0-9]{5})*)?$'),
  rate_mills integer not null default 0 check (rate_mills between 0 and 100000),  -- millièmes d'euro par exemplaire livré (0,185 € = 185)
  active boolean not null default true,                                           -- faux : parti, gardé pour ses relevés
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create index carriers_tenant_idx on public.carriers(tenant_id);

-- Un code postal n'a qu'un porteur : la répartition est sans surprise. Deux porteurs dans une même ville : on déplace les abonnés un à un.
create function public.carriers_one_per_postcode()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('carriers'), pg_catalog.hashtext(new.tenant_id::text));
  if new.active and exists (select 1 from public.carriers c where c.tenant_id = new.tenant_id and c.id <> new.id and c.active and c.postcodes && new.postcodes) then
    raise exception 'taken' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger carriers_postcodes before insert or update on public.carriers for each row execute function public.carriers_one_per_postcode();

-- Réglages d'un abonné. carrier_id ou by_post : choisi à la main, sinon le code postal décide.
-- position ne vaut que chez position_carrier : un abonné qui change de porteur repasse en fin de tournée.
create table public.delivery_stops (
  subscriber_id uuid primary key,
  tenant_id uuid not null,
  carrier_id uuid,
  by_post boolean not null default false,
  position integer,
  position_carrier uuid,
  -- Place sur la carte, donnée par l'IGN. geo : exact (au numéro), near (à la rue), none (introuvable), vide (pas encore cherchée)
  lon double precision check (lon between -180 and 180),
  lat double precision check (lat between -90 and 90),
  geo text check (geo in ('exact', 'near', 'none')),
  check ((lon is null) = (lat is null) and (lon is null) = (coalesce(geo, 'none') = 'none')),
  check (not (by_post and carrier_id is not null)),
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade,
  foreign key (carrier_id, tenant_id) references public.carriers(id, tenant_id) on delete cascade
);
create index delivery_stops_carrier_idx on public.delivery_stops(carrier_id) where carrier_id is not null;
create trigger delivery_stops_refuse_anonymized before insert or update on public.delivery_stops
  for each row execute function public.refuse_anonymized();

-- Déménagement : les réglages de l'ancienne adresse ne valent plus
create function public.delivery_moved()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.delivery_stops where subscriber_id = new.subscriber_id;
  return null;
end;
$$;
create trigger subscriber_addresses_moved after update on public.subscriber_addresses for each row
  when (old.line1 is distinct from new.line1 or old.postcode is distinct from new.postcode or old.city is distinct from new.city or old.country is distinct from new.country)
  execute function public.delivery_moved();

-- Même adresse, mais une autre version retenue après confirmation : la place sur la carte est à rechercher, le reste est gardé
create function public.delivery_unlocate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.delivery_stops set lon = null, lat = null, geo = null where subscriber_id = new.subscriber_id and geo is not null;
  return null;
end;
$$;
create trigger subscriber_addresses_unlocate after update on public.subscriber_addresses for each row
  when (old.status is distinct from new.status or old.std_line1 is distinct from new.std_line1 or old.std_postcode is distinct from new.std_postcode or old.std_city is distinct from new.std_city)
  execute function public.delivery_unlocate();

-- Point de départ des tournées, facultatif
create table public.delivery_depots (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  address text not null check (char_length(address) between 1 and 200),
  lon double precision not null check (lon between -180 and 180),
  lat double precision not null check (lat between -90 and 90)
);

-- La tournée d'un secteur pour un envoi. carrier_id : qui l'a faite, donc qui est payé (un remplaçant, parfois).
-- Sans donnée d'abonné : gardée après l'effacement des adresses, pour les relevés.
create table public.mailing_rounds (
  mailing_id uuid not null,
  tenant_id uuid not null,
  sector_id uuid not null,
  carrier_id uuid not null,
  rate_mills integer not null check (rate_mills >= 0),
  copies integer not null check (copies > 0),
  missed integer not null default 0 check (missed between 0 and copies),
  amount_cents integer not null generated always as (round((copies - missed) * rate_mills / 10.0)::integer) stored,
  primary key (mailing_id, sector_id),
  foreign key (mailing_id, tenant_id) references public.mailings(id, tenant_id) on delete cascade,
  foreign key (sector_id, tenant_id) references public.carriers(id, tenant_id),
  foreign key (carrier_id, tenant_id) references public.carriers(id, tenant_id)
);
create index mailing_rounds_carrier_idx on public.mailing_rounds(carrier_id);
create index mailing_rounds_sector_idx on public.mailing_rounds(sector_id);

-- Relevé validé : ce mois ne bouge plus pour ce porteur.
create table public.carrier_statements (
  carrier_id uuid not null,
  tenant_id uuid not null,
  month date not null check (extract(day from month) = 1),
  closed_at timestamptz not null default now(),
  primary key (carrier_id, month),
  foreign key (carrier_id, tenant_id) references public.carriers(id, tenant_id) on delete cascade
);

-- sector_id vide = par la poste
alter table public.mailing_lines add column sector_id uuid, add column stop integer, add column missed_at timestamptz;
alter table public.mailing_lines add constraint mailing_lines_round_fk foreign key (mailing_id, sector_id) references public.mailing_rounds(mailing_id, sector_id) on delete cascade deferrable initially deferred;
alter table public.mailing_lines add constraint mailing_lines_missed_check check (missed_at is null or sector_id is not null);
create index mailing_lines_round_idx on public.mailing_lines(mailing_id, sector_id, stop) where sector_id is not null;

alter table public.carriers enable row level security;
alter table public.delivery_stops enable row level security;
alter table public.delivery_depots enable row level security;
alter table public.mailing_rounds enable row level security;
alter table public.carrier_statements enable row level security;
revoke all on public.carriers, public.delivery_stops, public.delivery_depots, public.mailing_rounds, public.carrier_statements from public, anon, authenticated;
grant select, insert (tenant_id, name, postcodes, rate_mills), update (name, postcodes, rate_mills) on public.carriers to authenticated;
grant select on public.delivery_stops, public.mailing_rounds, public.carrier_statements to authenticated;
grant select, insert, update, delete on public.delivery_depots to authenticated;

-- Tarifs et relevés : jamais pour un membre en lecture seule
create function public.can_deliver(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role(p_tenant, array['owner','admin','manager']::public.member_role[]) and public.has_option(p_tenant, 'print') and public.has_option(p_tenant, 'delivery');
$$;
create policy carriers_read on public.carriers for select to authenticated using (public.can_deliver(tenant_id));
create policy carriers_insert on public.carriers for insert to authenticated with check (public.can_deliver(tenant_id));
create policy carriers_update on public.carriers for update to authenticated using (active and public.can_deliver(tenant_id)) with check (public.can_deliver(tenant_id));
create policy delivery_stops_read on public.delivery_stops for select to authenticated using (public.can_deliver(tenant_id));
create policy delivery_depots_all on public.delivery_depots for all to authenticated using (public.can_deliver(tenant_id)) with check (public.can_deliver(tenant_id));
create policy mailing_rounds_read on public.mailing_rounds for select to authenticated using (public.can_deliver(tenant_id));
create policy carrier_statements_read on public.carrier_statements for select to authenticated using (public.can_deliver(tenant_id));

-- Qui porte quoi, et dans quel ordre. Sans ordre choisi : par rue puis par numéro, en fin de tournée. Interne : ne vérifie pas les droits.
create function public.delivery_plan(p_tenant uuid)
returns table (subscriber_id uuid, carrier_id uuid, manual boolean, placed boolean, stop bigint, recipient text, line1 text, line2 text, postcode text, city text,
  country text, lon double precision, lat double precision, geo text)
language sql stable security definer set search_path = '' as $$
  with a as (
    select s.id, coalesce(a.recipient, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), s.email) as recipient, a.line2, a.country,
      case when a.status = 'ok' then coalesce(a.std_line1, a.line1) else a.line1 end as line1,
      case when a.status = 'ok' then coalesce(a.std_postcode, a.postcode) else a.postcode end as postcode,
      case when a.status = 'ok' then coalesce(a.std_city, a.city) else a.city end as city
    from public.subscribers s
    join public.offers o on o.id = s.offer_id and o.print
    join public.subscriber_addresses a on a.subscriber_id = s.id
    where s.tenant_id = p_tenant and s.status = 'active' and s.anonymized_at is null),
  c as (
    select a.*, coalesce(st.by_post, false) or st.carrier_id is not null as manual,
      case when st.by_post then null else coalesce(st.carrier_id, z.id) end as carrier_id, st.position, st.position_carrier, st.lon, st.lat, st.geo
    from a left join public.delivery_stops st on st.subscriber_id = a.id
    left join lateral (select x.id from public.carriers x where x.tenant_id = p_tenant and x.active and a.country = 'FR' and a.postcode = any(x.postcodes) limit 1) z on true),
  p as (select c.*, case when c.position_carrier = c.carrier_id then c.position end as pos from c)
  select p.id, p.carrier_id, p.manual, p.pos is not null,
    row_number() over (partition by p.carrier_id order by p.pos nulls last, p.postcode, lower(regexp_replace(p.line1, '^\s*[0-9]+\s*((bis|ter|quater)\M)?[\s,]*', '', 'i')),
      substring(p.line1 from '^\s*([0-9]{1,8})')::integer nulls last, p.line1, p.id),
    p.recipient, p.line1, p.line2, p.postcode, p.city, p.country, p.lon, p.lat, p.geo
  from p;
$$;

-- La tournée habituelle d'un porteur
create function public.delivery_tour(p_carrier uuid)
returns table (subscriber_id uuid, placed boolean, stop bigint, recipient text, line1 text, line2 text, postcode text, city text)
language sql stable security definer set search_path = '' as $$
  select d.subscriber_id, d.placed, d.stop, d.recipient, d.line1, d.line2, d.postcode, d.city
  from public.carriers c cross join lateral public.delivery_plan(c.tenant_id) d
  where c.id = p_carrier and d.carrier_id = c.id and public.can_deliver(c.tenant_id) order by d.stop;
$$;

-- Qui sert cet abonné ? Aucune ligne : pas de papier ou pas d'adresse.
create function public.delivery_of(p_subscriber uuid)
returns table (carrier_id uuid, manual boolean)
language sql stable security definer set search_path = '' as $$
  select d.carrier_id, d.manual from public.subscribers s cross join lateral public.delivery_plan(s.tenant_id) d
  where s.id = p_subscriber and d.subscriber_id = s.id and public.can_deliver(s.tenant_id);
$$;

-- Choisit qui sert un abonné : auto (son code postal), post, carrier, ou keep (inchangé). p_stop : son rang dans la tournée, les autres se décalent.
create function public.delivery_place(p_subscriber uuid, p_how text, p_carrier uuid default null, p_stop integer default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  tid uuid;
  target uuid;
begin
  select s.tenant_id into tid from public.subscribers s where s.id = p_subscriber and s.anonymized_at is null;
  if tid is null or not public.can_deliver(tid) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_how is null or p_how not in ('auto', 'post', 'carrier', 'keep') or (p_how = 'carrier') <> (p_carrier is not null) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if p_how = 'carrier' and not exists (select 1 from public.carriers c where c.id = p_carrier and c.tenant_id = tid and c.active) then
    raise exception 'invalid' using errcode = 'P0001';
  end if;
  -- Deux changements d'ordre en même temps se suivent au lieu de se mélanger
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('delivery'), pg_catalog.hashtext(tid::text));
  insert into public.delivery_stops(subscriber_id, tenant_id, carrier_id, by_post) values (p_subscriber, tid, p_carrier, p_how = 'post')
  on conflict (subscriber_id) do update set carrier_id = excluded.carrier_id, by_post = excluded.by_post where p_how <> 'keep';
  if p_stop is null then return; end if;
  select d.carrier_id into target from public.delivery_plan(tid) d where d.subscriber_id = p_subscriber;
  if target is null then return; end if;
  insert into public.delivery_stops as st (subscriber_id, tenant_id, position, position_carrier)
    select x.subscriber_id, tid, row_number() over (order by x.n, x.other), target from (
      -- Le déplacé passe avant celui qui tenait déjà ce rang
      select d.subscriber_id, true as other, row_number() over (order by d.stop) as n from public.delivery_plan(tid) d where d.carrier_id = target and d.subscriber_id <> p_subscriber
      union all select p_subscriber, false, greatest(p_stop, 1)) x
  on conflict (subscriber_id) do update set position = excluded.position, position_carrier = excluded.position_carrier;
end;
$$;

-- Toutes les tournées, pour la carte. Les abonnés servis par la poste n'y sont pas.
create function public.delivery_map(p_tenant uuid)
returns table (subscriber_id uuid, carrier_id uuid, manual boolean, placed boolean, stop bigint, recipient text, line1 text, postcode text, city text, country text, lon double precision, lat double precision, geo text)
language sql stable security definer set search_path = '' as $$
  select d.subscriber_id, d.carrier_id, d.manual, d.placed, d.stop, d.recipient, d.line1, d.postcode, d.city, d.country, d.lon, d.lat, d.geo
  from public.delivery_plan(p_tenant) d where d.carrier_id is not null and public.can_deliver(p_tenant) order by d.carrier_id, d.stop;
$$;

-- Enregistre les places trouvées par l'IGN. Une adresse changée entre-temps est ignorée : elle sera cherchée au prochain passage.
create function public.delivery_locate(p_tenant uuid, p_points jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.can_deliver(p_tenant) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('delivery'), pg_catalog.hashtext(p_tenant::text));
  insert into public.delivery_stops as st (subscriber_id, tenant_id, lon, lat, geo)
    select d.subscriber_id, p_tenant, x.lon, x.lat, x.geo
    from jsonb_to_recordset(p_points) x(id uuid, line1 text, postcode text, city text, lon double precision, lat double precision, geo text)
    join public.delivery_plan(p_tenant) d on d.subscriber_id = x.id and d.line1 = x.line1 and d.postcode = x.postcode and d.city = x.city
    where d.carrier_id is not null
  on conflict (subscriber_id) do update set lon = excluded.lon, lat = excluded.lat, geo = excluded.geo;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Range toute une tournée d'un coup. Les abonnés absents de la liste passent à la fin, à placer.
create function public.delivery_order(p_carrier uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare tid uuid;
begin
  select c.tenant_id into tid from public.carriers c where c.id = p_carrier and c.active;
  if tid is null or not public.can_deliver(tid) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('delivery'), pg_catalog.hashtext(tid::text));
  update public.delivery_stops set position = null, position_carrier = null where tenant_id = tid and position_carrier = p_carrier;
  insert into public.delivery_stops as st (subscriber_id, tenant_id, position, position_carrier)
    select d.subscriber_id, tid, min(x.n), p_carrier from unnest(p_ids) with ordinality x(id, n)
    join public.delivery_plan(tid) d on d.subscriber_id = x.id and d.carrier_id = p_carrier group by d.subscriber_id
  on conflict (subscriber_id) do update set position = excluded.position, position_carrier = excluded.position_carrier;
  perform public.log_action(tid, 'delivery.order', p_carrier::text);
end;
$$;

-- Départ d'un porteur : effacé s'il n'a rien livré, sinon gardé pour ses relevés. Ses abonnés repassent au code postal, donc à la poste.
create function public.carrier_remove(p_carrier uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.carriers;
begin
  select * into c from public.carriers where id = p_carrier for update;
  if c.id is null or not public.can_deliver(c.tenant_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from public.mailing_rounds r where c.id in (r.sector_id, r.carrier_id)) then
    delete from public.delivery_stops where carrier_id = c.id;
    update public.carriers set active = false, postcodes = '{}' where id = c.id;
  else
    delete from public.carriers where id = c.id;
  end if;
  perform public.log_action(c.tenant_id, 'carrier.remove', c.id::text);
end;
$$;

-- Avant validation : combien par porteur, et par la poste (carrier_id vide)
create function public.mailing_split(p_mailing uuid)
returns table (carrier_id uuid, n bigint) language sql stable security definer set search_path = '' as $$
  select d.carrier_id, count(*) from public.mailings m cross join lateral public.mailing_candidates(m.id) k
  join public.delivery_plan(m.tenant_id) d on d.subscriber_id = k.subscriber_id
  where m.id = p_mailing and k.reason is null and public.can_deliver(m.tenant_id) group by d.carrier_id;
$$;

create function public.statement_closed(p_carrier uuid, p_day date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.carrier_statements s where s.carrier_id = p_carrier and s.month = date_trunc('month', p_day)::date);
$$;

-- Fige la liste (même fonction qu'avant), puis répartit entre les porteurs et la poste si le média a le portage.
create or replace function public.mailing_lock(p_mailing uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m public.mailings;
  n integer;
  total integer;
begin
  select * into m from public.mailings where id = p_mailing for update;
  if m.id is null or not public.has_role(m.tenant_id, array['owner','admin','manager']::public.member_role[]) or not public.has_option(m.tenant_id, 'print') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m.status = 'ready' then return m.copies; end if;
  -- Une seule lecture de la liste : ce qui est compté est exactement ce qui est figé
  with c as materialized (select * from public.mailing_candidates(p_mailing)),
  added as (
    insert into public.mailing_lines(mailing_id, tenant_id, subscriber_id, recipient, line1, line2, postcode, city, country)
    select p_mailing, m.tenant_id, c.subscriber_id, c.recipient, c.line1, c.line2, c.postcode, c.city, c.country from c where c.reason is null
    returning 1)
  select (select count(*) from added), (select count(*) from c) into n, total;
  if n = 0 then raise exception 'empty' using errcode = 'P0001'; end if;
  if public.has_option(m.tenant_id, 'delivery') then
    update public.mailing_lines l set sector_id = x.carrier_id, stop = x.stop
    from (select d.subscriber_id, d.carrier_id, row_number() over (partition by d.carrier_id order by d.stop) as stop
      from public.delivery_plan(m.tenant_id) d join public.mailing_lines k on k.mailing_id = p_mailing and k.subscriber_id = d.subscriber_id
      where d.carrier_id is not null) x
    where l.mailing_id = p_mailing and l.subscriber_id = x.subscriber_id;
    insert into public.mailing_rounds(mailing_id, tenant_id, sector_id, carrier_id, rate_mills, copies)
      select p_mailing, m.tenant_id, c.id, c.id, c.rate_mills, count(*) from public.mailing_lines l join public.carriers c on c.id = l.sector_id
      where l.mailing_id = p_mailing group by c.id;
    perform 1 from public.carriers c join public.mailing_rounds r on r.carrier_id = c.id where r.mailing_id = p_mailing for share of c;
    if exists (select 1 from public.mailing_rounds r where r.mailing_id = p_mailing and public.statement_closed(r.carrier_id, m.ship_on)) then
      raise exception 'closed' using errcode = 'P0001';
    end if;
  end if;
  update public.mailings set status = 'ready', copies = n, aside = total - n where id = p_mailing;
  perform public.log_action(m.tenant_id, 'mailing.lock', p_mailing::text);
  return n;
end;
$$;

-- Verrouille la tournée et son porteur, et refuse si le relevé est validé. Interne.
create function public.round_open(p_mailing uuid, p_sector uuid)
returns public.mailing_rounds language plpgsql security definer set search_path = '' as $$
declare r public.mailing_rounds;
begin
  select * into r from public.mailing_rounds where mailing_id = p_mailing and sector_id = p_sector for update;
  if r.mailing_id is null or not public.can_deliver(r.tenant_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.carriers where id = r.carrier_id for share;
  if public.statement_closed(r.carrier_id, (select ship_on from public.mailings where id = p_mailing)) then raise exception 'closed' using errcode = 'P0001'; end if;
  return r;
end;
$$;

-- Non livré : l'exemplaire sort du relevé. Annulable.
create function public.delivery_missed(p_line uuid, p_missed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.mailing_lines;
begin
  select * into l from public.mailing_lines where id = p_line;
  if l.sector_id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.round_open(l.mailing_id, l.sector_id);
  update public.mailing_lines set missed_at = case when p_missed then now() end where id = p_line and (missed_at is null) = p_missed;
  if not found then return; end if;
  update public.mailing_rounds set missed = missed + case when p_missed then 1 else -1 end where mailing_id = l.mailing_id and sector_id = l.sector_id;
  perform public.log_action(l.tenant_id, case when p_missed then 'delivery.missed' else 'delivery.missed_undo' end, l.subscriber_id::text);
end;
$$;

-- Remplacement : la tournée est comptée à celui qui l'a faite, à son tarif.
create function public.round_carrier(p_mailing uuid, p_sector uuid, p_carrier uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.mailing_rounds;
  c public.carriers;
begin
  r := public.round_open(p_mailing, p_sector);
  if r.carrier_id = p_carrier then return; end if;
  select * into c from public.carriers where id = p_carrier and tenant_id = r.tenant_id and (active or id = p_sector) for share;
  if c.id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.statement_closed(c.id, (select ship_on from public.mailings where id = p_mailing)) then raise exception 'closed' using errcode = 'P0001'; end if;
  update public.mailing_rounds set carrier_id = c.id, rate_mills = c.rate_mills where mailing_id = p_mailing and sector_id = p_sector;
  perform public.log_action(r.tenant_id, 'delivery.replace', p_mailing::text);
end;
$$;

-- Valide un mois terminé, ou le rouvre
create function public.statement_close(p_carrier uuid, p_month date, p_closed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.carriers;
begin
  select * into c from public.carriers where id = p_carrier for update;
  if c.id is null or not public.can_deliver(c.tenant_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_month <> date_trunc('month', p_month)::date or p_month >= date_trunc('month', public.paris_today())::date then raise exception 'not over' using errcode = 'P0001'; end if;
  if p_closed then
    insert into public.carrier_statements(carrier_id, tenant_id, month) values (c.id, c.tenant_id, p_month) on conflict do nothing;
  else
    delete from public.carrier_statements where carrier_id = c.id and month = p_month;
  end if;
  if found then perform public.log_action(c.tenant_id, case when p_closed then 'statement.close' else 'statement.reopen' end, c.id::text); end if;
end;
$$;

-- Totaux d'un mois, tous porteurs. Lue avec les droits de la personne (RLS).
create function public.delivery_totals(p_tenant uuid, p_month date)
returns table (carrier_id uuid, rounds bigint, copies bigint, missed bigint, amount_cents bigint, closed boolean)
language sql stable set search_path = '' as $$
  select r.carrier_id, count(*), sum(r.copies), sum(r.missed), sum(r.amount_cents),
    exists (select 1 from public.carrier_statements s where s.carrier_id = r.carrier_id and s.month = p_month)
  from public.mailing_rounds r join public.mailings m on m.id = r.mailing_id
  where r.tenant_id = p_tenant and m.ship_on >= p_month and m.ship_on < p_month + interval '1 month' group by r.carrier_id;
$$;

-- Numéro non reçu (même fonction qu'avant) : renvoyer un exemplaire porté le compte comme non livré, sauf relevé déjà validé.
create or replace function public.mailing_report_close(p_line uuid, p_resent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.mailing_lines;
begin
  select * into l from public.mailing_lines where id = p_line;
  -- Toujours la tournée avant l'exemplaire, comme delivery_missed : pas de blocage croisé
  perform 1 from public.mailing_rounds where mailing_id = l.mailing_id and sector_id = l.sector_id for update;
  select * into l from public.mailing_lines where id = p_line for update;
  if l.id is null or not public.has_role(l.tenant_id, array['owner','admin','manager']::public.member_role[]) or not public.has_option(l.tenant_id, 'print') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if l.reported_at is null or l.report_closed_at is not null then return; end if;
  update public.mailing_lines set report_closed_at = now(), resent = p_resent where id = p_line;
  if p_resent and l.missed_at is null and public.can_deliver(l.tenant_id) and exists (
    select 1 from public.mailing_rounds r join public.mailings m on m.id = r.mailing_id
    where r.mailing_id = l.mailing_id and r.sector_id = l.sector_id and not public.statement_closed(r.carrier_id, m.ship_on)) then
    perform public.delivery_missed(p_line, true);
  end if;
  perform public.log_action(l.tenant_id, case when p_resent then 'mailing.resend' else 'mailing.report_close' end, l.subscriber_id::text);
end;
$$;

-- Même fonction qu'avant ; un exemplaire porté se signale dès le jour même, un exemplaire posté après 7 jours.
create or replace function public.mailing_report(p_tenant uuid, p_subscriber uuid, p_line uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.mailing_lines l set reported_at = now() from public.mailings m
  where l.id = p_line and l.tenant_id = p_tenant and l.subscriber_id = p_subscriber and m.id = l.mailing_id
    and l.reported_at is null and l.returned_at is null and public.has_option(p_tenant, 'print')
    and public.paris_today() between m.ship_on + case when l.sector_id is null then 7 else 0 end and m.ship_on + 60;
  return found;
end;
$$;

-- Anonymiser un abonné efface aussi sa place dans la tournée (même fonction qu'avant, une ligne en plus)
create or replace function public.anonymize_subscriber(p_tenant uuid, p_subscriber uuid, p_actor uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  mail text;
  erased text;
begin
  select email into mail from public.subscribers
    where id = p_subscriber and tenant_id = p_tenant and anonymized_at is null for update;
  if not found then return false; end if;

  -- Tout est effacé sauf cette liste : une colonne ajoutée plus tard (adresse, téléphone…) est donc effacée d'office.
  select string_agg(format('%I = default', a.attname), ', ') into erased from pg_catalog.pg_attribute a
    where a.attrelid = 'public.subscribers'::regclass and a.attnum > 0 and not a.attisdropped
      and a.attname not in ('id', 'tenant_id', 'email', 'offer_id', 'status', 'started_at', 'created_at', 'cancelled_at', 'source', 'anonymized_at');
  execute 'update public.subscribers set ' || erased || ', email = $2, status = ''cancelled'', anonymized_at = now() where id = $1'
    using p_subscriber, 'anonyme-' || p_subscriber || '@anonyme.invalid';

  delete from public.reader_codes where tenant_id = p_tenant and lower(email) = lower(mail);
  delete from public.newsletter_signups where tenant_id = p_tenant and email = lower(mail);
  update public.payment_reminders set status = 'stopped', next_on = null, closed_at = now()
    where tenant_id = p_tenant and subscriber_id = p_subscriber and status = 'open';
  delete from public.subscriber_events where subscriber_id = p_subscriber;
  delete from public.subscriber_addresses where subscriber_id = p_subscriber;
  delete from public.assistant_conversations where subscriber_id = p_subscriber;
  delete from public.support_requests where subscriber_id = p_subscriber;
  delete from public.mailing_lines where subscriber_id = p_subscriber;
  delete from public.delivery_stops where subscriber_id = p_subscriber;

  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, p_actor, 'subscriber.anonymized', p_subscriber::text);
  return true;
end;
$$;

revoke all on function public.delivery_needs_print(), public.carriers_one_per_postcode(), public.delivery_moved(), public.delivery_unlocate(), public.delivery_map(uuid), public.delivery_locate(uuid, jsonb), public.delivery_order(uuid, uuid[]), public.can_deliver(uuid), public.delivery_plan(uuid),
  public.delivery_tour(uuid), public.delivery_of(uuid), public.delivery_place(uuid, text, uuid, integer), public.carrier_remove(uuid), public.mailing_split(uuid),
  public.statement_closed(uuid, date), public.round_open(uuid, uuid), public.delivery_missed(uuid, boolean), public.round_carrier(uuid, uuid, uuid),
  public.statement_close(uuid, date, boolean), public.delivery_totals(uuid, date) from public, anon, authenticated;
grant execute on function public.delivery_map(uuid), public.delivery_locate(uuid, jsonb), public.delivery_order(uuid, uuid[]), public.can_deliver(uuid), public.delivery_tour(uuid), public.delivery_of(uuid), public.delivery_place(uuid, text, uuid, integer),
  public.carrier_remove(uuid), public.mailing_split(uuid), public.delivery_missed(uuid, boolean), public.round_carrier(uuid, uuid, uuid),
  public.statement_close(uuid, date, boolean), public.delivery_totals(uuid, date) to authenticated;
