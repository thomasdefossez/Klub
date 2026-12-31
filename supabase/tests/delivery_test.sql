-- Portage : répartition, ordre de passage, tournées figées, non livrés, remplaçant, relevés, isolation, effacement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000030a1','ana@d.fr'), ('00000000-0000-0000-0000-0000000030b1','bob@e.fr'), ('00000000-0000-0000-0000-0000000030c1','lit@d.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000030' || u, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.sub(n int) returns uuid language sql as $$ select ('00000000-0000-0000-0000-00000030' || lpad(n::text, 4, '0'))::uuid $$;
create or replace function pg_temp.v(k text) returns uuid language sql as $$ select current_setting('t.' || k)::uuid $$;
-- Ordre d'une tournée, en numéros d'abonnés
create or replace function pg_temp.tour(c uuid) returns text language sql as $$ select string_agg(right(subscriber_id::text, 1), '' order by stop) from public.delivery_tour(c) $$;
select pg_temp.as_user('a1');
select public.create_tenant('Ana Jour', 'media') as da \gset
reset role;
select pg_temp.as_user('b1');
select public.create_tenant('Bob Jour', 'media') as db \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'da', '00000000-0000-0000-0000-0000000030c1', 'viewer');
select set_config('t.da', :'da', false), set_config('t.db', :'db', false), set_config('t.d', public.paris_today()::text, false);

-- D0. Pas de portage sans envois ; il s'arrête avec eux
do $$ begin
  insert into public.tenant_options(tenant_id, option_key, state) values (pg_temp.v('da'), 'delivery', 'gift');
  raise exception 'portage seul';
exception when raise_exception then if sqlerrm <> 'needs print' then raise; end if; end $$;
insert into public.tenant_options(tenant_id, option_key, state) values (:'da', 'print', 'on');
insert into public.tenant_options(tenant_id, option_key, state) values (:'da', 'delivery', 'on');
insert into public.klubo_charges(tenant_id, option_key, kind, month, amount_cents) values (:'da', 'delivery', 'prorata', date_trunc('month', current_setting('t.d')::date), 100);
do $$ begin
  update public.tenant_options set ends_on = current_setting('t.d')::date + 9 where tenant_id = pg_temp.v('da') and option_key = 'print';
  assert (select ends_on from public.tenant_options where tenant_id = pg_temp.v('da') and option_key = 'delivery') = current_setting('t.d')::date + 9, 'fin commune';
  begin update public.tenant_options set ends_on = null where tenant_id = pg_temp.v('da') and option_key = 'delivery'; raise exception 'gardé seul';
  exception when raise_exception then if sqlerrm <> 'needs print' then raise; end if; end;
  delete from public.tenant_options where tenant_id = pg_temp.v('da') and option_key = 'print';
  assert not exists (select 1 from public.tenant_options where tenant_id = pg_temp.v('da')) and not exists (select 1 from public.klubo_charges where tenant_id = pg_temp.v('da')), 'retiré ensemble';
end $$;
insert into public.tenant_options(tenant_id, option_key, state) select t, k, 'gift' from unnest(array[:'da', :'db']::uuid[]) t, unnest(array['print', 'delivery']) with ordinality o(k, n) order by n;

insert into public.offers(tenant_id, kind, price_cents, print) values (:'da', 'year', 5000, true), (:'db', 'year', 5000, true);
-- Secteur 80000 : 1 (12 rue A), 2 (2 bis rue A), 3 (1 rue B), 4 (100 rue A). 5 : 80090. 6 : 80000 en Belgique. 7 : 80000, impayé
insert into public.subscribers(id, tenant_id, email, first_name, offer_id) select pg_temp.sub(n), :'da', n || '@d.fr', 'S' || n, (select id from public.offers where tenant_id = :'da') from generate_series(1, 7) n;
insert into public.subscribers(id, tenant_id, email, first_name, offer_id) select pg_temp.sub(20), :'db', 'x@e.fr', 'X', id from public.offers where tenant_id = :'db';
insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, country, status) values
  (pg_temp.sub(1), :'da', '12 RUE A', '80000', 'AMIENS', 'FR', 'ok'), (pg_temp.sub(2), :'da', '2 bis rue A', '80000', 'AMIENS', 'FR', 'ok'), (pg_temp.sub(3), :'da', '1 RUE B', '80000', 'AMIENS', 'FR', 'ok'),
  (pg_temp.sub(4), :'da', '100 RUE A', '80000', 'AMIENS', 'FR', 'ok'), (pg_temp.sub(5), :'da', '1 RUE C', '80090', 'AMIENS', 'FR', 'ok'), (pg_temp.sub(6), :'da', '1 RUE A', '80000', 'GENT', 'BE', 'unchecked'),
  (pg_temp.sub(7), :'da', '1 RUE Z', '80000', 'AMIENS', 'FR', 'ok'), (pg_temp.sub(20), :'db', '1 RUE A', '80000', 'AMIENS', 'FR', 'ok');
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref) values (:'da', pg_temp.sub(7), 1, 'failed', 't', 'd1');

