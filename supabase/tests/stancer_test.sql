-- Abonnements payés par Stancer : calendrier, une seule demande par période, refus, résiliation, contestation, passage au réel, droits.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000004901','st@m.fr'), ('00000000-0000-0000-0000-000000004902','st2@m.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000004901');
select public.create_tenant('Stancer Mag', 'media') as tm \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000004902');
select public.create_tenant('Autre Mag', 'media') as tx \gset
reset role;
select set_config('t.m', :'tm', false), set_config('t.x', :'tx', false);

create function pg_temp.t() returns uuid language sql as $$ select current_setting('t.m')::uuid $$;
-- Abonnement en attente + premier paiement déjà rattaché
create function pg_temp.start(p_email text, p_period text default 'month', p_cents int default 900, p_intro int default null, p_left int default 0) returns uuid language plpgsql as $$
declare s uuid; begin
  insert into public.stancer_subscriptions(tenant_id, live, customer_id, locale, period, price_cents, intro_cents, intro_left, email, first_name, last_name)
    values (pg_temp.t(), false, 'cst_' || md5(p_email), 'fr', p_period, p_cents, p_intro, p_left, p_email, 'Ana', 'Roy') returning id into s;
  insert into public.stancer_charges(tenant_id, subscription_id, kind, amount_cents, months, checkout, payment_id)
    values (pg_temp.t(), s, 'first', coalesce(p_intro, p_cents), public.stancer_months(p_period), true, 'pi_f' || md5(s::text));
  return s;
end $$;
create function pg_temp.pay(p_charge uuid, p_ok boolean) returns jsonb language sql as $$
  select public.stancer_settle(pg_temp.t(), p_charge, payment_id, p_ok, now(), '{"first":"true","card":"card_1","label":"visa","last4":"4242","expires":"12/2030"}') from public.stancer_charges where id = p_charge $$;
create function pg_temp.first(p_sub uuid, p_ok boolean default true) returns jsonb language sql as $$ select pg_temp.pay(id, p_ok) from public.stancer_charges where subscription_id = p_sub and kind = 'first' $$;
-- Le temps passe : la période payée finit aujourd'hui (ancre au jour même : reculer d'un mois perdrait le 31)
create function pg_temp.at_term(p_sub uuid) returns void language sql as $$
  update public.stancer_subscriptions set anchor_on = public.paris_today(), anchor_months = 0, paid_until = public.paris_today(), next_charge_on = public.paris_today() where id = p_sub $$;
create function pg_temp.ask(p_sub uuid, p_ref text) returns uuid language plpgsql as $$
declare c uuid; begin
  select id into c from public.stancer_due(p_sub);
  update public.stancer_charges set payment_id = p_ref where id = c;
  return c;
end $$;

-- M1. Premier paiement : l'abonné naît actif ; rejouer ne change rien ; un autre paiement ne compte pas
do $$ declare s uuid := pg_temp.start('m1@m.fr'); r jsonb; u public.subscribers; begin
  assert not exists (select 1 from public.subscribers where email = 'm1@m.fr'), 'rien avant le paiement';
  assert (select public.stancer_settle(pg_temp.t(), id, 'paym_pirate', true, now()) ->> 'result' from public.stancer_charges where subscription_id = s) = 'stale', 'paiement inconnu';
  assert (select public.stancer_settle(current_setting('t.x')::uuid, id, payment_id, true, now()) ->> 'result' from public.stancer_charges where subscription_id = s) = 'stale', 'autre média';
  r := pg_temp.first(s);
  assert r ->> 'result' = 'paid' and r ->> 'kind' = 'first';
  perform pg_temp.first(s);
  select * into u from public.subscribers where tenant_id = pg_temp.t() and email = 'm1@m.fr';
  assert u.status = 'active' and u.stancer_subscription_id = s and u.price_cents = 900, 'abonné actif';
  assert (select paid_until = (public.paris_today() + interval '1 month')::date and next_charge_on = paid_until and card_id = 'card_1' and last4 = '4242' from public.stancer_subscriptions where id = s), 'échéance dans un mois';
  assert (select count(*) from public.payments where subscriber_id = u.id) = 1, 'un seul paiement';
  assert not exists (select 1 from public.stancer_due(s)), 'rien à demander avant la date';
