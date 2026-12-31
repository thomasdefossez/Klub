-- Listes toutes prêtes de l'onglet Abonnés : à risque, paiement refusé, nouveaux.
-- security definer pour ne vérifier l'appartenance au compte qu'une fois (la RLS le ferait pour chaque visite) :
-- toute la requête est donc bornée à p_tenant et à is_member(p_tenant).
--
-- « À risque » : abonné actif sans signe de vie depuis plus de 30 jours. Le compteur part de la dernière visite, sinon du
-- début (ou de la reprise) de l'abonnement, et jamais d'avant la première visite enregistrée chez ce média :
-- sans paywall installé, ou juste après son installation, personne n'est signalé à tort. Ni les organisations (leurs lecteurs
-- ne sont pas suivis un par un), ni les formules papier (on peut lire le journal sans venir sur le site).
create function public.subscriber_lists(p_tenant uuid, p_month timestamptz)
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
    coalesce(s.status = 'active' and s.kind = 'individual' and o.print is not true and q.since < now() - interval '30 days', false),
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
revoke all on function public.subscriber_lists(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.subscriber_lists(uuid, timestamptz) to authenticated;

-- Nombre d'abonnés par liste.
create function public.subscriber_list_counts(p_tenant uuid, p_month timestamptz)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('all', count(*), 'risk', count(*) filter (where l.at_risk),
    'failed', count(*) filter (where l.failed), 'new', count(*) filter (where l.fresh))
  from public.subscriber_lists(p_tenant, p_month) l;
$$;
revoke all on function public.subscriber_list_counts(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.subscriber_list_counts(uuid, timestamptz) to authenticated;

create index subscriber_events_tenant_idx on public.subscriber_events(tenant_id, subscriber_id, at desc);
