-- Envois papier : qui est servi, liste figée, retours, numéros non reçus, isolation, effacement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000029a1','pia@p.fr'), ('00000000-0000-0000-0000-0000000029b1','roy@r.fr'), ('00000000-0000-0000-0000-0000000029c1','lit@p.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.sub(n int) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000029' || lpad(n::text, 4, '0'))::uuid $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000029a1');
select public.create_tenant('Pia Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000029b1');
select public.create_tenant('Roy Mag', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000029c1', 'viewer');
select set_config('t.ta', :'ta', false), set_config('t.tb', :'tb', false);
insert into public.offers(tenant_id, kind, price_cents, print) values (:'ta', 'month', 500, false), (:'ta', 'year', 5000, true), (:'tb', 'year', 5000, true);

-- 1 servi (adresse normalisée) ; 2 servi (étranger) ; 3 sans adresse ; 4 adresse à corriger ; 5 vacances ; 6 impayé (paiement) ;
-- 7 terminé avant l'envoi ; 8 formule sans papier ; 9 résilié ; 10 impayé (relance) ; 11 adresse sans nom ; 12 ancien refus, payé depuis : servi
insert into public.subscribers(id, tenant_id, email, first_name, offer_id, status)
  select pg_temp.sub(n), :'ta', n || '@l.fr', case when n <> 11 then 'Lea' end,
    (select id from public.offers where tenant_id = :'ta' and kind = (case when n = 8 then 'month' else 'year' end)::public.offer_kind),
    (case when n = 9 then 'cancelled' else 'active' end)::public.subscriber_status from generate_series(1, 12) n;
insert into public.subscribers(id, tenant_id, email, first_name, offer_id) select pg_temp.sub(20), :'tb', 'x@r.fr', 'Max', id from public.offers where tenant_id = :'tb';
insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, country, status, std_line1, std_postcode, std_city, recipient)
  select s.id, s.tenant_id, '8 bd du port', '80000', 'amiens', case when s.id = pg_temp.sub(2) then 'BE' else 'FR' end,
    case s.id when pg_temp.sub(2) then 'unchecked' when pg_temp.sub(4) then 'review' else 'ok' end,
    case when s.id = pg_temp.sub(1) then '8 BOULEVARD DU PORT' end, case when s.id = pg_temp.sub(1) then '80000' end, case when s.id = pg_temp.sub(1) then 'AMIENS' end,
    case when s.id = pg_temp.sub(2) then 'Chez Lea' end
  from public.subscribers s where s.tenant_id in (:'ta', :'tb') and s.id <> pg_temp.sub(3);
update public.subscribers set print_pause_from = public.paris_today() - 1, print_pause_until = public.paris_today() where id = pg_temp.sub(5);
update public.subscribers set cancel_at_period_end = true, current_period_end = now() - interval '2 days' where id = pg_temp.sub(7);
update public.subscribers set cancel_at_period_end = true, current_period_end = now() + interval '20 days' where id = pg_temp.sub(1);
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref, paid_at) values
  (:'ta', pg_temp.sub(6), 5000, 'paid', 't', 'p1', now() - interval '1 year'), (:'ta', pg_temp.sub(6), 5000, 'failed', 't', 'p2', now()),
  (:'ta', pg_temp.sub(12), 5000, 'failed', 't', 'p3', now() - interval '1 year'), (:'ta', pg_temp.sub(12), 5000, 'paid', 't', 'p4', now());
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at) values (:'ta', pg_temp.sub(10), 'in_29', 1, now());

select set_config('t.d', public.paris_today()::text, false);
-- M0. Sans l'option : rien ne se crée
select pg_temp.as_user('00000000-0000-0000-0000-0000000029a1');
do $$ begin
  insert into public.mailings(tenant_id, title, ship_on) values (current_setting('t.ta')::uuid, 'N1', current_setting('t.d')::date);
  raise exception 'sans option';
exception when insufficient_privilege then null; end $$;
reset role;
insert into public.tenant_options(tenant_id, option_key, state) values (:'ta', 'print', 'gift'), (:'tb', 'print', 'gift');

