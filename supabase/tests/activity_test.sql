-- Activité d'un abonné : isolation entre marques, écriture par le serveur seulement, dédoublonnage, vie de l'abonnement, purge.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a8','lea@l.fr'),
 ('00000000-0000-0000-0000-0000000000b8','marc@m.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a8');
select public.create_tenant('Lea Mag', 'media') as tl \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b8');
select public.create_tenant('Marc Mag', 'media') as tm \gset
reset role;
insert into public.subscribers(tenant_id, email, started_at) values (:'tl', 'r@r.fr', now() - interval '10 days') returning id as s \gset
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref) values (:'tl', :'s', 799, 'paid', 'test', 'act_1');
select set_config('t.s', :'s', false), set_config('t.tl', :'tl', false), set_config('t.tm', :'tm', false);

-- A1. Dédoublonnage à 30 minutes, mauvaise marque refusée, connexions toutes comptées
do $$
declare s uuid := current_setting('t.s')::uuid; tl uuid := current_setting('t.tl')::uuid;
begin
  perform public.record_subscriber_event(tl, s, 'article_view', '/a', 'google.com', now());
  perform public.record_subscriber_event(tl, s, 'article_view', '/a', null, now());
  perform public.record_subscriber_event(tl, s, 'article_view', '/a', null, now() - interval '2 hours');
  perform public.record_subscriber_event(tl, s, 'paywall_view', '/a', null, now());
  perform public.record_subscriber_event(tl, s, 'login', null, null, now());
  perform public.record_subscriber_event(tl, s, 'login', null, null, now());
  perform public.record_subscriber_event(current_setting('t.tm')::uuid, s, 'login', null, null, now());
  assert (select count(*) from public.subscriber_events where subscriber_id = s and type = 'article_view') = 2, 'dédoublonnage';
  assert (select count(*) from public.subscriber_events where subscriber_id = s and type = 'login') = 2, 'connexions';
  assert (select at < now() - interval '9 days' from public.subscriber_events where subscriber_id = s and type = 'subscribed'), 'abonnement daté du début';
end $$;

-- A2. Léa voit le fil et les chiffres, mais n'écrit rien
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a8');
do $$
declare s uuid := current_setting('t.s')::uuid; j jsonb := public.subscriber_activity_summary(current_setting('t.s')::uuid, now() - interval '30 days');
begin
  assert (select count(*) from public.subscriber_activity where subscriber_id = s) = 7, 'fil complet avec le paiement';
  assert j->'counts'->>'article_view' = '2' and j->'counts'->>'payment_paid' = '1', 'chiffres';
  assert j->'pages' = '[{"n": 3, "page": "/a"}]'::jsonb, 'pages';
  assert j->>'last_visit' is not null, 'dernière visite';
  begin
    insert into public.subscriber_events(tenant_id, subscriber_id, type) values (current_setting('t.tl')::uuid, s, 'login');
    raise exception 'insert autorisé';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.subscriber_events;
    raise exception 'delete autorisé';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_subscriber_event(current_setting('t.tl')::uuid, s, 'login', null, null, now());
    raise exception 'enregistrement autorisé';
  exception when insufficient_privilege then null; end;
  begin
    perform public.purge_subscriber_events();
    raise exception 'purge autorisée';
  exception when insufficient_privilege then null; end;
  -- changement de statut par l'équipe
  update public.subscribers set status = 'paused' where id = s;
  update public.subscribers set status = 'active' where id = s;
  update public.subscribers set status = 'cancelled' where id = s;
  update public.subscribers set note = 'x' where id = s;
end $$;
reset role;

-- A3. Marc et les anonymes ne voient rien
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b8');
do $$
declare j jsonb := public.subscriber_activity_summary(current_setting('t.s')::uuid, now() - interval '30 days');
begin
  assert (select count(*) from public.subscriber_activity) = 0, 'Marc ne voit pas le fil de Léa';
  assert j->'counts' = '{}'::jsonb and j->'pages' = '[]'::jsonb and j->>'last_visit' is null, 'Marc ne voit pas les chiffres';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.subscriber_activity; raise exception 'anon lit le fil';
  exception when insufficient_privilege then null; end;
  begin perform public.subscriber_activity_summary(current_setting('t.s')::uuid, now()); raise exception 'anon lit les chiffres';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- A4. Vie de l'abonnement, réabonnement Stripe, paiement non abouti, purge, plafond, suppression en cascade