end $$;

-- M2. Page de paiement abandonnée : tout est effacé ; paiement pas encore rattaché : à redemander plus tard
do $$ declare s uuid := pg_temp.start('m2@m.fr'); c uuid; begin
  assert pg_temp.first(s, false) ->> 'result' = 'dropped';
  assert not exists (select 1 from public.stancer_subscriptions where id = s);
  s := pg_temp.start('m2@m.fr');
  update public.stancer_charges set payment_id = null where subscription_id = s returning id into c;
  assert public.stancer_settle(pg_temp.t(), c, 'pi_x', true, now()) ->> 'result' = 'early';
end $$;

-- M3. Échéance : demandée une seule fois, puis la période avance d'un mois
do $$ declare s uuid := (select id from public.stancer_subscriptions where email = 'm1@m.fr'); c uuid; begin
  perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m3');
  assert c is not null and not exists (select 1 from public.stancer_due(s)), 'jamais deux demandes en route';
  begin
    insert into public.stancer_charges(tenant_id, subscription_id, kind, amount_cents, months) values (pg_temp.t(), s, 'renewal', 900, 1);
    raise exception 'deuxième échéance acceptée';
  exception when unique_violation then null; end;
  assert pg_temp.pay(c, true) ->> 'result' = 'paid';
  assert (select next_charge_on > public.paris_today() + 27 and status = 'active' from public.stancer_subscriptions where id = s);
  assert not exists (select 1 from public.stancer_due(s));
end $$;

-- M4. Pris le 31 : février raccourci, puis retour au 31
do $$ declare s uuid := pg_temp.start('m4@m.fr'); begin
  perform public.stancer_settle(pg_temp.t(), id, payment_id, true, '2026-01-31T12:00:00Z') from public.stancer_charges where subscription_id = s;
  assert (select paid_until from public.stancer_subscriptions where id = s) = '2026-02-28';
  perform pg_temp.pay(pg_temp.ask(s, 'paym_m4'), true);
  assert (select paid_until from public.stancer_subscriptions where id = s) = '2026-03-31';
  perform public.stancer_stop(s);
end $$;

-- M5. Refus : l'accès reste, trois nouveaux essais, puis fin
do $$ declare s uuid := pg_temp.start('m5@m.fr'); c uuid; r jsonb; gap int; begin
  perform pg_temp.first(s); perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m51');
  foreach gap in array array[3, 4, 5] loop
    r := pg_temp.pay(c, false);
    assert r ->> 'result' = 'failed' and not (r ->> 'ended')::boolean;
    assert (select status = 'late' and next_charge_on = public.paris_today() + gap from public.stancer_subscriptions where id = s), 'essai suivant';
    assert (select status from public.subscribers where email = 'm5@m.fr') = 'active', 'accès gardé pendant les essais';
    assert not exists (select 1 from public.stancer_due(s)), 'pas avant la date';
    update public.stancer_subscriptions set next_charge_on = public.paris_today() where id = s;
    assert pg_temp.ask(s, 'paym_m5' || gap) = c, 'la même échéance';
  end loop;
  r := pg_temp.pay(c, false);
  assert (r ->> 'ended')::boolean, 'fini après le 4e refus';
  assert (select status from public.subscribers where email = 'm5@m.fr') = 'cancelled';
  assert (select count(*) from public.payments where provider_ref = c::text and status = 'failed') = 1;
end $$;

