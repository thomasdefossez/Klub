-- Conseil du lundi : un e-mail par semaine au média, avec une seule action et ce qu'elle peut rapporter.
-- La base donne les faits (advice_facts), l'application choisit (src/lib/advice-rules.ts).

-- Chaque propriétaire ou admin coupe l'e-mail pour lui seul. Écrit par le serveur.
alter table public.memberships add column advice_email boolean not null default true;

-- Le conseil donné, une ligne par média et par semaine : elle empêche d'écrire deux fois et de répéter les mêmes abonnés.
-- Aucune donnée personnelle : des numéros d'abonnés seulement.
create table public.weekly_advice (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  week date not null check (extract(isodow from week) = 1), -- le lundi
  kind text not null check (kind in ('reminders', 'unpaid', 'cards', 'leaving', 'quiet')),
  amount_cents integer not null check (amount_cents > 0),
  subscriber_ids uuid[] not null check (cardinality(subscriber_ids) > 0),
  created_at timestamptz not null default now(),
  primary key (tenant_id, week)
);
alter table public.weekly_advice enable row level security;
revoke all on public.weekly_advice from public, anon, authenticated;
grant select on public.weekly_advice to authenticated;
create policy weekly_advice_read on public.weekly_advice for select to authenticated using (public.is_member(tenant_id));

-- Mêmes listes qu'avant, en deux morceaux : le calcul (réservé à la base, il ne vérifie personne) et la porte d'entrée des membres.
create function public.subscriber_lists_raw(p_tenant uuid, p_month timestamptz)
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
  where s.tenant_id = p_tenant;
$$;
revoke all on function public.subscriber_lists_raw(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.subscriber_lists(p_tenant uuid, p_month timestamptz)
returns table (
  id uuid, kind text, org_name text, email text, first_name text, last_name text, status public.subscriber_status, started_at timestamptz, anonymized_at timestamptz,
  offer_kind text, last_visit timestamptz, quiet_since timestamptz, failed_at timestamptz, next_on date,
  at_risk boolean, failed boolean, fresh boolean
)
language sql stable security definer set search_path = '' as $$
  select * from public.subscriber_lists_raw(p_tenant, p_month) where (select public.is_member(p_tenant));
$$;

-- Ce que la base sait d'utile au conseil, en une seule valeur (l'API ne rend que 1 000 lignes) :
--   reminders : relances coupées, paiement en attente ; unpaid : toutes les relances sont parties, toujours rien ;
--   leaving : résilié, accès jusqu'à une date des 30 prochains jours ; quiet : à risque, et renouvelé sous 30 jours ;
--   renewal : renouvelé sous 30 jours (l'application regarde si la carte tiendra jusque-là).
-- Montant : ce qui reste dû, sinon le dernier paiement encaissé, plafonné au prix actuel de l'offre. Sans paiement encaissé
-- (accès offert, abonné importé), l'abonné n'est pas compté. Les abonnés de démonstration (@example.com) non plus.
create function public.advice_facts(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with subs as (
    select s.id, s.status, s.cancel_at_period_end, s.current_period_end, s.stripe_subscription_id, s.stancer_subscription_id,
      s.current_period_end > now() and s.current_period_end <= now() + interval '30 days' as soon, case when p.amount_cents is not null then least(p.amount_cents, o.price_cents) end as cents
    from public.subscribers s
    left join public.offers o on o.id = s.offer_id
    left join lateral (select x.amount_cents from public.payments x where x.subscriber_id = s.id and x.status = 'paid' and x.amount_cents > 0 order by x.paid_at desc limit 1) p on true
    where s.tenant_id = p_tenant and s.anonymized_at is null and s.email not like '%@example.com'
  ), due as (
    -- Au-delà de 45 jours, l'abonnement est en général déjà terminé chez le prestataire
    select r.subscriber_id, sum(r.amount_cents) as cents, bool_and(r.next_on is null) as done
    from public.payment_reminders r where r.tenant_id = p_tenant and r.status = 'open' group by r.subscriber_id having max(r.failed_at) > now() - interval '45 days'
  ), facts as (
    select case when t.reminders_enabled then 'unpaid' else 'reminders' end as kind, s.id, d.cents, null::text as stripe, null::text as card, null::date as due
    from due d join subs s on s.id = d.subscriber_id join public.tenants t on t.id = p_tenant
    where s.status = 'active' and d.cents > 0 and (d.done or not t.reminders_enabled)
    union all
    select 'leaving', s.id, s.cents, null, null, null from subs s
    where s.status = 'active' and s.cancel_at_period_end and s.soon and s.cents > 0 and not exists (select 1 from due d where d.subscriber_id = s.id)
    union all
    select k.kind, s.id, s.cents, s.stripe_subscription_id, c.card_expires, (s.current_period_end at time zone 'Europe/Paris')::date
    from subs s
    left join public.stancer_subscriptions c on c.id = s.stancer_subscription_id
    left join public.subscriber_lists_raw(p_tenant, now()) l on l.id = s.id
    cross join lateral (select 'renewal' as kind union all select 'quiet' where l.at_risk) k
    where s.status = 'active' and not s.cancel_at_period_end and s.soon and s.cents > 0 and not exists (select 1 from due d where d.subscriber_id = s.id)
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(f)) order by f.kind, f.id), '[]'::jsonb) from facts f;
$$;
revoke all on function public.advice_facts(uuid) from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.weekly_advice to service_role';
    execute 'grant execute on function public.advice_facts(uuid) to service_role';
  end if;
end $$;