-- D1. Porteurs : un code postal, un porteur ; le voisin peut avoir le même
select pg_temp.as_user('a1');
insert into public.carriers(tenant_id, name, postcodes, rate_mills) values (:'da', 'Karim', '{80000}', 185) returning id as k \gset
insert into public.carriers(tenant_id, name, rate_mills) values (:'da', 'Lou', 200) returning id as l \gset
select set_config('t.k', :'k', false), set_config('t.l', :'l', false);
do $$ declare q text; begin
  foreach q in array array['insert into public.carriers(tenant_id, name, postcodes) values (pg_temp.v(''da''), ''x'', ''{80000}'')', 'update public.carriers set postcodes = ''{80000}'' where id = pg_temp.v(''l'')'] loop
    begin execute q; raise exception 'double secteur'; exception when raise_exception then if sqlerrm <> 'taken' then raise; end if; end;
  end loop;
  begin insert into public.carriers(tenant_id, name, postcodes) values (pg_temp.v('da'), 'x', '{8000}'); raise exception 'code invalide'; exception when check_violation then null; end;
  foreach q in array array['update public.carriers set active = false', 'delete from public.carriers', 'insert into public.carriers(tenant_id, name) values (pg_temp.v(''db''), ''x'')',
    'update public.mailing_rounds set missed = 0', 'delete from public.delivery_stops', 'insert into public.carrier_statements(carrier_id, tenant_id, month) values (pg_temp.v(''k''), pg_temp.v(''da''), now())',
    'select * from public.delivery_plan(pg_temp.v(''da''))', 'select public.round_open(pg_temp.v(''k''), pg_temp.v(''k''))'] loop
    begin execute q; raise exception 'autorisé à tort : %', q; exception when insufficient_privilege then null; end;
  end loop;
end $$;

-- D2. Ordre : par rue puis numéro, puis choisi à la main ; déplacements et poste
do $$ declare k uuid := pg_temp.v('k'); l uuid := pg_temp.v('l'); begin
  assert pg_temp.tour(k) = '21437', 'par rue : ' || pg_temp.tour(k);
  perform public.delivery_place(pg_temp.sub(3), 'auto', null, 1);
  assert pg_temp.tour(k) = '32147' and (select bool_and(placed) from public.delivery_tour(k)), 'en tête : ' || pg_temp.tour(k);
  perform public.delivery_place(pg_temp.sub(2), 'auto', null, 4);
  assert pg_temp.tour(k) = '31427', 'plus loin : ' || pg_temp.tour(k);
  perform public.delivery_place(pg_temp.sub(1), 'auto', null, 99);
  assert pg_temp.tour(k) = '34271', 'au bout : ' || pg_temp.tour(k);
  perform public.delivery_place(pg_temp.sub(4), 'carrier', l);
  perform public.delivery_place(pg_temp.sub(5), 'carrier', l, 1);
  assert pg_temp.tour(k) = '3271' and pg_temp.tour(l) = '54', 'déplacés : ' || pg_temp.tour(l);
  perform public.delivery_place(pg_temp.sub(4), 'keep', null, 1);
  assert pg_temp.tour(l) = '45', 'choix gardé : ' || pg_temp.tour(l);
  perform public.delivery_place(pg_temp.sub(4), 'keep', null, 2);
  perform public.delivery_place(pg_temp.sub(1), 'post');
  assert pg_temp.tour(k) = '327' and (select carrier_id is null and manual from public.delivery_of(pg_temp.sub(1))), 'par la poste';
  perform public.delivery_place(pg_temp.sub(1), 'auto');
  assert pg_temp.tour(k) = '3271', 'revenu : ' || pg_temp.tour(k);
  -- Correction de la fiche sans déménagement : place gardée. Déménagement : retour au code postal
  update public.subscriber_addresses set line2 = 'Bat B' where subscriber_id = pg_temp.sub(5);
  assert pg_temp.tour(l) = '54', 'complément ajouté';
  update public.subscriber_addresses set line1 = '9 RUE A', postcode = '80000' where subscriber_id = pg_temp.sub(4);
  assert pg_temp.tour(l) = '5' and pg_temp.tour(k) = '32714', 'déménagé : ' || pg_temp.tour(k);
  begin perform public.delivery_place(pg_temp.sub(20), 'post'); raise exception 'abonné du voisin'; exception when insufficient_privilege then null; end;
