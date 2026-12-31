-- Retenir un abonné : calendrier Stancer, pause, une fois par an, réabonnement pendant la pause, anonymisation, droits.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000006501','rt@m.fr'), ('00000000-0000-0000-0000-000000006502','rt2@m.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000006501');
select public.create_tenant('Retenir Mag', 'media') as tm \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000006502');
select public.create_tenant('Voisin Mag', 'media') as tx \gset
reset role;
select set_config('t.m', :'tm', false), set_config('t.x', :'tx', false);
create function pg_temp.t() returns uuid language sql as $$ select current_setting('t.m')::uuid $$;
create function pg_temp.sub(p_email text) returns uuid language plpgsql as $$
declare s uuid; begin
  insert into public.stancer_subscriptions(tenant_id, live, locale, period, price_cents, email, first_name, last_name) values (pg_temp.t(), false, 'fr', 'month', 900, p_email, 'Ana', 'Roy') returning id into s;
  insert into public.stancer_charges(tenant_id, subscription_id, kind, amount_cents, months, checkout, payment_id) values (pg_temp.t(), s, 'first', 900, 1, true, 'pi_r' || md5(s::text));
  perform public.stancer_settle(pg_temp.t(), id, payment_id, true, now(), '{"card":"card_1"}') from public.stancer_charges where subscription_id = s;
  return s;
end $$;
create function pg_temp.st(p_email text) returns text language sql as $$ select status::text from public.subscribers where tenant_id = pg_temp.t() and email = p_email $$;
create function pg_temp.paid(p_sub uuid) returns date language sql as $$ select paid_until from public.stancer_subscriptions where id = p_sub $$;
-- Le temps passe : la période payée est finie, la pause a commencé
create function pg_temp.begun(p_sub uuid) returns void language sql as $$
  update public.stancer_subscriptions set paid_until = public.paris_today() - 3 where id = p_sub;
  update public.subscriber_pauses set starts_at = now() - interval '3 days' where subscription_id = p_sub::text $$;

-- R1. Mois offert : échéance et accès reculent ensemble, puis le rythme repart de la nouvelle date
do $$ declare s uuid := pg_temp.sub('r1@m.fr'); d date := (pg_temp.paid(s) + interval '1 month')::date; c uuid; begin
  assert not public.stancer_stay(current_setting('t.x')::uuid, s, 'month', d), 'autre média';
  assert not public.stancer_stay(pg_temp.t(), s, 'month', pg_temp.paid(s)), 'pas en arrière';
  assert not public.stancer_stay(pg_temp.t(), s, 'month', d + 200), 'pas sans fin';
  assert public.stancer_stay(pg_temp.t(), s, 'month', d);
  assert (select paid_until = d and next_charge_on = d from public.stancer_subscriptions where id = s) and pg_temp.st('r1@m.fr') = 'active';
  update public.stancer_subscriptions set anchor_on = public.paris_today(), paid_until = public.paris_today(), next_charge_on = public.paris_today() where id = s;
  select id into c from public.stancer_due(s); update public.stancer_charges set payment_id = 'paym_r1' where id = c;
  assert not public.stancer_stay(pg_temp.t(), s, 'month', public.paris_today() + 30), 'échéance déjà partie';
  perform public.stancer_settle(pg_temp.t(), c, 'paym_r1', true, now());
  assert pg_temp.paid(s) = (public.paris_today() + interval '1 month')::date;
end $$;

-- R2. Pause : accès gardé jusqu'au bout du payé, coupé ensuite, aucun prélèvement, reprise seule
do $$ declare s uuid := pg_temp.sub('r2@m.fr'); d date := pg_temp.paid(s); begin
  assert public.stancer_stay(pg_temp.t(), s, 'pause', (d + interval '2 months')::date);
  assert pg_temp.paid(s) = d and pg_temp.st('r2@m.fr') = 'active', 'rien ne change avant la fin du payé';
  assert not public.stancer_stay(pg_temp.t(), s, 'month', (d + interval '1 month')::date), 'pas deux gestes';
  perform public.pauses_tick(); assert pg_temp.st('r2@m.fr') = 'active';
  perform pg_temp.begun(s); perform public.pauses_tick(); assert pg_temp.st('r2@m.fr') = 'paused', 'la pause commence';
  perform public.stancer_sync(subscriber_id) from public.stancer_subscriptions where id = s;
  assert pg_temp.st('r2@m.fr') = 'paused', 'une relecture ne rouvre pas l''accès';
  assert not exists (select 1 from public.stancer_due(s)), 'rien à payer pendant la pause';
  update public.subscriber_pauses set ends_at = now() where subscription_id = s::text;
  perform public.pauses_tick();
  assert pg_temp.st('r2@m.fr') = 'active' and not exists (select 1 from public.subscriber_pauses where subscription_id = s::text), 'reprise';
