-- Activité d'un abonné, suite : clic sur le paywall, appareil, navigateur, réception des e-mails, accord du lecteur.

-- Accord du lecteur pour le suivi de sa navigation, transmis par le bandeau cookies du média (Klubo.consent).
-- null : jamais transmis ; false : refusé. Effacé avec le reste par anonymize_subscriber (colonnes hors de sa liste à garder).
alter table public.subscribers add column tracking boolean, add column tracking_at timestamptz;

create function public.set_subscriber_tracking(p_tenant uuid, p_subscriber uuid, p_on boolean)
returns void language sql security definer set search_path = '' as $$
  update public.subscribers set tracking = p_on, tracking_at = now()
  where id = p_subscriber and tenant_id = p_tenant and anonymized_at is null and tracking is distinct from p_on;
$$;
revoke all on function public.set_subscriber_tracking(uuid, uuid, boolean) from public, anon, authenticated;

alter table public.subscriber_events drop constraint subscriber_events_type_check;
alter table public.subscriber_events add constraint subscriber_events_type_check
  check (type in ('paywall_view', 'paywall_click', 'article_view', 'offer_view', 'checkout_start', 'login', 'subscribed', 'reactivated', 'paused', 'cancelled'));
-- Grandes familles seulement, jamais la signature complète du navigateur
alter table public.subscriber_events add column device text check (device in ('mobile', 'tablet', 'desktop')),
  add column browser text check (char_length(browser) <= 30);

-- Mêmes règles qu'avant ; les deux nouveaux paramètres sont facultatifs, le code déjà en ligne continue de marcher.
drop function public.record_subscriber_event(uuid, uuid, text, text, text, timestamptz);
create function public.record_subscriber_event(p_tenant uuid, p_subscriber uuid, p_type text, p_page text, p_source text, p_at timestamptz, p_device text default null, p_browser text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.subscribers s where s.id = p_subscriber and s.tenant_id = p_tenant) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_subscriber::text, 18));
  if p_type <> 'login' and exists (
    select 1 from public.subscriber_events e
    where e.subscriber_id = p_subscriber and e.type = p_type and e.page is not distinct from p_page
      and e.at between p_at - interval '30 minutes' and p_at + interval '30 minutes') then return; end if;
  if (select count(*) from public.subscriber_events e where e.subscriber_id = p_subscriber and e.at > now() - interval '1 day') >= 300 then return; end if;
  insert into public.subscriber_events(tenant_id, subscriber_id, type, page, source, at, device, browser)
    values (p_tenant, p_subscriber, p_type, p_page, p_source, p_at, p_device, p_browser);
end $$;
revoke all on function public.record_subscriber_event(uuid, uuid, text, text, text, timestamptz, text, text) from public, anon, authenticated;

create or replace function public.purge_subscriber_events() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  delete from public.subscriber_events
  where at < now() - interval '12 months' and type in ('paywall_view', 'paywall_click', 'article_view', 'offer_view', 'checkout_start', 'login');
  get diagnostics n = row_count;
  return n;
end $$;

-- E-mails : ce que Brevo dit de la remise. Ni l'adresse, ni le contenu, ni l'ouverture.
alter table public.subscriber_emails drop constraint subscriber_emails_kind_check;
alter table public.subscriber_emails add constraint subscriber_emails_kind_check
  check (kind in ('welcome', 'payment_failed', 'payment_reminder', 'ended', 'offered', 'cancel_confirmed', 'plan_changed'));
alter table public.subscriber_emails
  add column delivery text not null default 'sent' check (delivery in ('sent', 'soft_bounced', 'delivered', 'bounced', 'blocked', 'spam')),
  add column delivery_at timestamptz,
  add column to_payer boolean not null default false; -- parti chez le payeur : pas un e-mail reçu par l'abonné
create index subscriber_emails_sub_idx on public.subscriber_emails(subscriber_id, sent_at desc);