end $$;

-- D2b. Carte : places gardées, adresse changée ignorée, ordre calculé, retour en arrière, dépôt
do $$ declare k uuid := pg_temp.v('k'); l uuid := pg_temp.v('l'); da uuid := pg_temp.v('da'); pt jsonb; o text := pg_temp.tour(k); begin
  assert (select count(*) from public.delivery_map(da)) = 6 and (select bool_and(geo is null) from public.delivery_map(da)), 'carte : ' || (select count(*) from public.delivery_map(da));
  select jsonb_agg(jsonb_build_object('id', subscriber_id, 'line1', line1, 'postcode', postcode, 'city', city, 'lon', 2.3, 'lat', 49.9, 'geo', 'exact')) into pt from public.delivery_map(da);
  assert public.delivery_locate(da, jsonb_build_array(pt->0 || '{"line1":"ailleurs"}', pt->0 || jsonb_build_object('id', pg_temp.sub(20)), pt->0 || jsonb_build_object('id', pg_temp.sub(6)))) = 0, 'ignorés';
  assert public.delivery_locate(da, pt) = 6 and pg_temp.tour(k) = o and pg_temp.tour(l) = '5', 'places sans toucher à l''ordre';
  begin perform public.delivery_locate(da, jsonb_build_array(pt->0 || '{"geo":"none"}')); raise exception 'introuvable avec une place'; exception when check_violation then null; end;
  perform public.delivery_order(k, array[pg_temp.sub(4), pg_temp.sub(1), pg_temp.sub(4), pg_temp.sub(5), pg_temp.sub(20)]);
  assert pg_temp.tour(k) = '41237' and pg_temp.tour(l) = '5' and (select count(*) from public.delivery_tour(k) where placed) = 2, 'ordre calculé : ' || pg_temp.tour(k);
  perform public.delivery_order(k, '{}');
  assert pg_temp.tour(k) = '24137' and not (select bool_or(placed) from public.delivery_tour(k)), 'par rue : ' || pg_temp.tour(k);
  perform public.delivery_order(k, array[pg_temp.sub(3), pg_temp.sub(2), pg_temp.sub(7), pg_temp.sub(1)]);
  assert pg_temp.tour(k) = o, 'comme avant : ' || pg_temp.tour(k) || ' ' || o;
  update public.subscriber_addresses set status = 'review' where subscriber_id = pg_temp.sub(3);
  update public.subscriber_addresses set status = 'ok' where subscriber_id = pg_temp.sub(3);
  assert (select geo is null and placed from public.delivery_map(da) where subscriber_id = pg_temp.sub(3)), 'à rechercher, rang gardé';
  insert into public.delivery_depots(tenant_id, address, lon, lat) values (da, 'Gare', 2.3, 49.9);
  begin insert into public.delivery_depots(tenant_id, address, lon, lat) values (pg_temp.v('db'), 'Gare', 2.3, 49.9); raise exception 'dépôt du voisin'; exception when insufficient_privilege then null; end;
end $$;