end $$;

-- R3. Revenir sur sa pause avant qu'elle commence : l'échéance d'origine revient. Pendant : on repart d'aujourd'hui
do $$ declare s uuid := pg_temp.sub('r3@m.fr'); d date := pg_temp.paid(s); begin
  perform public.stancer_stay(pg_temp.t(), s, 'pause', (d + interval '3 months')::date);
  assert public.stancer_unpause(current_setting('t.x')::uuid, s, false) is null, 'autre média';
  assert public.stancer_unpause(pg_temp.t(), s, false) = 'active';
  assert (select paid_until = d and next_charge_on = d from public.stancer_subscriptions where id = s);
  assert public.stancer_unpause(pg_temp.t(), s, false) is null, 'plus de pause';
  perform public.stancer_stay(pg_temp.t(), s, 'pause', (d + interval '3 months')::date); perform pg_temp.begun(s); perform public.pauses_tick();
  assert public.stancer_unpause(pg_temp.t(), s, false) = 'active' and pg_temp.st('r3@m.fr') = 'active';
  assert (select next_charge_on = public.paris_today() from public.stancer_subscriptions where id = s);
end $$;

-- R4. Résilier pendant une pause : avant, accès jusqu'au bout du payé ; pendant, arrêt immédiat, sans rien prélever
do $$ declare s uuid := pg_temp.sub('r4@m.fr'); d date := pg_temp.paid(s); begin
  perform public.stancer_stay(pg_temp.t(), s, 'pause', (d + interval '1 month')::date);
  assert public.stancer_unpause(pg_temp.t(), s, true) = 'active' and public.stancer_set(pg_temp.t(), s, 'cancelled') = 'active';
  assert (select paid_until = d and cancel_at_end from public.stancer_subscriptions where id = s);
  s := pg_temp.sub('r4b@m.fr');
  perform public.stancer_stay(pg_temp.t(), s, 'pause', (d + interval '1 month')::date); perform pg_temp.begun(s); perform public.pauses_tick();
  assert public.stancer_unpause(pg_temp.t(), s, true) = 'ended' and pg_temp.st('r4b@m.fr') = 'cancelled';
  assert not exists (select 1 from public.stancer_due(s));
end $$;

-- R5. Réabonné pendant sa pause : l'accès rouvre, l'ancien abonnement est signalé pour être arrêté
do $$ declare s uuid := pg_temp.sub('r5@m.fr'); n uuid; begin
  perform public.stancer_stay(pg_temp.t(), s, 'pause', (pg_temp.paid(s) + interval '1 month')::date); perform pg_temp.begun(s); perform public.pauses_tick();
  update public.stancer_subscriptions set created_at = now() - interval '1 month' where id = s;
  n := pg_temp.sub('r5@m.fr');
  assert pg_temp.st('r5@m.fr') = 'active' and (select replaced from public.subscriber_pauses where subscription_id = s::text), 'payé : accès ouvert';
  perform public.pauses_tick(); assert pg_temp.st('r5@m.fr') = 'active';
  perform public.stancer_stop(s);
  assert pg_temp.st('r5@m.fr') = 'active' and (select stancer_subscription_id = n from public.subscribers where email = 'r5@m.fr' and tenant_id = pg_temp.t());
end $$;

