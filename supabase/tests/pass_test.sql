-- Pass commun : accord de chaque média, étanchéité, calcul des parts, billets, mois arrêtés. (Éditeur : compte de editor_test.sql.)
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000075a1','ana@a.fr'), ('00000000-0000-0000-0000-0000000075b1','ben@b.fr'), ('00000000-0000-0000-0000-0000000075c1','cat@c.fr'), ('00000000-0000-0000-0000-0000000075a2','lit@a.fr');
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
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1'); select public.create_tenant('Ana Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075b1'); select public.create_tenant('Ben Mag', 'media') as tb \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075c1'); select public.create_tenant('Cat Mag', 'media') as tc \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000075a2', 'viewer');
update public.tenants set vat_bps = 210 where id = :'ta';
update public.tenants set vat_bps = 2000 where id = :'tb';
select set_config('t.ta', :'ta', false), set_config('t.tb', :'tb', false), set_config('t.tc', :'tc', false);

-- P1. L'éditeur prépare ; valeurs folles refusées ; aucun état « ouvert » possible
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_pass_save(null, ' Pass indé ', 1000, 1500, 25) as p \gset
select set_config('t.p', :'p', false);
select pg_temp.refused('select public.admin_pass_save(null, ''X1'', 50, 1500, 25)', 'violates check');
select pg_temp.refused('select public.admin_pass_save(null, ''X1'', 1000, 6000, 25)', 'violates check');
select pg_temp.refused('select public.admin_pass_save(null, ''X1'', 1000, 1500, 101)', 'violates check');
select pg_temp.refused(format('select public.admin_pass_state(%L, ''open'')', :'p'), 'violates check');
select public.admin_pass_invite(:'p', :'ta'), public.admin_pass_invite(:'p', :'tb');
select public.admin_pass_state(:'p', 'test');
reset role;

-- P2. Un média non invité ne voit rien ; seul le propriétaire répond, sur les règles vues, avec une TVA et une adresse https
select pg_temp.as_user('00000000-0000-0000-0000-0000000075c1');
do $$ begin assert public.pass_media(current_setting('t.tc')::uuid) = '[]', 'pass visible sans invitation'; end $$;
select pg_temp.refused(format('select public.pass_answer(%L, %L, 1, true, ''https://c.fr'')', :'tc', :'p'), 'not found');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 1, true, ''https://c.fr'')', :'ta', :'p'), 'forbidden');
select pg_temp.refused(format('select public.pass_media(%L)', :'ta'), 'forbidden');
select pg_temp.refused(format('select * from public.pass_media_shares(%L, %L)', :'ta', :'p'), 'forbidden');
select pg_temp.refused(format('select * from public.pass_media_readers(%L, %L)', :'ta', :'p'), 'forbidden');
select pg_temp.refused(format('select public.pass_leave(%L, %L)', :'ta', :'p'), 'forbidden');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a2');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 1, true, ''https://a.fr'')', :'ta', :'p'), 'forbidden');
select pg_temp.refused(format('select * from public.pass_media_readers(%L, %L)', :'ta', :'p'), 'forbidden');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 2, true, ''https://a.fr'')', :'ta', :'p'), 'changed');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 1, true, %L)', :'ta', :'p', u), 'site') from unnest(array['http://a.fr', 'javascript:alert(1)', 'https://a.fr/#x', 'https://moi@a.fr', '']) u;
select public.pass_answer(:'ta', :'p', 1, true, 'https://a.fr/');
do $$ declare j jsonb := public.pass_media(current_setting('t.ta')::uuid)->0; begin
  assert j->>'state' = 'accepted' and j->>'name' = 'Pass indé' and j->'others' = '[]', 'un invité sans réponse reste caché : ' || j::text;