-- D2c. Posté ou porté selon l'offre : toujours posté, porté seulement (hors secteur mis de côté), et la fiche garde le dernier mot
insert into public.mailings(tenant_id, title, ship_on) values (:'da', 'N2', current_setting('t.d')::date + 1) returning id as m2 \gset
select set_config('t.m2', :'m2', false);
create or replace function pg_temp.ways() returns text language sql as $$
  select coalesce((select n from public.mailing_split(pg_temp.v('m2')) where carrier_id is null), 0) || ' postés, ' || coalesce((select sum(n) from public.mailing_split(pg_temp.v('m2')) where carrier_id is not null), 0) || ' portés, '
    || coalesce((select string_agg(right(subscriber_id::text, 1), '' order by subscriber_id) from public.mailing_candidates(pg_temp.v('m2')) where reason = 'area'), '-') $$;
do $$ declare k uuid := pg_temp.v('k'); da uuid := pg_temp.v('da'); o text := pg_temp.tour(k); begin
  assert pg_temp.ways() = '1 postés, 5 portés, -', 'selon l''adresse : ' || pg_temp.ways();
  update public.offers set print_by = 'post' where tenant_id = da;
  assert pg_temp.ways() = '5 postés, 1 portés, -', 'postés, sauf le 5 confié à la main : ' || pg_temp.ways();
  update public.offers set print_by = 'carrier' where tenant_id = da;
  assert pg_temp.ways() = '0 postés, 5 portés, 6' and pg_temp.tour(k) = o, 'le 6 est hors secteur : ' || pg_temp.ways();
  assert (select n from public.mailing_counts(pg_temp.v('m2')) where reason = 'area') = 1, 'compté';
  perform public.delivery_place(pg_temp.sub(6), 'post');
  assert pg_temp.ways() = '1 postés, 5 portés, -', 'posté par exception : ' || pg_temp.ways();
  perform public.delivery_place(pg_temp.sub(6), 'auto');
  begin update public.offers set print_by = 'pigeon' where tenant_id = da; raise exception 'inconnu'; exception when check_violation then null; end;
end $$;
reset role;
-- Sans l'option Portage, une offre « portée seulement » part par la poste
begin;
delete from public.tenant_options where tenant_id = :'da' and option_key = 'delivery';
select pg_temp.as_user('a1');
do $$ begin assert (select count(*) from public.mailing_candidates(pg_temp.v('m2')) where reason is null) = 6, 'tout est posté'; end $$;
rollback;
reset role;
select pg_temp.as_user('a1');
update public.offers set print_by = 'auto' where tenant_id = :'da';
delete from public.mailings where title = 'N2';

