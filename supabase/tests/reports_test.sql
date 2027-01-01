-- Reporting : totaux exacts, accès offerts et paiements jamais aboutis exclus, rien pour un autre média.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000094a1','rita@r.fr'), ('00000000-0000-0000-0000-0000000094b1','sami@s.fr'), ('00000000-0000-0000-0000-0000000094c1','vera@r.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000094a1');
select public.create_tenant('Rita Mag', 'media') as ta \gset
reset role;
select set_config('t.ra', :'ta', false);
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000094c1', 'viewer');
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 1000) returning id as om \gset
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'year', 12000) returning id as oy \gset

-- 10 mensuels et 5 annuels très anciens ; 4 mensuels en février dont 1 au vieux prix de 8 €
insert into public.subscribers(tenant_id, email, offer_id, started_at) select :'ta', 'a' || g || '@r.fr', :'om', '2023-01-10' from generate_series(1, 10) g;
insert into public.subscribers(tenant_id, email, offer_id, started_at) select :'ta', 'b' || g || '@r.fr', :'oy', '2023-01-10' from generate_series(1, 5) g;
insert into public.subscribers(tenant_id, email, offer_id, started_at, price_cents) select :'ta', 'c' || g || '@r.fr', :'om', '2026-02-20', case g when 1 then 800 end from generate_series(1, 4) g;
-- Résiliés : un ancien le 5 mars, un en 2023 ; suspendu le 2 mars ; résiliation en cours
insert into public.subscribers(tenant_id, email, offer_id, started_at, status, cancelled_at) values (:'ta', 'd1@r.fr', :'om', '2023-01-10', 'cancelled', '2026-03-05'), (:'ta', 'd2@r.fr', :'om', '2023-01-10', 'cancelled', '2023-05-05');
update public.subscribers set status = 'paused' where tenant_id = :'ta' and email = 'a1@r.fr';
update public.subscriber_events set at = '2026-03-02' where type = 'paused' and tenant_id = :'ta';
update public.subscribers set cancel_at_period_end = true, current_period_end = '2026-03-25' where tenant_id = :'ta' and email = 'b1@r.fr';
-- Ne comptent pas : accès offert, sans offre, paiement jamais abouti
insert into public.subscribers(tenant_id, email, started_at, free) values (:'ta', 'x1@r.fr', '2026-02-20', true), (:'ta', 'x2@r.fr', '2026-02-20', false);
insert into public.subscribers(tenant_id, email, offer_id, started_at, status, cancelled_at) values (:'ta', 'x3@r.fr', :'om', '2026-03-04 10:00', 'cancelled', '2026-03-04 10:01');
-- 28 février 23 h 30 UTC = mars à Paris
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref, paid_at)
  select :'ta', id, 1000, case email when 'a3@r.fr' then 'failed' else 'paid' end::public.payment_status, 'test', 'rep-' || id, '2026-02-28 23:30+00' from public.subscribers where tenant_id = :'ta' and email in ('a2@r.fr', 'a3@r.fr', 'a4@r.fr');
insert into public.cancel_answers(tenant_id, reason, outcome, at) values (:'ta', 'price', 'left', '2026-03-05'), (:'ta', 'price', 'pause', '2026-03-05');
insert into public.report_cards(tenant_id, question, title, spec, locale) values (:'ta', 'q', 't', '{}', 'fr');

-- R1. Chiffres exacts, même pour un membre en lecture seule
select pg_temp.as_user('00000000-0000-0000-0000-0000000094c1');
do $$ declare r jsonb := public.report_data(current_setting('t.ra')::uuid, '2026-03-10 12:00+00'); begin
  -- actifs : 9 anciens mensuels + 5 annuels + 4 de février = 18 ; revenu 9*10 + 5*10 + 38 = 178 €
  assert r->'days' = '{"subs":18,"subs30":16,"subs60":16,"mrr":17800,"mrr30":16000,"fresh":4,"fresh30":0,"lost":1,"lost30":0,"leaving":1,"leaving_mrr":1000}', (r->'days')::text;
  assert r->>'month' = '2026-03';
  assert (select sum((x->>'n')::int - (x->>'c')::int - (x->>'p')::int) from jsonb_array_elements(r->'moves') x) = 18, (r->'moves')::text;
  assert (select sum((x->>'up')::numeric - (x->>'down')::numeric) from jsonb_array_elements(r->'moves') x) = 17800, 'mrr cumulé';
  assert (select sum((x->>'c')::int) from jsonb_array_elements(r->'moves') x where x->>'m' = '2026-03') = 1, 'résiliés de mars';
  assert (select count(*) from jsonb_array_elements(r->'money') x) = 1 and r->'money'->0 @> '{"m":"2026-03","paid":2000,"failed":1}', (r->'money')::text;
  assert r->'reasons' = '[{"m":"2026-03","n":1,"reason":"price"}]', (r->'reasons')::text;
  assert (select count(*) from public.report_cards) = 1;
  delete from public.report_cards;
  assert (select count(*) from public.report_cards) = 1, 'un lecteur seul ne supprime pas';
end $$;
reset role;

-- R2. Un autre média ne lit ni les chiffres ni les cartes ; personne n'écrit une carte ni ne compte une demande par l'API
select pg_temp.as_user('00000000-0000-0000-0000-0000000094b1');
do $$ begin
  assert (select count(*) from public.report_cards) = 0;
  begin perform public.report_data(current_setting('t.ra')::uuid); raise exception 'à tort'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000094a1');
do $$ begin
  begin insert into public.report_cards(tenant_id, question, title, spec, locale) values (current_setting('t.ra')::uuid, 'q', 't', '{}', 'fr'); raise exception 'à tort'; exception when insufficient_privilege then null; end;
  begin update public.report_cards set analysis = 'x'; raise exception 'à tort'; exception when insufficient_privilege then null; end;
  begin perform public.report_ask(current_setting('t.ra')::uuid, true); raise exception 'à tort'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.report_usage; raise exception 'à tort'; exception when insufficient_privilege then null; end;
  delete from public.report_cards;
end $$;
reset role;
do $$ begin assert (select count(*) from public.report_cards) = 0, 'le propriétaire supprime'; end $$;

-- R3. Limites : 12 cartes, 100 demandes par mois, compte suspendu
do $$ declare t uuid := current_setting('t.ra')::uuid; begin
  assert public.report_ask(t, true) = 'ok';
  insert into public.report_cards(tenant_id, question, title, spec, locale) select t, 'q', 't', '{}', 'fr' from generate_series(1, 12);
  assert public.report_ask(t, true) = 'full' and public.report_ask(t, false) = 'ok';
  update public.report_usage set asked = 99 where tenant_id = t;
  assert public.report_ask(t, false) = 'ok' and public.report_ask(t, false) = 'quota';
  update public.tenants set suspended_at = now() where id = t;
  assert public.report_ask(t, false) = 'off';
end $$;

delete from public.tenants where id = :'ta';
delete from auth.users where id in ('00000000-0000-0000-0000-0000000094a1', '00000000-0000-0000-0000-0000000094b1', '00000000-0000-0000-0000-0000000094c1');
\echo 'reports: ok'