end $$;
reset role;
do $$ begin assert (select target from public.audit_log where action = 'pass.accepted') like 'Pass indé v1, 1000 c%1500 bps%25 %', 'journal'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075b1');
select public.pass_answer(:'tb', :'p', 1, false, null);
select pg_temp.refused(format('select public.pass_answer(%L, %L, 1, true, ''https://b.fr'')', :'tb', :'p'), 'vat');
reset role;
update public.tenants set vat_bps = 210 where id = :'tb';
select pg_temp.as_user('00000000-0000-0000-0000-0000000075b1');
select public.pass_answer(:'tb', :'p', 1, true, 'https://b.fr/une');
reset role;
-- sans TVA choisie, ou à un autre taux que le pass
insert into public.pass_members(pass_id, tenant_id) values (:'p', :'tc');
select pg_temp.as_user('00000000-0000-0000-0000-0000000075c1');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 1, true, ''https://c.fr'')', :'tc', :'p'), 'vat');
reset role;

-- P3. Rien en direct : ni tables, ni fonctions du serveur ou de l'éditeur, pour un média, un éditeur sans code et un inconnu
create or replace function pg_temp.closed(who text) returns void language plpgsql as $$
declare q text; begin
  for q in select format('select * from public.%I', t) from unnest(array['media_passes', 'pass_members', 'pass_readers', 'pass_access', 'pass_reads', 'pass_closings', 'pass_codes']) t
    union all select format('delete from public.%I', t) from unnest(array['pass_members', 'pass_closings']) t
    union all select format('select public.%I(%s)', p.proname, (select string_agg('null::' || format_type(a, null), ',') from unnest(p.proargtypes::oid[]) a))
      from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'pass\_%' or p.proname like 'admin\_pass%')
  loop
    begin execute q; raise exception '% : autorisé à tort : %', who, q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1'); select pg_temp.closed('média'); reset role;
select set_config('request.jwt.claims', '{"aal":"aal1"}', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5'); select pg_temp.closed('éditeur sans code'); reset role;
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);
set role anon; select pg_temp.closed('inconnu'); reset role;

-- P4. Codes : adresse inconnue notée sans code, cinq envois par heure, cinq essais, une seule fois
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_pass_reader(:'p', e) from unnest(array['R1@x.fr', 'r2@x.fr', 'r3@x.fr', 'r1@x.fr']) e;
reset role; select pg_temp.as_user('');
do $$ declare p uuid := current_setting('t.p')::uuid; h text := repeat('a', 64); w text := repeat('b', 64); r uuid; begin
  assert (select count(*) from public.pass_readers) = 3, 'pas de doublon';
  assert public.pass_code_new(p, 'inconnu@x.fr', h) = 'no' and public.pass_code_spend(p, 'inconnu@x.fr', h) is null and public.pass_code_spend(p, 'inconnu@x.fr', null) is null, 'inconnu';
  assert not exists (select 1 from public.pass_codes c where c::text like '%@%'), 'aucun e-mail en clair';
  assert public.pass_code_new(p, 'r1@X.fr', h) = 'yes', 'connu';
  assert public.pass_code_spend(p, 'r1@x.fr', w) is null, 'mauvais code';
  r := public.pass_code_spend(p, 'r1@x.fr', h);
  assert r = (select id from public.pass_readers where email = 'r1@x.fr'), 'bon code';
  assert public.pass_code_spend(p, 'r1@x.fr', h) is null, 'une seule fois';
  perform public.pass_code_new(p, 'r1@x.fr', h);
  for i in 1..5 loop perform public.pass_code_spend(p, 'r1@x.fr', w); end loop;
  assert public.pass_code_spend(p, 'r1@x.fr', h) is null, 'cinq essais';
  for i in 1..3 loop perform public.pass_code_new(p, 'r1@x.fr', h); end loop;
  assert public.pass_code_new(p, 'r1@x.fr', h) = 'busy', 'limite d''envois';
  update public.pass_codes set created_at = now() - interval '11 minutes';
  assert public.pass_code_spend(p, 'r1@x.fr', h) is null, 'dix minutes';