do $$
declare s uuid := current_setting('t.s')::uuid; tl uuid := current_setting('t.tl')::uuid; x uuid;
begin
  assert (select array_agg(type order by id) from public.subscriber_events where subscriber_id = s and type in ('paused','reactivated','cancelled')) = array['paused','reactivated','cancelled'], 'statuts';
  update public.subscribers set status = 'active', stripe_subscription_id = 'sub_act_2' where id = s;
  assert (select count(*) from public.subscriber_events where subscriber_id = s and type = 'subscribed') = 2, 'réabonnement';
  insert into public.subscribers(tenant_id, email, status, stripe_subscription_id) values (tl, 'x@x.fr', 'cancelled', 'sub_act_3') returning id into x;
  assert (select count(*) from public.subscriber_events where subscriber_id = x) = 0, 'paiement en attente : rien';
  update public.subscribers set status = 'active' where id = x;
  assert (select array_agg(type) from public.subscriber_events where subscriber_id = x) = array['subscribed'], 'abonnement noté une fois payé';

  insert into public.subscriber_events(tenant_id, subscriber_id, type, page, at) values (tl, x, 'article_view', '/vieux', now() - interval '13 months');
  insert into public.subscriber_events(tenant_id, subscriber_id, type, at) values (tl, x, 'cancelled', now() - interval '13 months');
  assert public.purge_subscriber_events() = 1, 'purge de la navigation seulement';

  for i in 1..400 loop perform public.record_subscriber_event(tl, x, 'article_view', '/p' || i, null, now()); end loop;
  assert (select count(*) from public.subscriber_events where subscriber_id = x and at > now() - interval '1 day') = 300, 'plafond par jour';
  delete from public.subscribers where id = x;
  assert (select count(*) from public.subscriber_events where subscriber_id = x) = 0, 'cascade';
end $$;
select 'ALL ACTIVITY TESTS PASSED';

-- A5. E-mails, accord du lecteur, appareil
insert into public.subscribers(tenant_id, email) values (:'tl', 'plus@r.fr') returning id as p \gset
insert into public.subscriber_emails(tenant_id, subscriber_id, kind, ref) values (:'tl', :'p', 'welcome', 'a5_1') returning id as m1 \gset
insert into public.subscriber_emails(tenant_id, subscriber_id, kind, ref, to_payer) values (:'tl', :'p', 'payment_failed', 'a5_2', true);
select set_config('t.p', :'p', false), set_config('t.m1', :'m1', false);
do $$
declare p uuid := current_setting('t.p')::uuid; m uuid := current_setting('t.m1')::uuid; tl uuid := current_setting('t.tl')::uuid;
begin
  perform public.record_email_delivery(m, 'delivered', now());
  perform public.record_email_delivery(m, 'soft_bounced', now());
  assert (select delivery from public.subscriber_emails where id = m) = 'delivered', 'un état en retard ne fait pas reculer';
  perform public.record_email_delivery(m, 'spam', now());
  assert (select delivery from public.subscriber_emails where id = m) = 'spam', 'signalé après réception';
  perform public.set_subscriber_tracking(current_setting('t.tm')::uuid, p, true);
  assert (select tracking is null from public.subscribers where id = p), 'accord noté par une autre marque';
  perform public.set_subscriber_tracking(tl, p, true);
  perform public.record_subscriber_event(tl, p, 'paywall_view', '/a', 'linkedin.com', now(), 'mobile', 'Safari');
  perform public.record_subscriber_event(tl, p, 'paywall_click', '/a', 'linkedin.com', now(), 'mobile', 'Safari');
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a8');
do $$
declare p uuid := current_setting('t.p')::uuid; j jsonb := public.subscriber_activity_summary(current_setting('t.p')::uuid, now() - interval '30 days');
begin
  assert (select array_agg(mail) from public.subscriber_activity where subscriber_id = p and type like 'email_%') = array['welcome'], 'e-mail du payeur montré à tort';
  assert j->'counts'->>'paywall_click' = '1' and j->'counts'->>'email_spam' = '1', 'clic et e-mail comptés';
  assert j->'sources' = '[{"n": 1, "source": "linkedin.com"}]'::jsonb and j->'devices' = '[{"n": 1, "device": "mobile", "browser": "Safari"}]'::jsonb, 'origine et appareil';
  begin perform public.record_email_delivery(current_setting('t.m1')::uuid, 'spam', now()); raise exception 'remise ouverte aux membres';
  exception when insufficient_privilege then null; end;
  begin perform public.set_subscriber_tracking(current_setting('t.tl')::uuid, p, true); raise exception 'accord ouvert aux membres';
  exception when insufficient_privilege then null; end;
  begin update public.subscribers set tracking = true where id = p; raise exception 'accord modifiable par le média';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare p uuid := current_setting('t.p')::uuid;
begin
  perform public.anonymize_subscriber(current_setting('t.tl')::uuid, p, null);
  assert (select tracking is null and tracking_at is null from public.subscribers where id = p), 'accord gardé après anonymisation';
end $$;
select 'ACTIVITY PLUS PASSED';
