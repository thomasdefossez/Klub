-- Tableau de bord : totaux justes au-delà de 1 000 abonnés, et rien pour qui n'est pas de l'équipe.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000038a1','dina@d.fr'), ('00000000-0000-0000-0000-0000000038b1','elio@e.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000038a1');
select public.create_tenant('Dina Mag', 'media') as ta \gset
reset role;
select set_config('t.da', :'ta', false);

-- 1 200 actifs depuis janvier, 30 inscrits en mars (dont 10 suspendus), 20 résiliés le 5 mars, 5 résiliés le 5 février
insert into public.subscribers(tenant_id, email, status, started_at)
  select :'ta', 'a' || g || '@d.fr', 'active', '2026-01-10' from generate_series(1, 1200) g;
insert into public.subscribers(tenant_id, email, status, started_at)
  select :'ta', 'b' || g || '@d.fr', case when g <= 10 then 'paused' else 'active' end::public.subscriber_status, '2026-03-03' from generate_series(1, 30) g;
insert into public.subscribers(tenant_id, email, status, started_at, cancelled_at)
  select :'ta', 'c' || g || '@d.fr', 'cancelled', '2026-01-10', case when g <= 20 then '2026-03-05' else '2026-02-05' end::timestamptz from generate_series(1, 25) g;
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref, paid_at)
  select :'ta', id, 799, 'paid', 'test', 'dash-' || id, '2026-03-04' from public.subscribers where tenant_id = :'ta' and email like 'a%';
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref, paid_at)
  select :'ta', id, 5000, case when email = 'a1@d.fr' then 'failed' else 'paid' end::public.payment_status, 'test', 'dash2-' || id, case when email = 'a3@d.fr' then '2026-02-25' else '2026-02-04' end::timestamptz
  from public.subscribers where tenant_id = :'ta' and email in ('a1@d.fr', 'a2@d.fr', 'a3@d.fr');

create or replace function pg_temp.figures() returns jsonb language sql as $$
  select public.dashboard_figures(current_setting('t.da')::uuid, '2026-03-10', '2026-03-01', '2026-02-01', '2026-02-10', array['2026-01-01', '2026-02-28', '2026-03-10']::timestamptz[]) $$;
grant execute on function pg_temp.figures() to authenticated, anon;

-- D1. Un membre voit les vrais totaux
select pg_temp.as_user('00000000-0000-0000-0000-0000000038a1');
do $$ declare r jsonb := pg_temp.figures(); begin
  assert r = '{"active":1220,"active_prev":1220,"fresh":30,"fresh_prev":0,"churn":20,"churn_prev":5,"revenue":958800,"revenue_prev":5000,"curve":[0,1220,1230]}'::jsonb, r::text;
end $$;
reset role;

-- D2. Un autre média est refusé, l'API publique aussi
select pg_temp.as_user('00000000-0000-0000-0000-0000000038b1');
do $$ begin
  perform pg_temp.figures();
  raise exception 'accès d''un autre média à tort';
exception when insufficient_privilege then null; end $$;
reset role;
set role anon;
do $$ begin
  perform public.dashboard_figures(gen_random_uuid(), now(), now(), now(), now(), array[now()]);
  raise exception 'accès anonyme à tort';
exception when insufficient_privilege then null; end $$;
reset role;

delete from public.tenants where id = :'ta';
delete from auth.users where id in ('00000000-0000-0000-0000-0000000038a1', '00000000-0000-0000-0000-0000000038b1');
\echo 'dashboard: ok'