end $$;

-- P5. Billets : pour le bon média, une fois, deux minutes. Un numéro différent chez chaque média
do $$ declare p uuid := current_setting('t.p')::uuid; a uuid := current_setting('t.ta')::uuid; b uuid := current_setting('t.tb')::uuid; r1 uuid := (select id from public.pass_readers where email = 'r1@x.fr'); x uuid; y uuid; h text := repeat('c', 64); begin
  assert public.pass_ticket(p, r1, current_setting('t.tc')::uuid, h) is null, 'média sans accord';
  assert public.pass_ticket(p, gen_random_uuid(), a, h) is null, 'lecteur inconnu';
  assert public.pass_ticket(p, r1, a, h) = 'https://a.fr/', 'adresse du site';
  assert public.pass_ticket_use(b, h) is null, 'billet d''un autre média';
  x := public.pass_ticket_use(a, h);
  assert x is not null and public.pass_ticket_use(a, h) is null, 'une seule fois';
  perform public.pass_ticket(p, r1, b, h);
  update public.pass_access set ticket_until = now() - interval '1 second' where tenant_id = b;
  assert public.pass_ticket_use(b, h) is null, 'périmé';
  perform public.pass_ticket(p, r1, b, h);
  y := public.pass_ticket_use(b, h);
  assert x <> y and r1 not in (x, y), 'numéros sans lien';
  assert public.pass_check(a, x) and public.pass_check(b, x) is null and public.pass_check(a, r1) is null, 'jeton d''un seul média';
  perform public.pass_check(a, x, true); perform public.pass_check(a, x, true);
  assert (select count(*) from public.pass_reads) = 1, 'un jour compte une fois';
  perform set_config('t.x', x::text, false);
end $$;

-- P6. E-mail donné à un seul média, repris quand on veut
select public.pass_share(:'p', (select id from public.pass_readers where email = 'r1@x.fr'), :'ta', true);
select public.pass_share(:'p', (select id from public.pass_readers where email = 'r1@x.fr'), :'tc', true); -- sans accord : rien
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1');
do $$ begin assert (select array_agg(email) from public.pass_media_readers(current_setting('t.ta')::uuid, current_setting('t.p')::uuid)) = array['r1@x.fr'], 'A le voit'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075b1');
do $$ begin assert (select count(*) from public.pass_media_readers(current_setting('t.tb')::uuid, current_setting('t.p')::uuid)) = 0, 'B ne le voit pas';
  assert (select count(*) from public.pass_media_shares(current_setting('t.tb')::uuid, current_setting('t.p')::uuid)) = 1, 'B ne voit que sa part'; end $$;
reset role; select pg_temp.as_user('');
select public.pass_share(:'p', (select id from public.pass_readers where email = 'r1@x.fr'), :'ta', false);
do $$ begin assert not exists (select 1 from public.pass_access where shared_at is not null), 'repris'; end $$;

-- P7. Parts. Prix 10 €, 25 % à égalité, 2 médias. r1 : A 3 jours, B 1. r2 : rien lu. r3 : B seul.
delete from public.pass_reads;
insert into public.pass_access(pass_id, reader_id, tenant_id) select :'p', r.id, t from public.pass_readers r, unnest(array[:'ta', :'tb']::uuid[]) t on conflict do nothing;
insert into public.pass_reads select a.id, date_trunc('month', public.paris_today())::date + d
  from public.pass_access a join public.pass_readers r on r.id = a.reader_id, generate_series(0, 2) d
  where (r.email = 'r1@x.fr' and (a.tenant_id = :'ta' or d = 0)) or (r.email = 'r3@x.fr' and a.tenant_id = :'tb' and d < 2);
