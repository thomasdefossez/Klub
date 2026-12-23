-- Activité d'un abonné : paywall affiché, article lu, connexion, étapes du paiement, vie de l'abonnement.
-- Seuls les lecteurs identifiés (abonnés) sont concernés : aucun visiteur anonyme n'est enregistré.
create table public.subscriber_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid not null references public.subscribers(id) on delete cascade,
  type text not null check (type in ('paywall_view', 'article_view', 'offer_view', 'checkout_start', 'login', 'subscribed', 'reactivated', 'paused', 'cancelled')),
  page text check (char_length(page) <= 200 and page like '/%'),   -- chemin seul, sans paramètres
  source text check (char_length(source) <= 100),                  -- nom de domaine d'où vient le lecteur
  at timestamptz not null default now()
);
create index subscriber_events_sub_idx on public.subscriber_events(subscriber_id, at desc);
create index subscriber_events_at_idx on public.subscriber_events(at);
alter table public.subscriber_events enable row level security;
-- Lecture par les membres de la marque, écriture par le serveur uniquement.
create policy subscriber_events_read on public.subscriber_events for select to authenticated using (public.is_member(tenant_id));
revoke all on public.subscriber_events from public, anon, authenticated;
grant select on public.subscriber_events to authenticated;

-- Enregistre un événement. Même page rouverte dans les 30 minutes = une seule ligne ; 300 lignes par abonné et par jour au plus.
create function public.record_subscriber_event(p_tenant uuid, p_subscriber uuid, p_type text, p_page text, p_source text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.subscribers s where s.id = p_subscriber and s.tenant_id = p_tenant) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_subscriber::text, 18));
  if p_type <> 'login' and exists (
    select 1 from public.subscriber_events e
    where e.subscriber_id = p_subscriber and e.type = p_type and e.page is not distinct from p_page
      and e.at between p_at - interval '30 minutes' and p_at + interval '30 minutes') then return; end if;
  if (select count(*) from public.subscriber_events e where e.subscriber_id = p_subscriber and e.at > now() - interval '1 day') >= 300 then return; end if;
  insert into public.subscriber_events(tenant_id, subscriber_id, type, page, source, at) values (p_tenant, p_subscriber, p_type, p_page, p_source, p_at);
end $$;
revoke all on function public.record_subscriber_event(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;

-- Vie de l'abonnement : notée par la base, quelle que soit l'origine du changement (Stripe, équipe, import).
create function public.log_subscriber_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t text;
begin
  if tg_op = 'INSERT' then
    -- « résilié » dès l'arrivée = paiement Stripe pas encore abouti : l'abonnement sera noté quand il deviendra actif.
    if new.status = 'cancelled' then return null; end if;
    insert into public.subscriber_events(tenant_id, subscriber_id, type, at) values (new.tenant_id, new.id, 'subscribed', new.started_at);
    return null;
  end if;
  if new.status is not distinct from old.status then return null; end if;
  t := case
    when new.status <> 'active' then new.status::text
    when old.status = 'cancelled' and (
      new.stripe_subscription_id is distinct from old.stripe_subscription_id
      or not exists (select 1 from public.subscriber_events e where e.subscriber_id = new.id and e.type = 'subscribed')) then 'subscribed'
    else 'reactivated' end;
  insert into public.subscriber_events(tenant_id, subscriber_id, type) values (new.tenant_id, new.id, t);
  return null;
end $$;
revoke all on function public.log_subscriber_status() from public, anon, authenticated;
create trigger subscribers_log_status after insert or update of status on public.subscribers
  for each row execute function public.log_subscriber_status();

-- Reprise de l'historique connu
insert into public.subscriber_events(tenant_id, subscriber_id, type, at) select tenant_id, id, 'subscribed', started_at from public.subscribers;
insert into public.subscriber_events(tenant_id, subscriber_id, type, at) select tenant_id, id, 'cancelled', cancelled_at from public.subscribers where cancelled_at is not null;

-- Fil unique : événements + paiements. security_invoker : la RLS des deux tables s'applique à la personne connectée.
create view public.subscriber_activity with (security_invoker = true) as
  select 'e' || e.id as id, e.tenant_id, e.subscriber_id, e.type, e.page, e.source, null::integer as amount_cents, e.at
  from public.subscriber_events e
  union all
  select 'p' || p.id, p.tenant_id, p.subscriber_id, 'payment_' || p.status, null, null, p.amount_cents, p.paid_at
  from public.payments p where p.status <> 'pending';
revoke all on public.subscriber_activity from public, anon, authenticated;
grant select on public.subscriber_activity to authenticated;

-- Chiffres de la fiche : nombre par type et pages les plus vues sur la période, plus la dernière visite connue.
create function public.subscriber_activity_summary(p_subscriber uuid, p_since timestamptz)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'counts', coalesce((select jsonb_object_agg(c.type, c.n) from (
      select a.type, count(*) as n from public.subscriber_activity a where a.subscriber_id = p_subscriber and a.at >= p_since group by a.type) c), '{}'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('page', g.page, 'n', g.n) order by g.n desc, g.page) from (
      select e.page, count(*) as n from public.subscriber_events e
      where e.subscriber_id = p_subscriber and e.at >= p_since and e.page is not null and e.type in ('article_view', 'paywall_view')
      group by e.page order by n desc, e.page limit 6) g), '[]'::jsonb),
    'last_visit', (select max(e.at) from public.subscriber_events e where e.subscriber_id = p_subscriber and e.type in ('article_view', 'paywall_view', 'login'))
  );
$$;
revoke all on function public.subscriber_activity_summary(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.subscriber_activity_summary(uuid, timestamptz) to authenticated;

-- Navigation effacée après 12 mois (passage quotidien). Les dates d'abonnement et de résiliation restent.
create function public.purge_subscriber_events() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  delete from public.subscriber_events
  where at < now() - interval '12 months' and type in ('paywall_view', 'article_view', 'offer_view', 'checkout_start', 'login');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_subscriber_events() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.record_subscriber_event(uuid, uuid, text, text, text, timestamptz) to service_role';
    execute 'grant execute on function public.purge_subscriber_events() to service_role';
  end if;
end $$;
