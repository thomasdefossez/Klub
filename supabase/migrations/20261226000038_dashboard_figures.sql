-- Tableau de bord : les chiffres sont calculés par la base. L'API ne rend que 1 000 lignes par requête,
-- donc au-delà de 1 000 abonnés ou paiements les totaux calculés par l'application étaient faux.
-- L'appartenance au média est vérifiée une fois, à l'entrée (même règle que la RLS, qui la revérifierait à chaque ligne :
-- plus d'une seconde pour 20 000 abonnés). Ne rend que des totaux, jamais une personne.
create index if not exists payments_tenant_paid_idx on public.payments(tenant_id, paid_at desc);

create function public.dashboard_figures(p_tenant uuid, p_now timestamptz, p_month timestamptz, p_prev timestamptz, p_prev_same timestamptz, p_points timestamptz[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (with subs as materialized (
    select status, started_at, cancelled_at from public.subscribers where tenant_id = p_tenant
  ), figures as (
    select
      count(*) filter (where status = 'active') as active,
      -- actif à une date : déjà inscrit et pas encore résilié (un abonné suspendu compte)
      count(*) filter (where started_at <= p_prev_same and (cancelled_at is null or cancelled_at > p_prev_same)) as active_prev,
      count(*) filter (where started_at >= p_month and started_at < p_now) as fresh,
      count(*) filter (where started_at >= p_prev and started_at < p_prev_same) as fresh_prev,
      count(*) filter (where cancelled_at >= p_month and cancelled_at < p_now) as churn,
      count(*) filter (where cancelled_at >= p_prev and cancelled_at < p_prev_same) as churn_prev
    from subs
  ), money as (
    select
      coalesce(sum(amount_cents) filter (where paid_at >= p_month and paid_at < p_now), 0) as revenue,
      coalesce(sum(amount_cents) filter (where paid_at >= p_prev and paid_at < p_prev_same), 0) as revenue_prev
    from public.payments where tenant_id = p_tenant and status = 'paid' and paid_at >= p_prev
  )
  select to_jsonb(figures) || to_jsonb(money) || jsonb_build_object('curve', (
    select coalesce(jsonb_agg((select count(*) from subs where started_at <= x.at and (cancelled_at is null or cancelled_at > x.at)) order by x.n), '[]'::jsonb)
    from unnest(p_points[1:12]) with ordinality as x(at, n)
  )) from figures, money);
end $$;
revoke all on function public.dashboard_figures(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz[]) from public, anon;
grant execute on function public.dashboard_figures(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz[]) to authenticated;