-- M1. La liste : chacun à sa place
select pg_temp.as_user('00000000-0000-0000-0000-0000000029a1');
insert into public.mailings(tenant_id, title, ship_on) values (:'ta', 'N1', current_setting('t.d')::date) returning id as m \gset
select set_config('t.m', :'m', false);
do $$ declare m uuid := current_setting('t.m')::uuid; q text; begin
  assert (select string_agg(right(subscriber_id::text, 2) || ':' || coalesce(reason, 'ok'), ' ' order by subscriber_id) from public.mailing_candidates(m))
    = '01:ok 02:ok 03:missing 04:address 05:holiday 06:unpaid 07:ended 10:unpaid 11:missing 12:ok',
    (select string_agg(right(subscriber_id::text, 2) || ':' || coalesce(reason, 'ok'), ' ' order by subscriber_id) from public.mailing_candidates(m));
  assert (select n from public.mailing_counts(m) where reason is null) = 3, 'compte';
  foreach q in array array['update public.mailings set title = ''x''', 'delete from public.mailing_lines', 'update public.mailing_lines set resent = true',
    'insert into public.mailings(tenant_id, title, ship_on, status) values (gen_random_uuid(), ''x'', now(), ''ready'')',
    'select public.mailing_report(gen_random_uuid(), gen_random_uuid(), gen_random_uuid())', 'select public.purge_mailings()',
    'update public.subscribers set print_pause_from = null']
  loop
    begin execute q; raise exception 'autorisé à tort : %', q; exception when insufficient_privilege then null; end;
  end loop;
  begin insert into public.mailings(tenant_id, title, ship_on) values (current_setting('t.tb')::uuid, 'x', current_setting('t.d')::date); raise exception 'chez le voisin';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- M2. Le voisin et la lecture seule ne figent ni ne suppriment ; le voisin ne voit rien
select pg_temp.as_user('00000000-0000-0000-0000-0000000029b1');
do $$ declare m uuid := current_setting('t.m')::uuid; begin
  assert (select count(*) from public.mailings) + (select count(*) from public.mailing_candidates(m)) + (select count(*) from public.mailing_counts(m)) = 0, 'voisin';
  begin perform public.mailing_lock(m); raise exception 'voisin fige'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000029c1');
do $$ declare m uuid := current_setting('t.m')::uuid; begin
  assert (select count(*) from public.mailings) = 1, 'lecture seule : lit';
  assert (select count(*) from public.mailing_candidates(m)) = 0 and (select count(*) from public.mailing_counts(m)) > 0, 'lecture seule : comptes sans noms';
  delete from public.mailings;
  begin perform public.mailing_lock(m); raise exception 'lecture seule fige'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- M3. Figer : une fois, adresse normalisée, compteurs, plus de suppression
select pg_temp.as_user('00000000-0000-0000-0000-0000000029a1');
do $$ declare m uuid := current_setting('t.m')::uuid; l uuid; begin
  assert public.mailing_lock(m) = 3 and public.mailing_lock(m) = 3, 'fige une fois';
  assert (select copies = 3 and aside = 7 and status = 'ready' from public.mailings where id = m), 'compteurs';
  assert (select count(*) from public.mailing_lines) = 3, 'exemplaires';
  assert (select line1 = '8 BOULEVARD DU PORT' and city = 'AMIENS' and recipient = 'Lea' from public.mailing_lines where subscriber_id = pg_temp.sub(1)), 'normalisée';
  assert (select line1 = '8 bd du port' and recipient = 'Chez Lea' from public.mailing_lines where subscriber_id = pg_temp.sub(2)), 'telle que saisie';
  delete from public.mailings where id = m;
  assert exists (select 1 from public.mailings where id = m), 'envoi validé gardé';

  -- M4. Retour : l'adresse est mise de côté, puis rétablie si on s'est trompé
  select id into l from public.mailing_lines where subscriber_id = pg_temp.sub(1);
  perform public.mailing_return(l, true);
  assert (select status = 'review' and reason = 'returned' from public.subscriber_addresses where subscriber_id = pg_temp.sub(1)), 'à confirmer';
  assert (select reason from public.mailing_candidates(m) where subscriber_id = pg_temp.sub(1)) = 'address', 'plus servi';
  perform public.mailing_return(l, false);
  assert (select status from public.subscriber_addresses where subscriber_id = pg_temp.sub(1)) = 'ok' and (select returned_at is null from public.mailing_lines where id = l), 'annulé';
  -- Adresse changée depuis l'envoi : le retour ne la met pas en cause
  update public.subscriber_addresses set line1 = '1 rue neuve', std_line1 = '1 RUE NEUVE', postcode = '75001', std_postcode = '75001' where subscriber_id = pg_temp.sub(1);
  perform public.mailing_return(l, true);
  assert (select status from public.subscriber_addresses where subscriber_id = pg_temp.sub(1)) = 'ok', 'nouvelle adresse gardée';
  insert into public.mailings(tenant_id, title, ship_on) values (current_setting('t.ta')::uuid, 'brouillon', current_setting('t.d')::date + 40);
  delete from public.mailings where title = 'brouillon';
  assert (select count(*) from public.mailings) = 1, 'brouillon supprimé';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000029b1');
