-- Une institution est un abonné, de type « organisation » : même liste, même fiche, même statut que les individuels.
-- Sa licence (table institutions) s'y rattache. Suspendre ou résilier l'abonné ferme l'accès de ses lecteurs ; il compte
-- pour un abonné actif, quel que soit leur nombre.
-- Remplace le fonctionnement de la migration 32, jamais ouvert à un média : aucune licence à reprendre.

do $$ begin
  if exists (select 1 from public.institutions) then raise exception 'licences existantes : à rattacher à la main avant cette migration'; end if;
end $$;

alter table public.subscribers
  add column kind text not null default 'individual' check (kind in ('individual', 'organization')),
  add column org_name text check (char_length(org_name) between 1 and 80),
  add constraint subscribers_kind_name check ((kind = 'organization') = (org_name is not null));

-- Le contact d'une organisation peut aussi s'abonner pour lui-même : l'e-mail est unique par type.
-- Un paiement ou une connexion ne vise jamais que la ligne « individual ».
alter table public.subscribers add constraint subscribers_tenant_email_kind_key unique (tenant_id, email, kind);
alter table public.subscribers drop constraint subscribers_tenant_id_email_key;
create index subscribers_organizations on public.subscribers(tenant_id) where kind = 'organization';

drop function public.institution_list(uuid), public.institution_save(uuid, uuid, text, text[], integer, date), public.institution_set(uuid, uuid, text), public.institution_live(uuid);

-- ===== Payeur et bénéficiaire =====
-- L'abonné est toujours celui qui lit ou reçoit le média. Le payeur est l'entité facturée : l'abonné lui-même (payer_id nul)
-- ou une autre, qui peut payer pour plusieurs abonnés. Accès et envois papier suivent l'abonné ; relances, le payeur.
create table public.payers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  email text not null check (char_length(email) <= 120 and email ~ '^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,24}$'),
  contact text check (char_length(contact) between 1 and 80),
  address text check (char_length(address) between 1 and 400), -- telle qu'elle doit figurer sur la facture
  tax_id text check (char_length(tax_id) between 1 and 40), -- SIRET ou numéro de TVA
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create index payers_tenant on public.payers(tenant_id, name);
alter table public.subscribers add column payer_id uuid,
  add constraint subscribers_payer_fk foreign key (payer_id, tenant_id) references public.payers(id, tenant_id) on delete set null (payer_id);
create index subscribers_payer on public.subscribers(payer_id) where payer_id is not null;

-- Coordonnées : réservées à ceux qui gèrent les abonnés, comme les adresses. Écriture par les fonctions seulement.
alter table public.payers enable row level security;
revoke all on public.payers from anon, authenticated;
grant select on public.payers to authenticated;
create policy payers_select on public.payers for select to authenticated using (public.has_role(tenant_id, array['owner', 'admin', 'manager']::public.member_role[]));