-- M6. Refus puis règlement : on repart de la même date
do $$ declare s uuid := pg_temp.start('m6@m.fr'); c uuid; begin
  perform pg_temp.first(s); perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m61'); perform pg_temp.pay(c, false);
  update public.stancer_charges set status = 'open', checkout = true, payment_id = 'paym_m62' where id = c;
  assert public.stancer_settle(pg_temp.t(), c, 'paym_m61', true, now()) ->> 'result' = 'stale', 'ancien essai ignoré';
  assert pg_temp.pay(c, true) ->> 'result' = 'paid';
  -- La date vient du premier paiement, il y a un mois : un 31, l'échéance suivante reste au 30
  assert (select status = 'active' and paid_until = ((public.paris_today() - interval '1 month')::date + interval '2 months')::date from public.stancer_subscriptions where id = s);
  assert (select status from public.payments where provider_ref = c::text) = 'paid';
end $$;

-- M7. Résilier : accès jusqu'au terme, aucun prélèvement, puis fin. Revenir dessus est possible avant
do $$ declare s uuid := pg_temp.start('m7@m.fr'); begin
  perform pg_temp.first(s);
  assert public.stancer_set(current_setting('t.x')::uuid, s, 'cancelled') is null, 'un autre média ne peut rien';
  assert public.stancer_set(pg_temp.t(), s, 'cancelled') = 'active';
  assert (select cancel_at_period_end and status = 'active' from public.subscribers where email = 'm7@m.fr');
  assert public.stancer_set(pg_temp.t(), s, 'active') = 'active';
  assert not (select cancel_at_period_end from public.subscribers where email = 'm7@m.fr');
  perform public.stancer_set(pg_temp.t(), s, 'cancelled'); perform pg_temp.at_term(s);
  assert not exists (select 1 from public.stancer_due(s)), 'résilié : rien n''est demandé';
  assert (select count(*) from public.stancer_finish(true)) = 0, 'mode réel : rien';
  assert (select count(*) from public.stancer_finish(false)) = 1;
  assert (select status from public.subscribers where email = 'm7@m.fr') = 'cancelled';
  assert public.stancer_set(pg_temp.t(), s, 'active') is null, 'fini : ne se rouvre pas';
end $$;

-- M8. Suspendre coupe tout ; réactiver après le terme recommence aujourd'hui, sans rattraper le passé
do $$ declare s uuid := pg_temp.start('m8@m.fr'); begin
  perform pg_temp.first(s);
  assert public.stancer_set(pg_temp.t(), s, 'paused') = 'paused';
  update public.stancer_subscriptions set paid_until = public.paris_today() - 90 where id = s;
  assert not exists (select 1 from public.stancer_due(s));
  assert public.stancer_set(pg_temp.t(), s, 'active') = 'active';
  perform pg_temp.pay(pg_temp.ask(s, 'paym_m8'), true);
  assert (select paid_until = (public.paris_today() + interval '1 month')::date from public.stancer_subscriptions where id = s), 'une seule période payée';
end $$;

-- M9. Prix de bienvenue : 1er mois payé 1 €, puis encore un mois à 1 €, puis le prix normal. Gratuit : passe sans demande
do $$ declare s uuid := pg_temp.start('m9@m.fr', 'month', 900, 100, 1); c uuid; begin
  perform pg_temp.first(s); perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m91'); assert (select amount_cents from public.stancer_charges where id = c) = 100; perform pg_temp.pay(c, true); perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m92'); assert (select amount_cents from public.stancer_charges where id = c) = 900;
  s := pg_temp.start('m9b@m.fr', 'month', 900, 0, 1);
  perform pg_temp.first(s); perform pg_temp.at_term(s);
  assert not exists (select 1 from public.stancer_due(s));
  assert (select paid_until > public.paris_today() and intro_left = 0 from public.stancer_subscriptions where id = s), 'mois gratuit';
  assert not exists (select 1 from public.payments p join public.subscribers u on u.id = p.subscriber_id where u.email = 'm9b@m.fr'), 'aucun paiement de 0 €';
end $$;

