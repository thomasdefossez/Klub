-- Abonnements payés par PayPal : activation, refus, résiliation, changement de formule, cohabitation avec Stripe, passage au réel, droits.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000004801','pa@p.fr'), ('00000000-0000-0000-0000-000000004802','li@p.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000004801');
select public.create_tenant('PayPal Mag', 'media') as tp \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000004802');
select public.create_tenant('Autre Pay', 'media') as ty \gset
reset role;
select set_config('t.p', :'tp', false), set_config('t.y', :'ty', false);
insert into public.offers(tenant_id, kind, name, price_cents, active) values (:'tp', 'month', 'PP mois', 900, true), (:'tp', 'year', 'PP an', 9000, true);

create function pg_temp.t() returns uuid language sql as $$ select current_setting('t.p')::uuid $$;
create function pg_temp.offer(k text) returns uuid language sql as $$ select id from public.offers where tenant_id = pg_temp.t() and name = 'PP ' || k $$;
create function pg_temp.start() returns uuid language sql as $$
  insert into public.paypal_subscriptions(tenant_id, offer_id, live, paypal_id, plan_id, locale, period, price_cents, journey)
    values (pg_temp.t(), pg_temp.offer('mois'), false, 'I-' || gen_random_uuid(), 'P-M', 'fr', 'month', 900, '{"klubo_page":"/a"}') returning id $$;
create function pg_temp.app(s uuid, st text, u timestamptz default null, pl text default 'P-M', em text default null) returns jsonb language sql as $$
  select public.paypal_apply(pg_temp.t(), s, st, u, pl, em, 'Ana', 'Roy') $$;
create function pg_temp.sub(em text) returns public.subscribers language sql as $$ select * from public.subscribers where tenant_id = pg_temp.t() and email = em $$;

-- P1. Rien tant que PayPal n'a pas confirmé ; un premier paiement refusé n'ouvre pas l'accès
do $$ declare s uuid := pg_temp.start(); r jsonb; begin
  assert pg_temp.app(s, 'pending', null, 'P-M', 'ana@p.fr') ->> 'result' = 'waiting';
  assert pg_temp.app(s, 'late', null, 'P-M', 'ana@p.fr') ->> 'result' = 'waiting';
  assert (pg_temp.sub('ana@p.fr')).id is null, 'pas encore abonné';
  r := pg_temp.app(s, 'active', now() + interval '1 month', 'P-M', 'ana@p.fr');
  assert r ->> 'result' = 'applied' and r ->> 'was' = 'pending' and r #>> '{journey,klubo_page}' = '/a', r::text;
  assert (pg_temp.sub('ana@p.fr')).status = 'active' and (pg_temp.sub('ana@p.fr')).price_cents = 900 and (pg_temp.sub('ana@p.fr')).paypal_subscription_id = s;
  -- rejoué : plus de parcours, plus d'arrivée
  r := pg_temp.app(s, 'active', now() + interval '1 month', 'P-M', 'ana@p.fr');
  assert r ->> 'was' = 'active' and r ->> 'journey' is null, r::text;
end $$;

-- P2. Refus : l'accès reste, même référence d'impayé jusqu'au bout ; abandon de PayPal : coupé ; réglé : rouvert
do $$ declare s uuid := (pg_temp.sub('ana@p.fr')).paypal_subscription_id; a jsonb; b jsonb; c jsonb; begin
  a := pg_temp.app(s, 'late');
  assert a ->> 'now' = 'late' and a ->> 'late' ~ '^[0-9a-f-]{36}:[0-9]{14}$', a::text;
  assert (pg_temp.sub('ana@p.fr')).status = 'active';
  b := pg_temp.app(s, 'unpaid');
  assert b ->> 'late' = a ->> 'late' and (pg_temp.sub('ana@p.fr')).status = 'cancelled', b::text;
  c := pg_temp.app(s, 'active', now() + interval '1 month');
  assert c ->> 'was' = 'unpaid' and c ->> 'late' = a ->> 'late' and (pg_temp.sub('ana@p.fr')).status = 'active', c::text;
end $$;