-- D3. Répartition avant et après validation ; l'impayé n'a pas d'exemplaire et ne laisse pas de trou
insert into public.mailings(tenant_id, title, ship_on) values (:'da', 'N1', (date_trunc('month', current_setting('t.d')::date) - interval '1 day')::date) returning id as m \gset
select set_config('t.m', :'m', false), set_config('t.mo', date_trunc('month', date_trunc('month', current_setting('t.d')::date) - interval '1 day')::date::text, false);
do $$ declare k uuid := pg_temp.v('k'); l uuid := pg_temp.v('l'); m uuid := pg_temp.v('m'); begin
  assert (select json_object_agg(coalesce(s.carrier_id::text, 'post'), n)::jsonb from public.mailing_split(m) s) = json_build_object(k, 4, l, 1, 'post', 1)::jsonb, 'avant';
  assert public.mailing_lock(m) = 6 and public.mailing_lock(m) = 6, 'figé';
  assert (select string_agg(right(subscriber_id::text, 1) || stop, ' ' order by stop) from public.mailing_lines where sector_id = k) = '31 22 13 44', 'rangs';
  assert (select right(subscriber_id::text, 1) from public.mailing_lines where sector_id is null) = '6', 'poste';
  assert (select copies = 4 and amount_cents = 74 and carrier_id = k from public.mailing_rounds where sector_id = k), 'tournée';

  -- D4. Non livré, annulé, deux fois ; nouveau tarif sans effet sur le passé
  perform public.delivery_missed((select id from public.mailing_lines where subscriber_id = pg_temp.sub(3)), true);
  perform public.delivery_missed((select id from public.mailing_lines where subscriber_id = pg_temp.sub(3)), true);
  update public.carriers set rate_mills = 500 where id = k;
  assert (select missed = 1 and amount_cents = 56 from public.mailing_rounds where sector_id = k), 'compté une fois, ancien tarif';
  perform public.delivery_missed((select id from public.mailing_lines where subscriber_id = pg_temp.sub(3)), false);
  assert (select missed from public.mailing_rounds where sector_id = k) = 0, 'annulé';
  begin perform public.delivery_missed((select id from public.mailing_lines where sector_id is null), true); raise exception 'posté'; exception when insufficient_privilege then null; end;

  -- D5. Remplaçant : payé à son tarif
  perform public.round_carrier(m, k, l);
  assert (select copies = 5 and rounds = 2 and amount_cents = 100 from public.delivery_totals(pg_temp.v('da'), current_setting('t.mo')::date)), 'tout chez Lou';
  perform public.delivery_missed((select id from public.mailing_lines where subscriber_id = pg_temp.sub(1)), true);

  -- D6. Relevé validé : plus rien ne bouge, jusqu'à réouverture
  begin perform public.statement_close(l, date_trunc('month', current_setting('t.d')::date)::date, true); raise exception 'mois en cours'; exception when raise_exception then if sqlerrm <> 'not over' then raise; end if; end;
  perform public.statement_close(l, current_setting('t.mo')::date, true);
  perform public.statement_close(l, current_setting('t.mo')::date, true);
  assert (select closed and amount_cents = 80 from public.delivery_totals(pg_temp.v('da'), current_setting('t.mo')::date)), 'validé';
  begin perform public.delivery_missed((select id from public.mailing_lines where subscriber_id = pg_temp.sub(1)), false); raise exception 'corrigé'; exception when raise_exception then if sqlerrm <> 'closed' then raise; end if; end;
  begin perform public.round_carrier(m, k, k); raise exception 'changé'; exception when raise_exception then if sqlerrm <> 'closed' then raise; end if; end;
end $$;
insert into public.mailings(tenant_id, title, ship_on) select :'da', 'N0', ship_on from public.mailings where id = :'m';
do $$ begin
  begin perform public.mailing_lock((select id from public.mailings where title = 'N0')); raise exception 'ajouté'; exception when raise_exception then if sqlerrm <> 'closed' then raise; end if; end;
  assert (select status from public.mailings where title = 'N0') = 'draft' and (select count(*) from public.mailing_lines) = 6, 'rien de figé à moitié';
  delete from public.mailings where title = 'N0';
end $$;
reset role;

-- D7. Lecture seule et voisin : ni tarifs, ni relevés, ni changements
do $$ declare u text; q text; begin
  foreach u in array array['b1', 'c1'] loop
    perform pg_temp.as_user(u);
    assert (select count(*) from public.carriers) + (select count(*) from public.mailing_rounds) + (select count(*) from public.carrier_statements) + (select count(*) from public.delivery_stops) + (select count(*) from public.delivery_depots) + (select count(*) from public.delivery_map(pg_temp.v('da')))
      + (select count(*) from public.delivery_tour(pg_temp.v('l'))) + (select count(*) from public.delivery_of(pg_temp.sub(1))) + (select count(*) from public.mailing_split(pg_temp.v('m')))
      + (select count(*) from public.delivery_totals(pg_temp.v('da'), current_setting('t.mo')::date)) = 0, 'rien à voir : ' || u;
    foreach q in array array['select public.delivery_place(pg_temp.sub(1), ''post'')', 'select public.carrier_remove(pg_temp.v(''k''))', 'select public.delivery_order(pg_temp.v(''k''), ''{}'')', 'select public.delivery_locate(pg_temp.v(''da''), ''[]'')', 'select public.round_carrier(pg_temp.v(''m''), pg_temp.v(''k''), pg_temp.v(''k''))',
      'select public.statement_close(pg_temp.v(''l''), current_setting(''t.mo'')::date, false)', 'insert into public.carriers(tenant_id, name) values (pg_temp.v(''da''), ''x'')'] loop
      begin execute q; raise exception 'autorisé à tort : % %', u, q; exception when insufficient_privilege then null; end;
    end loop;
    reset role;
  end loop;