-- Les appels de Brevo peuvent arriver deux fois ou dans le désordre : l'état ne fait qu'avancer.
create function public.record_email_delivery(p_id uuid, p_delivery text, p_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  update public.subscriber_emails set delivery = p_delivery, delivery_at = p_at
  where id = p_id and array_position(array['sent', 'soft_bounced', 'delivered', 'blocked', 'bounced', 'spam'], p_delivery)
    > array_position(array['sent', 'soft_bounced', 'delivered', 'blocked', 'bounced', 'spam'], delivery);
$$;
revoke all on function public.record_email_delivery(uuid, text, timestamptz) from public, anon, authenticated;

create or replace view public.subscriber_activity with (security_invoker = true) as
  select 'e' || e.id as id, e.tenant_id, e.subscriber_id, e.type, e.page, e.source, null::integer as amount_cents, e.at, e.device, e.browser, null::text as mail
  from public.subscriber_events e
  union all
  select 'p' || p.id, p.tenant_id, p.subscriber_id, 'payment_' || p.status, null, null, p.amount_cents, p.paid_at, null, null, null
  from public.payments p where p.status <> 'pending'
  union all
  select 'm' || m.id, m.tenant_id, m.subscriber_id, 'email_' || m.delivery, null, null, null, m.sent_at, null, null, m.kind
  from public.subscriber_emails m where m.subscriber_id is not null and not m.to_payer;

create or replace function public.subscriber_activity_summary(p_subscriber uuid, p_since timestamptz)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with nav as (
    select e.page, e.source, e.device, e.browser, e.type from public.subscriber_events e
    where e.subscriber_id = p_subscriber and e.at >= p_since and e.type in ('article_view', 'paywall_view')
  )
  select jsonb_build_object(
    'counts', coalesce((select jsonb_object_agg(c.type, c.n) from (
      select a.type, count(*) as n from public.subscriber_activity a where a.subscriber_id = p_subscriber and a.at >= p_since group by a.type) c), '{}'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('page', g.page, 'n', g.n) order by g.n desc, g.page) from (
      select page, count(*) as n from nav where page is not null group by page order by n desc, page limit 6) g), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', g.source, 'n', g.n) order by g.n desc, g.source) from (
      select source, count(*) as n from nav where source is not null group by source order by n desc, source limit 50) g), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('device', g.device, 'browser', g.browser, 'n', g.n) order by g.n desc, g.device, g.browser) from (
      select device, browser, count(*) as n from nav where device is not null group by device, browser order by n desc, device, browser limit 5) g), '[]'::jsonb),
    'last_visit', (select max(e.at) from public.subscriber_events e where e.subscriber_id = p_subscriber and e.type in ('article_view', 'paywall_view', 'login'))
  );
$$;

-- « À risque » : seulement les lecteurs qui acceptent le suivi. Sans leurs visites, les autres seraient tous signalés à tort.
create or replace function public.subscriber_lists(p_tenant uuid, p_month timestamptz)
returns table (
  id uuid, kind text, org_name text, email text, first_name text, last_name text, status public.subscriber_status, started_at timestamptz, anonymized_at timestamptz,
  offer_kind text, last_visit timestamptz, quiet_since timestamptz, failed_at timestamptz, next_on date,
  at_risk boolean, failed boolean, fresh boolean
)
language sql stable security definer set search_path = '' as $$
  with tracking as (
    select min(e.at) as since from public.subscriber_events e
    where e.tenant_id = p_tenant and e.type in ('article_view', 'paywall_view', 'login')
  ), unpaid as (
    select r.subscriber_id, min(r.failed_at) as failed_at, min(r.next_on) as next_on
    from public.payment_reminders r where r.tenant_id = p_tenant and r.status = 'open' group by r.subscriber_id
  ), seen as (
    select e.subscriber_id,
      max(e.at) filter (where e.type in ('article_view', 'paywall_view', 'login')) as last_visit,
      max(e.at) as last_sign
    from public.subscriber_events e
    where e.tenant_id = p_tenant and e.type in ('article_view', 'paywall_view', 'login', 'subscribed', 'reactivated')
    group by e.subscriber_id
  )
  select s.id, s.kind, s.org_name, s.email, s.first_name, s.last_name, s.status, s.started_at, s.anonymized_at,
    o.kind::text, v.last_visit, q.since, u.failed_at, u.next_on,
    coalesce(s.tracking and s.status = 'active' and s.kind = 'individual' and o.print is not true and q.since < now() - interval '30 days', false),
    u.subscriber_id is not null and s.status <> 'cancelled',
    s.status <> 'cancelled' and s.started_at >= p_month
  from public.subscribers s
  cross join tracking t
  left join seen v on v.subscriber_id = s.id
  left join unpaid u on u.subscriber_id = s.id
  left join public.offers o on o.id = s.offer_id
  cross join lateral (select case when t.since is not null then greatest(t.since, s.started_at, v.last_sign) end as since) q
  where s.tenant_id = p_tenant and public.is_member(p_tenant);
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.set_subscriber_tracking(uuid, uuid, boolean) to service_role';
    execute 'grant execute on function public.record_subscriber_event(uuid, uuid, text, text, text, timestamptz, text, text) to service_role';
    execute 'grant execute on function public.record_email_delivery(uuid, text, timestamptz) to service_role';
  end if;
end $$;