-- R6. Stripe : le statut réécrit « actif » par le webhook reste « suspendu » pendant la pause ; un autre abonnement la remplace
do $$ declare u uuid; begin
  insert into public.subscribers(tenant_id, email, status, stripe_subscription_id) values (pg_temp.t(), 'r6@m.fr', 'active', 'sub_r6') returning id into u;
  insert into public.subscriber_pauses(subscriber_id, tenant_id, provider, subscription_id, starts_at, ends_at, locale) values (u, pg_temp.t(), 'stripe', 'sub_r6', now() - interval '1 day', now() + interval '1 month', 'fr');
  update public.subscribers set status = 'active', stripe_subscription_id = 'sub_r6' where id = u;
  assert pg_temp.st('r6@m.fr') = 'paused';
  update public.subscribers set status = 'active', stripe_subscription_id = 'sub_r6b' where id = u;
  assert pg_temp.st('r6@m.fr') = 'active' and (select replaced from public.subscriber_pauses where subscriber_id = u);
end $$;

-- R7. Pause et mois offert une fois par an ; une demande PayPal non confirmée ne compte pas ; anonymiser coupe le lien
do $$ declare u uuid; r uuid; begin
  insert into public.subscribers(tenant_id, email, status) values (pg_temp.t(), 'r7@m.fr', 'active') returning id into u;
  assert public.retention_claim(current_setting('t.x')::uuid, u, 'price', 'month') is null, 'autre média';
  r := public.retention_claim(pg_temp.t(), u, 'content', 'month'); assert r is not null;
  assert public.retention_claim(pg_temp.t(), u, 'content', 'month') is null, 'une fois par an';
  assert public.retention_claim(pg_temp.t(), u, 'time', 'pause') is not null, 'l''autre geste reste possible';
  update public.cancel_answers set at = now() - interval '13 months' where id = r;
  assert public.retention_claim(pg_temp.t(), u, 'content', 'month') is not null, 'un an plus tard';
  perform public.retention_claim(pg_temp.t(), u, 'price', 'cheaper', false); perform public.retention_claim(pg_temp.t(), u, 'price', 'cheaper', false);
  assert (select count(*) from public.cancel_answers where subscriber_id = u and not confirmed) = 1;
  assert public.anonymize_subscriber(pg_temp.t(), u, '00000000-0000-0000-0000-000000006501');
  assert not exists (select 1 from public.cancel_answers where subscriber_id = u) and exists (select 1 from public.cancel_answers where subscriber_id is null and tenant_id = pg_temp.t());
end $$;

-- R8. Droits : le média règle et lit chez lui, n'écrit ni réponse ni pause, et ne voit pas le voisin
insert into public.offers(tenant_id, kind, price_cents, active) values (:'tx', 'month', 400, true) returning id as ox \gset
select set_config('t.ox', :'ox', false);
select pg_temp.as_user('00000000-0000-0000-0000-000000006501');
do $$ begin
  insert into public.retention_settings(tenant_id, enabled) values (pg_temp.t(), true);
  begin update public.retention_settings set offer_id = current_setting('t.ox')::uuid; raise exception 'offre du voisin'; exception when foreign_key_violation then null; end;
  begin insert into public.retention_settings(tenant_id) values (current_setting('t.x')::uuid); raise exception 'réglage du voisin'; exception when insufficient_privilege then null; end;
  assert (select sum(n) from public.retention_results(pg_temp.t()) where outcome = 'month') = 1;
  begin insert into public.cancel_answers(tenant_id, outcome) values (pg_temp.t(), 'left'); raise exception 'réponse écrite'; exception when insufficient_privilege then null; end;
  begin delete from public.subscriber_pauses; raise exception 'pause effacée'; exception when insufficient_privilege then null; end;
  begin perform public.pauses_tick(); raise exception 'fonction ouverte'; exception when insufficient_privilege then null; end;
  begin perform public.stancer_stay(pg_temp.t(), gen_random_uuid(), 'month', current_date); raise exception 'fonction ouverte'; exception when insufficient_privilege then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000006502');
do $$ begin
  assert not exists (select 1 from public.cancel_answers) and not exists (select 1 from public.subscriber_pauses) and not exists (select 1 from public.retention_settings);
  assert not exists (select 1 from public.retention_results(current_setting('t.m')::uuid));
end $$;
reset role;