end $$;
set role anon;
do $$ declare q text; begin
  foreach q in array array['select 1 from public.carriers', 'select 1 from public.mailing_rounds', 'select * from public.delivery_tour(gen_random_uuid())'] loop
    begin execute q; raise exception 'anon : %', q; exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;

-- D8. Non reçu : le jour même pour un exemplaire porté, 7 jours pour la poste. Renvoyé = non livré, sauf relevé validé
select set_config('request.jwt.claim.sub', '', false);
update public.mailings set ship_on = current_setting('t.d')::date where id = :'m';
do $$ declare da uuid := pg_temp.v('da'); begin
  assert not public.mailing_report(da, pg_temp.sub(6), (select id from public.mailing_lines where subscriber_id = pg_temp.sub(6))), 'poste : trop tôt';
  assert public.mailing_report(da, pg_temp.sub(2), (select id from public.mailing_lines where subscriber_id = pg_temp.sub(2)))
    and public.mailing_report(da, pg_temp.sub(4), (select id from public.mailing_lines where subscriber_id = pg_temp.sub(4)))
    and public.mailing_report(da, pg_temp.sub(5), (select id from public.mailing_lines where subscriber_id = pg_temp.sub(5))), 'porté : le jour même';
end $$;
select pg_temp.as_user('a1');
do $$ begin
  perform public.mailing_report_close((select id from public.mailing_lines where subscriber_id = pg_temp.sub(2)), true);
  perform public.mailing_report_close((select id from public.mailing_lines where subscriber_id = pg_temp.sub(4)), false);
  assert (select missed from public.mailing_rounds where sector_id = pg_temp.v('k')) = 2, 'renvoyé compté, classé non compté';
end $$;
reset role;
update public.mailings set ship_on = current_setting('t.mo')::date where id = :'m';
select pg_temp.as_user('a1');
do $$ begin
  perform public.mailing_report_close((select id from public.mailing_lines where subscriber_id = pg_temp.sub(5)), true);
  assert (select resent and missed_at is null from public.mailing_lines where subscriber_id = pg_temp.sub(5)), 'relevé validé intact';
  perform public.statement_close(pg_temp.v('l'), current_setting('t.mo')::date, false);
  perform public.delivery_missed((select id from public.mailing_lines where subscriber_id = pg_temp.sub(1)), false);

  -- D9. Départ : gardé avec ses relevés, abonnés rendus ; sans tournée, effacé
  insert into public.carriers(tenant_id, name) values (pg_temp.v('da'), 'Erreur');
  perform public.carrier_remove((select id from public.carriers where name = 'Erreur'));
  perform public.carrier_remove(pg_temp.v('l'));
  assert (select count(*) from public.carriers) = 2 and (select not active from public.carriers where id = pg_temp.v('l')), 'gardé ou effacé';
  assert (select carrier_id is null and not manual from public.delivery_of(pg_temp.sub(5))), 'à la poste';
  begin perform public.delivery_place(pg_temp.sub(5), 'carrier', pg_temp.v('l')); raise exception 'porteur parti'; exception when raise_exception then if sqlerrm <> 'invalid' then raise; end if; end;
end $$;
reset role;

-- D10. Effacement : place et exemplaires partent, le relevé reste juste
select set_config('request.jwt.claim.sub', '', false);
do $$ declare b bigint := (select sum(amount_cents) from public.mailing_rounds); begin
  assert public.anonymize_subscriber(pg_temp.v('da'), pg_temp.sub(2), null), 'anonymisé';
  assert not exists (select 1 from public.delivery_stops where subscriber_id = pg_temp.sub(2)) and not exists (select 1 from public.mailing_lines where subscriber_id = pg_temp.sub(2)), 'effacé';
  update public.mailings set ship_on = current_setting('t.d')::date - 400 where id = pg_temp.v('m');
  perform public.purge_mailings();
  assert not exists (select 1 from public.mailing_lines) and (select sum(amount_cents) from public.mailing_rounds) = b, 'relevé gardé';
  delete from public.tenants where id = pg_temp.v('da');
  assert not exists (select 1 from public.carriers), 'média supprimé';
end $$;