do $$ begin
  assert (select count(*) from public.mailing_lines) = 0, 'voisin : exemplaires invisibles';
end $$;
reset role;

-- M5. Non reçu : ni trop tôt, ni trop tard, ni pour un autre, ni deux fois ; puis traité par l'équipe
select set_config('request.jwt.claim.sub', '', false);
do $$ declare ta uuid := current_setting('t.ta')::uuid; l uuid := (select id from public.mailing_lines where subscriber_id = pg_temp.sub(2)); begin
  assert not public.mailing_report(ta, pg_temp.sub(2), l), 'trop tôt';
  update public.mailings set ship_on = current_setting('t.d')::date - 61;
  assert not public.mailing_report(ta, pg_temp.sub(2), l), 'trop tard';
  update public.mailings set ship_on = current_setting('t.d')::date - 7;
  assert not public.mailing_report(ta, pg_temp.sub(1), l) and not public.mailing_report(current_setting('t.tb')::uuid, pg_temp.sub(2), l), 'pas le sien';
  assert public.mailing_report(ta, pg_temp.sub(2), l) and not public.mailing_report(ta, pg_temp.sub(2), l), 'une fois';
  perform set_config('t.l', l::text, false);
end $$;
do $$ declare u text; begin
  foreach u in array array['00000000-0000-0000-0000-0000000029b1', '00000000-0000-0000-0000-0000000029c1'] loop
    perform pg_temp.as_user(u);
    assert (select count(*) from public.mailing_lines) = 0 and (u like '%b1' or (select count(*) from public.subscriber_addresses) = 0), 'adresses cachées : ' || u;
    begin perform public.mailing_report_close(current_setting('t.l')::uuid, true); raise exception 'classé à tort'; exception when insufficient_privilege then null; end;
    begin perform public.mailing_return(current_setting('t.l')::uuid, true); raise exception 'retour à tort'; exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000029a1');
do $$ begin
  perform public.mailing_report_close(current_setting('t.l')::uuid, true);
  perform public.mailing_report_close(current_setting('t.l')::uuid, false);
  assert (select resent from public.mailing_lines where id = current_setting('t.l')::uuid), 'première décision gardée';
end $$;
reset role;
set role anon;
do $$ declare q text; begin
  foreach q in array array['select 1 from public.mailings', 'select 1 from public.mailing_lines', 'select * from public.mailing_candidates(gen_random_uuid())'] loop
    begin execute q; raise exception 'anon : %', q; exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;

-- M6. Option arrêtée : invisible. Anonymisation et 12 mois : noms et adresses effacés, compteurs gardés
update public.tenant_options set ends_on = current_setting('t.d')::date where tenant_id = :'ta' and option_key = 'print';
select pg_temp.as_user('00000000-0000-0000-0000-0000000029a1');
do $$ begin assert (select count(*) from public.mailings) + (select count(*) from public.mailing_lines) = 0, 'option arrêtée'; end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ declare ta uuid := current_setting('t.ta')::uuid; begin
  assert public.anonymize_subscriber(ta, pg_temp.sub(1), null) and public.anonymize_subscriber(ta, pg_temp.sub(5), null), 'anonymisé';
  assert not exists (select 1 from public.mailing_lines where subscriber_id = pg_temp.sub(1)), 'exemplaire effacé';
  assert (select print_pause_from is null from public.subscribers where id = pg_temp.sub(5)), 'vacances effacées';
  update public.mailings set ship_on = current_setting('t.d')::date - 360;
  assert public.purge_mailings() = 0, 'gardé 12 mois';
  update public.mailings set ship_on = current_setting('t.d')::date - 370;
  assert public.purge_mailings() = 2 and (select copies from public.mailings where tenant_id = ta) = 3, 'purge';
end $$;
