-- Posté ou porté : l'offre dit ce qu'elle permet, l'adresse décide, et la fiche de l'abonné garde le dernier mot.
-- auto : porté si un porteur dessert l'adresse, sinon posté (ce que faisait Klubo jusqu'ici). post : toujours posté.
-- carrier : porté seulement ; hors secteur, l'abonné est mis de côté (raison « area ») au lieu de partir par la poste.
-- Sans l'option Portage, ce réglage est ignoré : tout est posté.
alter table public.offers add column print_by text not null default 'auto' check (print_by in ('auto', 'post', 'carrier'));
grant insert (print_by), update (print_by) on public.offers to authenticated;

-- Même fonction qu'avant, avec la raison « area »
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
      when o.print_by = 'carrier' and public.has_option(m.tenant_id, 'delivery')
        and not exists (select 1 from public.delivery_stops st where st.subscriber_id = s.id and (st.by_post or st.carrier_id is not null))
        and not exists (select 1 from public.carriers c where c.tenant_id = m.tenant_id and c.active and a.country = 'FR'
          and case when a.status = 'ok' then coalesce(a.std_postcode, a.postcode) else a.postcode end = any(c.postcodes)) then 'area'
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

-- Même fonction qu'avant : une offre toujours postée ne suit pas le code postal
create or replace function public.delivery_plan(p_tenant uuid)
returns table (subscriber_id uuid, carrier_id uuid, manual boolean, placed boolean, stop bigint, recipient text, line1 text, line2 text, postcode text, city text,
  country text, lon double precision, lat double precision, geo text)
language sql stable security definer set search_path = '' as $$
  with a as (
    select s.id, coalesce(a.recipient, s.org_name, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), s.email) as recipient, a.line2, a.country, o.print_by,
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
    left join lateral (select x.id from public.carriers x where a.print_by <> 'post' and x.tenant_id = p_tenant and x.active and a.country = 'FR' and a.postcode = any(x.postcodes) limit 1) z on true),
  p as (select c.*, case when c.position_carrier = c.carrier_id then c.position end as pos from c)
  select p.id, p.carrier_id, p.manual, p.pos is not null,
    row_number() over (partition by p.carrier_id order by p.pos nulls last, p.postcode, lower(regexp_replace(p.line1, '^\s*[0-9]+\s*((bis|ter|quater)\M)?[\s,]*', '', 'i')),
      substring(p.line1 from '^\s*([0-9]{1,8})')::integer nulls last, p.line1, p.id),
    p.recipient, p.line1, p.line2, p.postcode, p.city, p.country, p.lon, p.lat, p.geo
  from p;
$$;