-- P3. Pause du média : l'accès s'arrête, puis reprend
do $$ declare s uuid := (pg_temp.sub('ana@p.fr')).paypal_subscription_id; begin
  update public.paypal_subscriptions set held = true where id = s;
  perform pg_temp.app(s, 'paused');
  assert (pg_temp.sub('ana@p.fr')).status = 'paused' and (select held from public.paypal_subscriptions where id = s);
  perform pg_temp.app(s, 'active', now() + interval '1 month');
  assert (pg_temp.sub('ana@p.fr')).status = 'active' and not (select held from public.paypal_subscriptions where id = s);
end $$;

-- P4. Changement de formule : accepté, il ne s'applique qu'à l'échéance suivante
do $$ declare s uuid := (pg_temp.sub('ana@p.fr')).paypal_subscription_id; u timestamptz := (select paid_until from public.paypal_subscriptions where id = s); begin
  update public.paypal_subscriptions set next_offer_id = pg_temp.offer('an'), next_plan_id = 'P-A', next_period = 'year', next_cents = 9000 where id = s;
  perform pg_temp.app(s, 'active', u, 'P-M');
  assert not (select next_ok from public.paypal_subscriptions where id = s), 'pas encore accepté';
  perform pg_temp.app(s, 'active', u, 'P-A');
  assert (select next_ok and price_cents = 900 from public.paypal_subscriptions where id = s), 'accepté, pas commencé';
  perform pg_temp.app(s, 'active', u + interval '1 year', 'P-A');
  assert (select price_cents = 9000 and period = 'year' and next_cents is null and not next_ok from public.paypal_subscriptions where id = s), 'commencé';
  assert (pg_temp.sub('ana@p.fr')).price_cents = 9000 and (pg_temp.sub('ana@p.fr')).offer_id = pg_temp.offer('an');
end $$;

-- P5. Résilié : l'accès va au bout de la période, une lecture en retard ne le rouvre pas
do $$ declare s uuid := (pg_temp.sub('ana@p.fr')).paypal_subscription_id; r jsonb; begin
  assert pg_temp.app(s, 'cancelled') ->> 'now' = 'ending';
  assert (pg_temp.sub('ana@p.fr')).status = 'active' and (pg_temp.sub('ana@p.fr')).cancel_at_period_end;
  assert pg_temp.app(s, 'active', now() + interval '9 years', 'P-A') ->> 'now' = 'ending';
  update public.paypal_subscriptions set paid_until = now() - interval '1 minute' where id = s;
  r := pg_temp.app(s, 'cancelled');
  assert r ->> 'now' = 'ended' and (pg_temp.sub('ana@p.fr')).status = 'cancelled' and not (pg_temp.sub('ana@p.fr')).cancel_at_period_end, r::text;
  assert pg_temp.app(s, 'active', now() + interval '1 year') ->> 'result' = 'none', 'fini pour de bon';
end $$;

-- P6. Réabonné avec la même adresse : même fiche, et l'activité note un nouvel abonnement
do $$ declare s uuid := pg_temp.start(); old uuid := (pg_temp.sub('ana@p.fr')).id; begin
  perform pg_temp.app(s, 'active', now() + interval '1 month', 'P-M', 'ana@p.fr');
  assert (pg_temp.sub('ana@p.fr')).id = old and (pg_temp.sub('ana@p.fr')).paypal_subscription_id = s;
  assert (select type from public.subscriber_events where subscriber_id = old order by at desc, id desc limit 1) = 'subscribed';
end $$;

-- P7. Demande abandonnée : effacée. Impayé puis résilié : fini tout de suite.
do $$ declare s uuid := pg_temp.start(); begin
  assert pg_temp.app(s, 'cancelled') ->> 'result' = 'dropped';
  assert not exists (select 1 from public.paypal_subscriptions where id = s);
  s := pg_temp.start();
  perform pg_temp.app(s, 'active', now() + interval '1 month', 'P-M', 'zoe@p.fr');
  perform pg_temp.app(s, 'late');
  assert pg_temp.app(s, 'cancelled') ->> 'now' = 'ended';
end $$;