-- M10. Changement de formule : appliqué quand la nouvelle est payée, pas par une échéance déjà partie
do $$ declare s uuid := pg_temp.start('m10@m.fr'); c uuid; begin
  perform pg_temp.first(s); perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m101');
  update public.stancer_subscriptions set next_period = 'year', next_cents = 9000 where id = s;
  perform pg_temp.pay(c, true);
  assert (select period = 'month' and next_cents = 9000 from public.stancer_subscriptions where id = s), 'ancienne échéance : ancienne formule';
  perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m102'); assert (select amount_cents = 9000 and months = 12 from public.stancer_charges where id = c);
  perform pg_temp.pay(c, true);
  assert (select period = 'year' and price_cents = 9000 and next_cents is null and paid_until = ((public.paris_today() - interval '2 months')::date + interval '14 months')::date from public.stancer_subscriptions where id = s);
  assert (select price_cents from public.subscribers where email = 'm10@m.fr') = 9000;
end $$;

-- M11. Contesté à la banque : arrêt. Remboursé : seul l'historique change
do $$ declare s uuid := pg_temp.start('m11@m.fr'); r jsonb; begin
  perform pg_temp.first(s);
  select public.stancer_reverse(pg_temp.t(), id, payment_id, true) into r from public.stancer_charges where subscription_id = s;
  assert r is not null and (select status from public.subscribers where email = 'm11@m.fr') = 'cancelled';
  s := pg_temp.start('m11b@m.fr'); perform pg_temp.first(s);
  select public.stancer_reverse(pg_temp.t(), id, payment_id, false) into r from public.stancer_charges where subscription_id = s;
  assert r is null and (select status from public.subscribers where email = 'm11b@m.fr') = 'active';
  assert (select p.status from public.payments p join public.subscribers u on u.id = p.subscriber_id where u.email = 'm11b@m.fr') = 'refunded';
end $$;

-- M12. Abonné Stripe en cours : la fin de l'abonnement Stancer ne coupe pas l'accès
do $$ declare s uuid; begin
  insert into public.subscribers(tenant_id, email, status, stripe_subscription_id) values (pg_temp.t(), 'm12@m.fr', 'active', 'sub_m12');
  s := pg_temp.start('m12@m.fr'); perform pg_temp.first(s); perform public.stancer_stop(s);
  assert (select status = 'active' and stripe_subscription_id = 'sub_m12' from public.subscribers where email = 'm12@m.fr');
end $$;

-- M13. Anonymiser efface aussi chez Stancer côté Klubo
do $$ declare s uuid := pg_temp.start('m13@m.fr'); u uuid; begin
  u := (pg_temp.first(s) ->> 'subscriber')::uuid; perform pg_temp.start('m13@m.fr');
  assert public.anonymize_subscriber(pg_temp.t(), u, '00000000-0000-0000-0000-000000004901');
  assert (select status = 'ended' and customer_id is null and card_id is null and email is null and last_name is null and last4 is null and next_charge_on is null from public.stancer_subscriptions where id = s);
  assert not exists (select 1 from public.stancer_subscriptions where email = 'm13@m.fr');
end $$;

-- M14. PayPal et Stancer pour la même personne : la fin de l'un ne coupe pas l'autre, dans les deux sens
do $$ declare s uuid; u uuid; p uuid; begin
  s := pg_temp.start('m14@m.fr'); u := (pg_temp.first(s) ->> 'subscriber')::uuid;
  insert into public.paypal_subscriptions(tenant_id, subscriber_id, live, status, paypal_id, plan_id, locale, period, price_cents, paid_until)
    values (pg_temp.t(), u, false, 'active', 'I-M14', 'P-M14', 'fr', 'month', 900, now() + interval '1 month') returning id into p;
  perform public.paypal_sync(u);
  update public.paypal_subscriptions set status = 'ended', ended_at = now() where id = p; perform public.paypal_sync(u);
  assert (select status from public.subscribers where id = u) = 'active', 'Stancer continue';
  update public.paypal_subscriptions set status = 'active', ended_at = null where id = p; perform public.paypal_sync(u); perform public.stancer_stop(s);
  assert (select status from public.subscribers where id = u) = 'active', 'PayPal continue';
end $$;

