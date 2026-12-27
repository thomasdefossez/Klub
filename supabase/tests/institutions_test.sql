-- Accès institutions : droits, domaines, places, coupure immédiate, isolation, effacement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000032a1','ida@i.fr'), ('00000000-0000-0000-0000-0000000032b1','bob@b.fr'), ('00000000-0000-0000-0000-0000000032c1','lit@i.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); if u <> '' then execute 'set role authenticated'; end if; end $$;
create or replace function pg_temp.refused(q text, why text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if position(why in sqlerrm) = 0 then raise exception 'refus inattendu pour % : %', q, sqlerrm; end if;
    return;
  end;
  raise exception 'autorisé à tort : %', q;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1');
select public.create_tenant('Ida Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032b1');
select public.create_tenant('Bob Mag', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000032c1', 'viewer');
select set_config('t.ta', :'ta', false), set_config('t.tb', :'tb', false), set_config('t.d', public.paris_today()::text, false);
create or replace function pg_temp.save(t text, id text, doms text, seats text default 'null', d int default 100) returns text language sql as $$
  select format('select public.institution_save(%L, %L, ''Univ'', %L, ''Zoe'', '''', %L, %s, %L)', current_setting('t.' || t), nullif(id, ''), 'contact' || md5(doms) || '@univ.fr', doms, seats, current_setting('t.d')::date + d) $$;

-- I1. Sans l'option, puis un lecteur seul, puis le voisin : refusés
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1');
select pg_temp.refused(pg_temp.save('ta', '', '{univ.fr}'), 'forbidden');
select pg_temp.refused(format('select * from public.institution_list(%L, ''{}'')', :'ta'), 'forbidden');
reset role;
do $$ begin assert (select available from public.klubo_options where key = 'institutions'), 'option vendable'; end $$;
insert into public.tenant_options(tenant_id, option_key, state) values (:'ta', 'institutions', 'gift'), (:'tb', 'institutions', 'gift')
  on conflict (tenant_id, option_key) do update set state = 'gift', ends_on = null;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032c1');
select pg_temp.refused(pg_temp.save('ta', '', '{univ.fr}'), 'forbidden');
do $$ begin assert (select count(*) from public.institution_list(current_setting('t.ta')::uuid, '{}')) = 0, 'un lecteur peut voir la liste'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032b1');
select pg_temp.refused(pg_temp.save('ta', '', '{univ.fr}'), 'forbidden');
select pg_temp.refused(format('select * from public.institution_list(%L, ''{}'')', :'ta'), 'forbidden');
reset role;

-- I2. Saisie : domaines publics, mal écrits, vides, déjà pris, date passée
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1');
select pg_temp.refused(pg_temp.save('ta', '', d), 'public domain') from unnest(array['{gmail.com}', '{univ.fr,Yahoo.co.uk}', '{outlook.fr}', '{laposte.net}', '{orange.fr}', '{proton.me}', '{gmx.de}']) d;
select pg_temp.refused(pg_temp.save('ta', '', d), 'violates check') from unnest(array['{univ}', '{a@univ.fr}', '{-x.fr}', '{univ.fr/x}']) d;
select pg_temp.refused(pg_temp.save('ta', '', '{}'), 'domains');
select pg_temp.refused(pg_temp.save('ta', '', '{univ.fr}', 'null', -1), 'date');
select pg_temp.refused(pg_temp.save('ta', '', '{univ.fr}', '0'), 'violates check');
select public.institution_save(:'ta', null, ' Université ', ' Contact@Univ.fr', 'Zoe', '', '{ Univ.fr ,etu.univ.fr,univ.fr}', 2, current_setting('t.d')::date) as i1 \gset
select set_config('t.i1', :'i1', false);
select pg_temp.refused(pg_temp.save('ta', '', '{autre.fr,univ.fr}'), 'domain taken');
do $$ declare r record; begin
  select l.*, s.org_name, s.kind, s.email, s.status into strict r from public.subscribers s, public.institution_list(s.tenant_id, array[s.id]) l where s.id = current_setting('t.i1')::uuid;
  assert r.org_name = 'Université' and r.kind = 'organization' and r.email = 'contact@univ.fr' and r.status = 'active' and r.domains = array['etu.univ.fr', 'univ.fr'] and r.seats = 2 and r.readers = 0 and r.reads_30 = 0, 'licence : ' || r::text;
end $$;

-- I3. Rien en direct, ni les fonctions du serveur, ni la licence du voisin
do $$ declare q text; begin
  foreach q in array array['select * from public.institutions', 'select * from public.institution_domains', 'select * from public.institution_readers', 'select * from public.institution_reads',
    'update public.institutions set seats = null', 'select public.institution_join(''' || current_setting('t.ta') || ''', ''a@univ.fr'')',
    'select * from public.institution_access(''' || current_setting('t.ta') || ''', gen_random_uuid())', 'select public.institution_code(''' || current_setting('t.ta') || ''', ''a@univ.fr'')',
    'select * from public.institution_live(''' || current_setting('t.ta') || ''')', 'select public.institution_offered(''' || current_setting('t.ta') || ''')', 'select public.purge_institutions()']
  loop
    begin execute q; raise exception 'autorisé à tort : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
set role anon;
select pg_temp.refused(format('select * from public.institution_list(%L, ''{}'')', :'ta'), 'permission denied');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032b1');
select pg_temp.refused(pg_temp.save('tb', :'i1', '{pirate.fr}'), 'not found');
select public.institution_extend(:'tb', :'i1');
select public.institution_save(:'tb', null, 'La même', 'contact@univ.fr', '', '', '{univ.fr}', null, current_setting('t.d')::date + 10) as i2 \gset
reset role;
do $$ begin assert (select ends_on = public.paris_today() from public.institutions where tenant_id = current_setting('t.ta')::uuid), 'le voisin ne prolonge rien'; end $$;

-- I4. Lecteurs : reconnus par la fin exacte de l'e-mail, une place chacun, complet ensuite
select pg_temp.as_user('');
do $$ declare t uuid := current_setting('t.ta')::uuid; a uuid; b uuid; r record; begin
  assert public.institution_offered(t), 'proposée';
  assert public.institution_code(t, 'A@Univ.fr') = 'yes', 'code envoyé';
  assert public.institution_code(t, 'a@pasuniv.fr') is null and public.institution_code(t, 'a@x.univ.fr') is null and public.institution_code(t, 'a@univ.fr.pirate.fr') is null, 'fin exacte';
  assert (select count(*) from public.institution_join(t, 'a@ailleurs.fr')) = 0, 'inconnu';
  select reader_id into a from public.institution_join(t, 'a@univ.fr');
  select reader_id into b from public.institution_join(t, 'A@UNIV.FR');
  assert a is not null and a = b, 'même personne, une place';
  select reader_id into b from public.institution_join(t, 'b@etu.univ.fr');
  assert b is not null and b <> a, 'deuxième place';
  select count(*) as n, max(reader_id::text) as id into r from public.institution_join(t, 'c@univ.fr');
  assert r.n = 1 and r.id is null, 'complet';
  assert public.institution_code(t, 'c@univ.fr') = 'yes', 'complet : on ne le dit qu''après le code';
  assert not exists (select 1 from public.institution_readers x where x::text like '%@%'), 'aucun e-mail en clair';
  perform set_config('t.a', a::text, false), set_config('t.b', b::text, false);

  -- I5. Accès et articles lus ; le jeton d'un média ne vaut rien chez l'autre
  select * into strict r from public.institution_access(t, a, true); assert r.open and r.name = 'Université', 'ouvert le dernier jour';
  perform public.institution_access(t, a, true); perform public.institution_access(t, a);
  assert (select sum(n) from public.institution_reads) = 2, 'deux articles lus';
  assert not exists (select 1 from public.institution_access(current_setting('t.tb')::uuid, a, true)), 'pas chez le voisin';
end $$;
-- Trop de codes sur un même domaine
insert into public.reader_codes(tenant_id, email, code_hash, expires_at) select :'ta', n || '@univ.fr', repeat('0', 64), now() from generate_series(1, 500) n;
do $$ begin assert public.institution_code(current_setting('t.ta')::uuid, 'z@univ.fr') = 'busy' and public.institution_code(current_setting('t.ta')::uuid, 'z@etu.univ.fr') = 'yes', 'limite par domaine'; end $$;
delete from public.reader_codes where tenant_id = :'ta';

-- I6. Couper, laisser finir, arrêter l'option : fermé tout de suite, rouvert sans nouvelle connexion
create or replace function pg_temp.open() returns boolean language sql as $$ select open from public.institution_access(current_setting('t.ta')::uuid, current_setting('t.a')::uuid) $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1'); update public.subscribers set status = 'paused' where id = :'i1'; reset role; select pg_temp.as_user('');
do $$ begin
  assert not pg_temp.open() and not public.institution_offered(current_setting('t.ta')::uuid) and public.institution_code(current_setting('t.ta')::uuid, 'a@univ.fr') is null, 'suspendue';
  assert (select count(*) from public.institution_join(current_setting('t.ta')::uuid, 'a@univ.fr')) = 0, 'plus d''entrée';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1'); update public.subscribers set status = 'active' where id = :'i1'; reset role; select pg_temp.as_user('');
do $$ begin assert pg_temp.open(), 'rétablie'; end $$;
update public.institutions set ends_on = public.paris_today() - 1 where subscriber_id = :'i1';
do $$ begin assert not pg_temp.open(), 'finie'; end $$;
select public.purge_institutions();
do $$ begin assert (select status = 'cancelled' from public.subscribers where id = current_setting('t.i1')::uuid), 'licence finie : ne compte plus'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1');
select public.institution_extend(:'ta', :'i1'), public.institution_extend(:'ta', :'i1'); reset role; select pg_temp.as_user('');
do $$ begin
  assert pg_temp.open(), 'prolongée';
  assert (select ends_on from public.institutions where subscriber_id = current_setting('t.i1')::uuid) = (public.paris_today() + interval '1 year')::date, 'un an depuis aujourd''hui, une seule fois';
end $$;
update public.tenant_options set ends_on = public.paris_today() where tenant_id = :'ta' and option_key = 'institutions';
do $$ begin assert not pg_temp.open(), 'option arrêtée'; end $$;
update public.tenant_options set ends_on = null where tenant_id = :'ta' and option_key = 'institutions';

-- I7. Retirer un domaine retire ses lecteurs et libère les places ; les autres gardent l'accès
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1');
select public.institution_save(:'ta', :'i1', 'Université', 'contact@univ.fr', 'Zoe', 'Roy', '{univ.fr,campus.fr}', 2, current_setting('t.d')::date + 30);
reset role; select pg_temp.as_user('');
do $$ begin
  assert pg_temp.open() and not exists (select 1 from public.institution_access(current_setting('t.ta')::uuid, current_setting('t.b')::uuid)), 'lecteurs du domaine retiré';
  assert (select reader_id from public.institution_join(current_setting('t.ta')::uuid, 'c@campus.fr')) is not null, 'place libérée';
end $$;

-- I8. Anonymiser un abonné efface sa place ; 90 jours sans connexion aussi
insert into public.subscribers(id, tenant_id, email) values ('00000000-0000-0000-0000-000000320001', :'ta', 'a@univ.fr');
select public.anonymize_subscriber(:'ta', '00000000-0000-0000-0000-000000320001', '00000000-0000-0000-0000-0000000032a1');
do $$ begin assert (select count(*) from public.institution_readers where tenant_id = current_setting('t.ta')::uuid) = 1, 'place effacée'; end $$;
update public.institution_readers set last_login_at = now() - interval '91 days';
insert into public.institution_reads select id, public.paris_today() - 401, 5 from public.institutions where subscriber_id = :'i1';
select public.purge_institutions();
do $$ begin
  assert (select count(*) from public.institution_readers) = 0, 'lecteurs absents retirés';
  assert (select count(*) from public.institution_reads) = 1, 'vieux chiffres effacés';
end $$;

-- I9. Le contact peut aussi s'abonner pour lui-même. Un membre ne change pas le type directement ; un individuel n'a pas de licence
insert into public.subscribers(tenant_id, email) values (:'ta', 'contact@univ.fr');
select pg_temp.as_user('00000000-0000-0000-0000-0000000032a1');
select pg_temp.refused('update public.subscribers set kind = ''individual'', org_name = null', 'permission denied');
select pg_temp.refused(format('select public.institution_save(%L, null, ''Autre'', ''contact@univ.fr'', null, null, ''{autre.fr}'', null, %L)', :'ta', current_setting('t.d')), 'email taken');
select pg_temp.refused(format('select public.institution_save(%L, null, ''Autre'', ''pas un mail'', null, null, ''{autre.fr}'', null, %L)', :'ta', current_setting('t.d')), 'email');
select pg_temp.refused(format('select public.institution_save(%L, %L, ''X'', ''x@univ.fr'', null, null, ''{autre.fr}'', null, %L)', :'ta', (select id from public.subscribers where email = 'contact@univ.fr' and kind = 'individual'), current_setting('t.d')), 'not found');
-- Résiliée à la main : changer la licence ne la réactive pas
update public.subscribers set status = 'cancelled' where id = :'i1';
select public.institution_save(:'ta', :'i1', 'Université', 'contact@univ.fr', '', '', '{univ.fr}', null, current_setting('t.d')::date + 90);
do $$ begin assert (select status = 'cancelled' from public.subscribers where id = current_setting('t.i1')::uuid), 'reste résiliée'; end $$;
reset role;

-- I10. Anonymiser l'organisation efface son nom, son contact et sa licence
select public.anonymize_subscriber(:'ta', :'i1', '00000000-0000-0000-0000-0000000032a1');
do $$ begin
  assert (select org_name is null and email like 'anonyme-%' and first_name is null from public.subscribers where id = current_setting('t.i1')::uuid), 'organisation effacée';
  assert (select count(*) from public.institutions where tenant_id = current_setting('t.ta')::uuid) + (select count(*) from public.institution_domains where tenant_id = current_setting('t.ta')::uuid) = 0, 'licence effacée';
  assert (select array_agg(distinct action order by action) from public.audit_log where tenant_id = current_setting('t.ta')::uuid and action like 'organization.%')
    = array['organization.created', 'organization.extended', 'organization.updated'], 'journal';
end $$;
\echo Accès institutions : OK