do $$ declare a record; b record; d date := public.paris_today(); begin
  select * into a from public.pass_month(current_setting('t.p')::uuid, d) where tenant_id = current_setting('t.ta')::uuid;
  select * into b from public.pass_month(current_setting('t.p')::uuid, d) where tenant_id = current_setting('t.tb')::uuid;
  -- r1 : 125 + 750*3/4 = 687,5 et 312,5 ; r2 : 500 / 500 ; r3 : 125 / 875
  assert a.gross_cents + b.gross_cents = 3000, 'tout est réparti';
  assert a.gross_cents in (1312, 1313) and a.readers = 1 and a.days = 3 and a.pass_readers = 3 and a.members = 2, 'part de A : ' || a::text;
  assert b.readers = 2 and b.days = 3, 'part de B : ' || b::text;
  assert a.vat_cents = a.gross_cents - round(a.gross_cents / 1.021) and b.vat_cents = b.gross_cents - round(b.gross_cents / 1.021), 'TVA du pass';
  assert a.commission_cents = round((a.gross_cents - a.vat_cents) * 0.15) and a.due_cents = a.gross_cents - a.vat_cents - a.commission_cents, 'commission sur le HT';
end $$;
-- Somme exacte au centime dans 300 cas tirés au sort
do $$ declare p uuid := current_setting('t.p')::uuid; s bigint; pr integer; begin
  perform setseed(0.42);
  create temp table keep as select * from public.pass_reads;
  update public.tenants set vat_bps = 210 where id = current_setting('t.tc')::uuid;
  update public.pass_members set state = 'accepted', accepted_version = 1, site_url = 'https://c.fr', joined_on = public.paris_today() where tenant_id = current_setting('t.tc')::uuid;
  insert into public.pass_access(pass_id, reader_id, tenant_id) select p, id, current_setting('t.tc')::uuid from public.pass_readers;
  for i in 1..300 loop
    pr := 100 + floor(random() * 5000);
    update public.media_passes set price_cents = pr, equal_percent = floor(random() * 101) where id = p;
    delete from public.pass_reads;
    insert into public.pass_reads select a.id, date_trunc('month', public.paris_today())::date + d from public.pass_access a, generate_series(0, 27) d where random() < 0.2;
    select sum(gross_cents) into s from public.pass_month(p, public.paris_today());
    assert s = 3 * pr, format('cas %s : %s au lieu de %s', i, s, 3 * pr);
  end loop;
  delete from public.pass_reads; insert into public.pass_reads select * from keep;
  update public.media_passes set price_cents = 1000, equal_percent = 25 where id = p;
  delete from public.pass_members where tenant_id = current_setting('t.tc')::uuid;
end $$;

-- P8. Mois arrêté : ne bouge plus. Un changement de règles ferme le pass chez chacun jusqu'à son nouvel accord
update public.pass_members set joined_on = joined_on - interval '1 month' where pass_id = :'p';
update public.pass_readers set added_on = added_on - interval '1 month' where pass_id = :'p';
update public.pass_reads set day = day - interval '1 month';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_pass_save(:'p', 'Pass indé 2', 1000, 1500, 25);
reset role;
do $$ begin assert (select sum(gross_cents) from public.pass_closings) = 3000, 'mois arrêté'; assert public.pass_check(current_setting('t.ta')::uuid, current_setting('t.x')::uuid), 'nom changé : rien à redemander'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_pass_save(:'p', 'Pass indé', 2000, 1500, 25);
do $$ begin
  assert (select sum(gross_cents) from public.admin_pass_month(current_setting('t.p')::uuid, ((now() at time zone 'Europe/Paris')::date - interval '1 month')::date)) = 3000, 'le passé ne change pas';
  assert (select array_agg(state) from public.admin_pass_members(current_setting('t.p')::uuid)) = array['changed', 'changed'], 'accords à redonner';