-- M15. Carte changée : après un refus payé sur la page de Stancer, et seule (sans débit ni date décalée). Sans détail, l'ancienne reste
do $$ declare s uuid := pg_temp.start('m15@m.fr'); c uuid; d date; begin
  perform pg_temp.first(s); perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m151'); perform public.stancer_settle(pg_temp.t(), c, 'paym_m151', true, now());
  assert (select card_id = 'card_1' and last4 = '4242' from public.stancer_subscriptions where id = s), 'carte gardée';
  select next_charge_on into d from public.stancer_subscriptions where id = s;
  insert into public.stancer_charges(tenant_id, subscription_id, kind, amount_cents, months, checkout, payment_id) values (pg_temp.t(), s, 'card', 0, 0, true, 'pi_m152') returning id into c;
  assert public.stancer_settle(pg_temp.t(), c, 'pi_m152', true, now(), '{"first":"true","card":"card_2","last4":"1111"}') ->> 'result' = 'paid';
  assert (select card_id = 'card_2' and last4 = '1111' and next_charge_on = d from public.stancer_subscriptions where id = s);
  assert not exists (select 1 from public.payments where provider_ref = c::text), 'aucun paiement de 0 €';
end $$;

-- M16. Relance : ouverte sous « stancer:… », fermée par le paiement
do $$ declare s uuid := pg_temp.start('m16@m.fr'); u uuid; c uuid; begin
  u := (pg_temp.first(s) ->> 'subscriber')::uuid; perform pg_temp.at_term(s);
  c := pg_temp.ask(s, 'paym_m161'); perform pg_temp.pay(c, false);
  insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at, next_on) values (pg_temp.t(), u, 'stancer:' || c, 900, now(), public.paris_today() + 3);
  update public.stancer_subscriptions set next_charge_on = public.paris_today() where id = s;
  perform pg_temp.pay(pg_temp.ask(s, 'paym_m162'), true);
  assert (select status from public.payment_reminders where invoice_id = 'stancer:' || c) = 'recovered';
end $$;

-- M17. Clé : du test au réel, le test disparaît ; jamais l'inverse
do $$ begin
  assert public.stancer_connect(pg_temp.t(), 'we_1', false, 'x');
  assert public.stancer_connect(pg_temp.t(), null, false, 'y'), 'clé remplacée';
  assert (select enabled and not broken and secrets = 'y' from public.stancer_accounts where tenant_id = pg_temp.t());
  assert public.stancer_connect(pg_temp.t(), 'we_2', true, 'z');
  assert not exists (select 1 from public.stancer_subscriptions where tenant_id = pg_temp.t() and status <> 'pending');
  assert not exists (select 1 from public.payments where tenant_id = pg_temp.t() and provider = 'stancer');
  assert not exists (select 1 from public.payment_reminders where tenant_id = pg_temp.t());
  assert (select status from public.subscribers where email = 'm1@m.fr') = 'cancelled' and (select status from public.subscribers where email = 'm12@m.fr') = 'active';
  assert not public.stancer_connect(pg_temp.t(), 'we_1', false, 'x'), 'jamais du réel au test';
end $$;

-- M18. Droits : tout passe par le serveur
select pg_temp.as_user('00000000-0000-0000-0000-000000004901');
do $$ begin
  begin perform 1 from public.stancer_accounts; raise exception 'compte lisible'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.stancer_subscriptions; raise exception 'abonnements lisibles'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.stancer_charges; raise exception 'échéances lisibles'; exception when insufficient_privilege then null; end;
  begin update public.subscribers set stancer_subscription_id = null; raise exception 'abonné modifiable'; exception when insufficient_privilege then null; end;
  begin perform public.stancer_set(current_setting('t.m')::uuid, gen_random_uuid(), 'active'); raise exception 'fonction ouverte'; exception when insufficient_privilege then null; end;
  begin perform public.stancer_connect(current_setting('t.m')::uuid, 'we_9', true, 'x'); raise exception 'fonction ouverte'; exception when insufficient_privilege then null; end;
end $$;
reset role;