-- Un payeur qui ne paie plus pour personne est effacé : ses coordonnées n'ont plus de raison d'être gardées
create function public.payer_sweep(p_payer uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.payers p where p.id = p_payer and not exists (select 1 from public.subscribers s where s.payer_id = p.id);
$$;

-- Choisit le payeur d'un abonné. p_payer nul : l'abonné paie pour lui-même.
create function public.payer_choose(p_tenant uuid, p_subscriber uuid, p_payer uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old uuid;
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  select payer_id into v_old from public.subscribers where id = p_subscriber and tenant_id = p_tenant and anonymized_at is null for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if v_old is not distinct from p_payer then return; end if;
  update public.subscribers set payer_id = p_payer where id = p_subscriber; -- la clé étrangère refuse le payeur d'un autre média
  perform public.payer_sweep(v_old);
  perform public.log_action(p_tenant, 'subscriber.payer', p_subscriber::text);
end;
$$;

-- Crée un payeur pour cet abonné, ou modifie celui qu'il a déjà (p_payer) : le changement vaut pour tous ceux qu'il paie.
create function public.payer_save(p_tenant uuid, p_subscriber uuid, p_payer uuid, p_name text, p_email text, p_contact text, p_address text, p_tax_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_payer is null then
    insert into public.payers(tenant_id, name, email, contact, address, tax_id)
      values (p_tenant, btrim(p_name), lower(btrim(p_email)), nullif(btrim(p_contact), ''), nullif(btrim(p_address), ''), nullif(btrim(p_tax_id), '')) returning id into v_id;
    perform public.payer_choose(p_tenant, p_subscriber, v_id);
  else
    update public.payers set name = btrim(p_name), email = lower(btrim(p_email)), contact = nullif(btrim(p_contact), ''), address = nullif(btrim(p_address), ''), tax_id = nullif(btrim(p_tax_id), '')
      where id = p_payer and tenant_id = p_tenant and exists (select 1 from public.subscribers s where s.id = p_subscriber and s.payer_id = p_payer);
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    perform public.log_action(p_tenant, 'payer.updated', p_payer::text);
  end if;
end;
$$;

-- ===== Licence =====
-- Le nom et l'état viennent maintenant de l'abonné
alter table public.institutions drop column name, drop column cut_at,
  add column subscriber_id uuid not null unique,
  add foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade;

create function public.institution_list(p_tenant uuid, p_subscribers uuid[])
returns table (subscriber_id uuid, domains text[], seats integer, ends_on date, readers bigint, reads_30 bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.institution_guard(p_tenant, false);
  return query select i.subscriber_id,
      array(select d.domain from public.institution_domains d where d.institution_id = i.id order by d.domain),
      i.seats, i.ends_on,
      (select count(*) from public.institution_readers r where r.institution_id = i.id),
      (select coalesce(sum(x.n), 0)::bigint from public.institution_reads x where x.institution_id = i.id and x.day > public.paris_today() - 30)
    from public.institutions i where i.tenant_id = p_tenant and i.subscriber_id = any (p_subscribers);
end;
$$;

-- Une licence finie résilie l'organisation (purge_institutions) : lui redonner du temps la réactive.
-- Une organisation résiliée à la main, elle, le reste.
create function public.institution_until(p_subscriber uuid, p_ends_on date)
returns void language sql security definer set search_path = '' as $$
  update public.subscribers s set status = 'active' from public.institutions i
    where s.id = p_subscriber and i.subscriber_id = s.id and s.status = 'cancelled' and i.ends_on < public.paris_today() and p_ends_on >= public.paris_today();
  update public.institutions set ends_on = p_ends_on where subscriber_id = p_subscriber;
$$;

-- Crée (p_subscriber null) ou modifie une organisation et sa licence. p_offer : une formule papier, si elle reçoit aussi le journal. Les messages d'erreur sont lus par l'application.
create function public.institution_save(p_tenant uuid, p_subscriber uuid, p_name text, p_email text, p_first text, p_last text, p_domains text[], p_seats integer, p_ends_on date, p_offer uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_sub uuid;
  v_domains text[] := array(select distinct lower(btrim(d)) from unnest(p_domains) d);
begin
  perform public.institution_guard(p_tenant, true);
  if cardinality(v_domains) not between 1 and 20 then raise exception 'domains' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_domains) d where public.is_public_mail(d)) then raise exception 'public domain' using errcode = '22023'; end if;
  if p_ends_on is null or p_ends_on > public.paris_today() + 3660 then raise exception 'date' using errcode = '22023'; end if;
  if lower(btrim(p_email)) !~ '^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,24}$' then raise exception 'email' using errcode = '22023'; end if;
  begin
    if p_subscriber is null then
      if p_ends_on < public.paris_today() then raise exception 'date' using errcode = '22023'; end if;
      insert into public.subscribers(tenant_id, kind, org_name, email, first_name, last_name, offer_id)
        values (p_tenant, 'organization', btrim(p_name), lower(btrim(p_email)), nullif(btrim(p_first), ''), nullif(btrim(p_last), ''), p_offer) returning id into v_sub;
      insert into public.institutions(tenant_id, subscriber_id, seats, ends_on) values (p_tenant, v_sub, p_seats, p_ends_on) returning id into v_id;
    else
      update public.subscribers set org_name = btrim(p_name), email = lower(btrim(p_email)), first_name = nullif(btrim(p_first), ''), last_name = nullif(btrim(p_last), ''), offer_id = p_offer
        where id = p_subscriber and tenant_id = p_tenant and kind = 'organization' returning id into v_sub;
      update public.institutions set seats = p_seats where subscriber_id = v_sub returning id into v_id;
      if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
      perform public.institution_until(v_sub, p_ends_on);
      delete from public.institution_domains where institution_id = v_id and domain <> all (v_domains);
    end if;
  exception when unique_violation then raise exception 'email taken' using errcode = '22023';
  end;
  begin
    insert into public.institution_domains(tenant_id, domain, institution_id) select p_tenant, d, v_id from unnest(v_domains) d
      where not exists (select 1 from public.institution_domains x where x.institution_id = v_id and x.domain = d);
  exception when unique_violation then raise exception 'domain taken' using errcode = '22023';
  end;
  perform public.log_action(p_tenant, case when p_subscriber is null then 'organization.created' else 'organization.updated' end, v_sub::text);
  return v_sub;
end;
$$;

-- Un an de plus, dans les 60 derniers jours seulement : un double clic n'offre pas deux ans. Une licence déjà finie repart d'aujourd'hui.
create function public.institution_extend(p_tenant uuid, p_subscriber uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_end date;
begin
  perform public.institution_guard(p_tenant, true);
  select ends_on into v_end from public.institutions where subscriber_id = p_subscriber and tenant_id = p_tenant and ends_on <= public.paris_today() + 60 for update;
  if not found then return; end if;
  perform public.institution_until(p_subscriber, (greatest(v_end, public.paris_today()) + interval '1 year')::date);
  perform public.log_action(p_tenant, 'organization.extended', p_subscriber::text);
end;
$$;

-- Licences qui ouvrent l'accès aujourd'hui : l'organisation est un abonné actif
create function public.institution_live(p_tenant uuid)
returns setof public.institutions language sql stable security definer set search_path = '' as $$
  select i.* from public.institutions i join public.subscribers s on s.id = i.subscriber_id
  where i.tenant_id = p_tenant and s.status = 'active' and i.ends_on >= public.paris_today() and public.has_option(p_tenant, 'institutions');
$$;

create or replace function public.institution_access(p_tenant uuid, p_reader uuid, p_read boolean default false)
returns table (name text, open boolean) language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select i.id, s.org_name, exists (select 1 from public.institution_live(p_tenant) l where l.id = i.id) into v_id, name, open
    from public.institution_readers r join public.institutions i on i.id = r.institution_id join public.subscribers s on s.id = i.subscriber_id
    where r.id = p_reader and r.tenant_id = p_tenant;
  if not found then return; end if;
  if open and p_read then
    insert into public.institution_reads as x (institution_id, day, n) values (v_id, public.paris_today(), 1) on conflict (institution_id, day) do update set n = x.n + 1;
  end if;
  return next;
end;
$$;

-- Chaque jour : une licence finie résilie l'organisation, qui ne compte donc plus dans les abonnés actifs
create or replace function public.purge_institutions()
returns void language sql security definer set search_path = '' as $$
  update public.subscribers s set status = 'cancelled' from public.institutions i
    where i.subscriber_id = s.id and s.status <> 'cancelled' and i.ends_on < public.paris_today();
  delete from public.institution_readers where last_login_at < now() - interval '90 days';
  delete from public.institution_reads where day < public.paris_today() - 400;
$$;

-- Envois papier : une organisation est servie à son nom (mêmes fonctions qu'avant, « s.org_name » en plus)
create or replace function public.mailing_pool(p_mailing uuid)
returns table (subscriber_id uuid, email text, reason text, recipient text, line1 text, line2 text, postcode text, city text, country text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.email,
    case
      when s.cancel_at_period_end and (s.current_period_end at time zone 'Europe/Paris')::date < m.ship_on then 'ended'
      when p.status = 'failed' or exists (select 1 from public.payment_reminders r where r.subscriber_id = s.id and r.status = 'open') then 'unpaid'
      when m.ship_on between s.print_pause_from and s.print_pause_until then 'holiday'
      when a.subscriber_id is null or n.name is null then 'missing'
      when a.status in ('review', 'not_found') then 'address'
    end,
    n.name,
    case when a.status = 'ok' then coalesce(a.std_line1, a.line1) else a.line1 end,
    a.line2,
    case when a.status = 'ok' then coalesce(a.std_postcode, a.postcode) else a.postcode end,
    case when a.status = 'ok' then coalesce(a.std_city, a.city) else a.city end,
    a.country
  from public.mailings m
  join public.subscribers s on s.tenant_id = m.tenant_id and s.status = 'active' and s.anonymized_at is null
  join public.offers o on o.id = s.offer_id and o.print
  left join public.subscriber_addresses a on a.subscriber_id = s.id
  left join lateral (select x.status from public.payments x where x.subscriber_id = s.id order by x.paid_at desc limit 1) p on true
  cross join lateral (select coalesce(a.recipient, s.org_name, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '')) as name) n
  where m.id = p_mailing;
$$;

create or replace function public.delivery_plan(p_tenant uuid)
returns table (subscriber_id uuid, carrier_id uuid, manual boolean, placed boolean, stop bigint, recipient text, line1 text, line2 text, postcode text, city text,
  country text, lon double precision, lat double precision, geo text)
language sql stable security definer set search_path = '' as $$
  with a as (
    select s.id, coalesce(a.recipient, s.org_name, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), s.email) as recipient, a.line2, a.country,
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

-- Anonymiser efface aussi le payeur devenu inutile, et la licence d'une organisation (même fonction qu'avant)
create or replace function public.anonymize_subscriber(p_tenant uuid, p_subscriber uuid, p_actor uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  mail text;
  payer uuid;
  erased text;
begin
  select email, payer_id into mail, payer from public.subscribers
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
  perform public.payer_sweep(payer); -- son payeur, s'il ne paie pour personne d'autre
  delete from public.institutions where subscriber_id = p_subscriber;
  delete from public.institution_readers where tenant_id = p_tenant and email_hash = public.institution_email_hash(p_tenant, mail);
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

revoke all on function public.payer_sweep(uuid), public.payer_choose(uuid, uuid, uuid), public.payer_save(uuid, uuid, uuid, text, text, text, text, text), public.institution_list(uuid, uuid[]), public.institution_until(uuid, date), public.institution_save(uuid, uuid, text, text, text, text, text[], integer, date, uuid),
  public.institution_extend(uuid, uuid), public.institution_live(uuid) from public, anon, authenticated;
grant execute on function public.institution_list(uuid, uuid[]), public.institution_save(uuid, uuid, text, text, text, text, text[], integer, date, uuid), public.institution_extend(uuid, uuid),
  public.payer_choose(uuid, uuid, uuid), public.payer_save(uuid, uuid, uuid, text, text, text, text, text) to authenticated;
