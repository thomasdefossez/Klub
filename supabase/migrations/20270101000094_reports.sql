-- Onglet Reporting : tous les chiffres sont calculés ici, pour un seul média. L'IA choisit quoi montrer et commente, elle ne calcule rien.
-- Ne rend que des totaux, jamais une personne.

-- Ce qu'un abonné payant rapporte par mois : prix annuel / 12, trimestriel / 3. Accès offerts et abonnés sans offre exclus.
-- Un abonné suspendu ne compte plus à partir de sa suspension (date lue dans le journal). Un paiement Stripe jamais abouti
-- arrive « résilié » dans la base : sans paiement encaissé et fini dans l'heure, il n'a jamais été abonné.
-- moves : arrivées et départs par mois (heure de Paris), offre, origine et type. Mois '' = avant la fenêtre : en cumulant, on
-- retrouve les abonnés et le revenu à la fin de chaque mois. Limite connue : le passé est valorisé au prix d'aujourd'hui.
create function public.report_data(p_tenant uuid, p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamp := date_trunc('month', p_now at time zone 'Europe/Paris') - interval '24 months';
  d30 timestamptz := p_now - interval '30 days';
  d60 timestamptz := p_now - interval '60 days';
begin
  if not public.is_member(p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (with base as materialized (
    select s.offer_id as offer, s.source, s.kind as client, s.started_at as a,
      coalesce(s.price_cents, o.price_cents)::numeric / case o.kind::text when 'year' then 12 when 'quarter' then 3 else 1 end as mrr,
      s.status = 'cancelled' as cancelled,
      s.status = 'active' and s.cancel_at_period_end and s.current_period_end between p_now and p_now + interval '30 days' as leaving,
      case s.status
        when 'cancelled' then greatest(s.started_at, s.cancelled_at)
        when 'paused' then greatest(s.started_at, coalesce((select max(e.at) from public.subscriber_events e where e.subscriber_id = s.id and e.type = 'paused'), p_now))
      end as z
    from public.subscribers s join public.offers o on o.id = s.offer_id
    where s.tenant_id = p_tenant and not s.free and s.started_at <= p_now and coalesce(s.price_cents, o.price_cents) > 0
      and not (s.status = 'cancelled' and s.cancelled_at < s.started_at + interval '1 hour'
        and not exists (select 1 from public.payments p where p.subscriber_id = s.id and p.status = 'paid'))
  ), steps as (
    select a as at, offer, source, client, 1 as n, 0 as c, 0 as p, mrr as up, 0::numeric as down from base
    union all
    select z, offer, source, client, 0, cancelled::int, (not cancelled)::int, 0, mrr from base where z <= p_now
  ), moves as (
    select case when at at time zone 'Europe/Paris' >= v_from then to_char(at at time zone 'Europe/Paris', 'YYYY-MM') else '' end as m, offer, source, client,
      sum(n) as n, sum(c) as c, sum(p) as p, round(sum(up), 2) as up, round(sum(down), 2) as down
    from steps group by 1, 2, 3, 4
  ), money as (
    select to_char(p.paid_at at time zone 'Europe/Paris', 'YYYY-MM') as m, s.offer_id as offer, s.source, s.kind as client,
      coalesce(sum(p.amount_cents) filter (where p.status = 'paid'), 0) as paid, count(*) filter (where p.status = 'failed') as failed
    from public.payments p join public.subscribers s on s.id = p.subscriber_id
    where p.tenant_id = p_tenant and p.status in ('paid', 'failed') and p.paid_at <= p_now and p.paid_at at time zone 'Europe/Paris' >= v_from
    group by 1, 2, 3, 4
  ), reasons as (
    select to_char(c.at at time zone 'Europe/Paris', 'YYYY-MM') as m, c.reason, count(*) as n from public.cancel_answers c
    where c.tenant_id = p_tenant and c.outcome = 'left' and c.confirmed and c.reason is not null and c.at <= p_now and c.at at time zone 'Europe/Paris' >= v_from
    group by 1, 2
  ), days as (
    select
      count(*) filter (where z is null or z > p_now) as subs, count(*) filter (where a <= d30 and (z is null or z > d30)) as subs30, count(*) filter (where a <= d60 and (z is null or z > d60)) as subs60,
      round(coalesce(sum(mrr) filter (where z is null or z > p_now), 0)) as mrr, round(coalesce(sum(mrr) filter (where a <= d30 and (z is null or z > d30)), 0)) as mrr30,
      count(*) filter (where a > d30) as fresh, count(*) filter (where a > d60 and a <= d30) as fresh30,
      count(*) filter (where cancelled and z > d30 and z <= p_now) as lost, count(*) filter (where cancelled and z > d60 and z <= d30) as lost30,
      count(*) filter (where leaving) as leaving, round(coalesce(sum(mrr) filter (where leaving), 0)) as leaving_mrr
    from base
  )
  select jsonb_build_object(
    'month', to_char(p_now at time zone 'Europe/Paris', 'YYYY-MM'),
    'days', (select to_jsonb(days) from days),
    'moves', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from moves x),
    'money', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from money x),
    'reasons', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from reasons x)));
end $$;

-- Cartes créées en posant une question. `spec` dit quels chiffres montrer (liste fermée, src/lib/report-rules.ts) : ils sont
-- recalculés à chaque visite. L'analyse, elle, date du jour où elle a été écrite. Écrites par le serveur, une fois vérifiées.
create table public.report_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  question text not null check (char_length(question) between 1 and 300),
  title text not null check (char_length(title) between 1 and 80),
  spec jsonb not null,
  analysis text check (char_length(analysis) <= 900),
  next_step text check (char_length(next_step) <= 300),
  locale text not null check (locale in ('en', 'fr', 'it', 'es', 'de')),
  analyzed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index report_cards_tenant_idx on public.report_cards(tenant_id, created_at desc);
alter table public.report_cards enable row level security;
revoke all on public.report_cards from public, anon, authenticated;
grant select, delete on public.report_cards to authenticated;
create policy report_cards_read on public.report_cards for select to authenticated using (public.is_member(tenant_id));
create policy report_cards_delete on public.report_cards for delete to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));

-- Analyses demandées par mois : 100 par média, 12 cartes gardées. Chaque demande coûte un appel à l'IA, même sans carte à la fin.
create table public.report_usage (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  month date not null,
  asked integer not null default 0,
  primary key (tenant_id, month)
);
alter table public.report_usage enable row level security;
revoke all on public.report_usage from public, anon, authenticated;

create function public.report_ask(p_tenant uuid, p_new boolean) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant and t.suspended_at is null) then return 'off'; end if;
  if p_new and (select count(*) from public.report_cards c where c.tenant_id = p_tenant) >= 12 then return 'full'; end if;
  insert into public.report_usage as u (tenant_id, month, asked) values (p_tenant, public.assistant_month(), 1)
    on conflict (tenant_id, month) do update set asked = u.asked + 1 where u.asked < 100;
  return case when found then 'ok' else 'quota' end;
end $$;

revoke all on function public.report_data(uuid, timestamptz), public.report_ask(uuid, boolean) from public, anon, authenticated;
grant execute on function public.report_data(uuid, timestamptz) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.report_cards to service_role';
    execute 'grant execute on function public.report_ask(uuid, boolean) to service_role';
  end if;
end $$;