end $$;
reset role; select pg_temp.as_user('');
do $$ begin assert not public.pass_check(current_setting('t.ta')::uuid, current_setting('t.x')::uuid), 'fermé sans accord'; assert (select count(*) from public.pass_month(current_setting('t.p')::uuid, public.paris_today())) = 0, 'rien compté'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1'); select public.pass_answer(:'ta', :'p', 2, true, 'https://a.fr/'); reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075b1'); select public.pass_answer(:'tb', :'p', 2, true, 'https://b.fr/'); reset role;
do $$ begin assert public.pass_check(current_setting('t.ta')::uuid, current_setting('t.x')::uuid), 'rouvert'; end $$;

-- P8 bis. Un média qui quitte le taux du pass : fermé chez lui, mois finis intacts ; rouvert par un nouvel accord au bon taux
update public.tenants set vat_bps = 2000 where id = :'ta';
do $$ begin
  assert not public.pass_check(current_setting('t.ta')::uuid, current_setting('t.x')::uuid), 'taux changé : fermé';
  assert (select count(*) from public.pass_live(current_setting('t.p')::uuid)) = 1, 'les autres restent';
  assert (select sum(gross_cents) from public.pass_closings) = 3000, 'mois arrêté gardé';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 2, true, ''https://a.fr'')', :'ta', :'p'), 'vat');
reset role;
update public.tenants set vat_bps = 210 where id = :'ta';
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1'); select public.pass_answer(:'ta', :'p', 2, true, 'https://a.fr/'); reset role;

-- P9. Départ : le mois commencé reste compté, puis fermé ; retour sur invitation seulement
select pg_temp.as_user('00000000-0000-0000-0000-0000000075a1');
select public.pass_leave(:'ta', :'p');
select pg_temp.refused(format('select public.pass_answer(%L, %L, 2, true, ''https://a.fr'')', :'ta', :'p'), 'left');
select pg_temp.refused(format('select public.pass_leave(%L, %L)', :'ta', :'p'), 'not found');
reset role; select pg_temp.as_user('');
do $$ begin assert public.pass_check(current_setting('t.ta')::uuid, current_setting('t.x')::uuid) and (select count(*) from public.pass_month(current_setting('t.p')::uuid, public.paris_today())) = 2, 'encore là ce mois-ci'; end $$;
update public.pass_members set ends_on = date_trunc('month', public.paris_today()) where tenant_id = :'ta';
do $$ begin assert not public.pass_check(current_setting('t.ta')::uuid, current_setting('t.x')::uuid) and (select count(*) from public.pass_month(current_setting('t.p')::uuid, public.paris_today())) = 1, 'parti'; end $$;

-- P10. Passage quotidien, brouillon, retrait d'un lecteur, suppression
insert into public.pass_reads values (current_setting('t.x')::uuid, public.paris_today() - 200);
update public.pass_codes set created_at = now() - interval '25 hours';
select public.pass_daily();
do $$ begin assert not exists (select 1 from public.pass_reads where day < public.paris_today() - 130) and not exists (select 1 from public.pass_codes), 'ménage'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select pg_temp.refused(format('select public.admin_pass_delete(%L)', :'p'), 'not found');
select public.admin_pass_remove_reader(id) from public.admin_pass_readers(:'p') where email = 'r1@x.fr';
select public.admin_pass_state(:'p', 'draft');
reset role; select pg_temp.as_user('');
do $$ begin
  assert not exists (select 1 from public.pass_access where id = current_setting('t.x')::uuid), 'lecteur retiré, traces effacées';
  assert (select sum(gross_cents) from public.pass_closings) = 3000, 'mois arrêté gardé';
  assert public.pass_code_new(current_setting('t.p')::uuid, 'r2@x.fr', repeat('a', 64)) is null and public.pass_reader_view(current_setting('t.p')::uuid, (select id from public.pass_readers limit 1)) is null, 'brouillon fermé';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_pass_delete(:'p');
reset role;
do $$ begin assert (select count(*) from public.pass_members) + (select count(*) from public.pass_readers) + (select count(*) from public.pass_closings) = 0, 'tout est supprimé'; end $$;
\echo Pass commun : OK