-- P8. Un abonnement Stripe en cours n'est pas coupé par la fin de celui de PayPal
do $$ declare s uuid := pg_temp.start(); begin
  insert into public.subscribers(tenant_id, email, source, stripe_subscription_id) values (pg_temp.t(), 'duo@p.fr', 'checkout', 'sub_pp');
  perform pg_temp.app(s, 'active', now() + interval '1 month', 'P-M', 'duo@p.fr');
  assert (pg_temp.sub('duo@p.fr')).stripe_subscription_id = 'sub_pp';
  perform pg_temp.app(s, 'unpaid');
  perform pg_temp.app(s, 'cancelled');
  assert (pg_temp.sub('duo@p.fr')).status = 'active', 'Stripe continue';
end $$;

-- P9. Jamais depuis un autre média
do $$ declare s uuid := (pg_temp.sub('ana@p.fr')).paypal_subscription_id; begin
  assert public.paypal_apply(current_setting('t.y')::uuid, s, 'cancelled', null, null, null, null, null) ->> 'result' = 'none';
  assert (pg_temp.sub('ana@p.fr')).status = 'active';
end $$;

-- P10. Anonymiser coupe le lien avec PayPal
do $$ declare s uuid := pg_temp.start(); i uuid; begin
  perform pg_temp.app(s, 'active', now() + interval '1 month', 'P-M', 'efface@p.fr');
  i := (pg_temp.sub('efface@p.fr')).id;
  assert public.anonymize_subscriber(pg_temp.t(), i, '00000000-0000-0000-0000-000000004801');
  assert (select paypal_id is null and status = 'ended' and ended_at is not null from public.paypal_subscriptions where id = s);
end $$;

-- P11. Du test au réel : le fictif disparaît, le reste ne bouge pas, et il n'y a pas de retour
do $$ declare k text := repeat('A', 80); begin
  assert public.paypal_connect(pg_temp.t(), k, 'PROD-T', 'WH-T', false, 'x');
  insert into public.subscribers(tenant_id, email) values (pg_temp.t(), 'main@p.fr');
  insert into public.payments(tenant_id, subscriber_id, amount_cents, currency, status, provider, provider_ref, paid_at) values (pg_temp.t(), (pg_temp.sub('ana@p.fr')).id, 900, 'EUR', 'paid', 'paypal', 'SALE-1', now());
  assert public.paypal_connect(pg_temp.t(), k, 'PROD-L', 'WH-L', true, 'y');
  assert (pg_temp.sub('ana@p.fr')).status = 'cancelled' and (pg_temp.sub('ana@p.fr')).paypal_subscription_id is null;
  assert (pg_temp.sub('duo@p.fr')).status = 'active' and (pg_temp.sub('main@p.fr')).status = 'active';
  assert not exists (select 1 from public.paypal_subscriptions where tenant_id = pg_temp.t()) and not exists (select 1 from public.payments where tenant_id = pg_temp.t() and provider = 'paypal');
  assert not public.paypal_connect(pg_temp.t(), k, 'PROD-T', 'WH-T', false, 'z');
  assert (select live and secrets = 'y' from public.paypal_accounts where tenant_id = pg_temp.t());
end $$;

-- P12. Ni les clés ni les fonctions ne sont ouvertes au navigateur, même au propriétaire
select pg_temp.as_user('00000000-0000-0000-0000-000000004801');
do $$ declare q text; begin
  foreach q in array array['select 1 from public.paypal_accounts', 'select 1 from public.paypal_plans', 'select 1 from public.paypal_subscriptions',
    'select public.paypal_apply(null, null, ''active'', null, null, null, null, null)', 'select public.paypal_connect(null, '''', '''', '''', false, '''')', 'select public.paypal_sync(null)'] loop
    begin
      execute q;
      raise exception 'ouvert à tort : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
do $$ begin
  update public.subscribers set paypal_subscription_id = gen_random_uuid() where email = 'main@p.fr';
  if (select paypal_subscription_id from public.subscribers where email = 'main@p.fr') is not null then raise exception 'lien PayPal modifiable depuis le navigateur'; end if;
exception when insufficient_privilege then null; end $$;
reset role;
select 'paypal ok' as resultat;
