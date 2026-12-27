-- Payeur et bénéficiaire : droits, isolation, partage entre abonnés, effacement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000033a1','eva@e.fr'), ('00000000-0000-0000-0000-0000000033b1','tom@t.fr'), ('00000000-0000-0000-0000-0000000033c1','lit@e.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.refused(q text, why text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if position(why in sqlerrm) = 0 then raise exception 'refus inattendu pour % : %', q, sqlerrm; end if;
    return;
  end;
  raise exception 'autorisé à tort : %', q;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000033a1');
select public.create_tenant('Eva Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000033b1');
select public.create_tenant('Tom Mag', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000033c1', 'viewer');
insert into public.subscribers(tenant_id, email) values (:'ta', 'a@e.fr') returning id as a \gset
insert into public.subscribers(tenant_id, email) values (:'ta', 'b@e.fr') returning id as b \gset
insert into public.subscribers(tenant_id, email) values (:'tb', 'x@t.fr') returning id as x \gset
select set_config('t.ta', :'ta', false), set_config('t.a', :'a', false), set_config('t.b', :'b', false);

-- P1. Créer, partager, modifier
select pg_temp.as_user('00000000-0000-0000-0000-0000000033a1');
select public.payer_save(:'ta', :'a', null, ' Groupe Lacs ', 'Compta@Lacs.fr', '', '1 quai du Lac', '73282932000074', 'FR44732829320');
select id as p from public.payers \gset
select public.payer_choose(:'ta', :'b', :'p');
select public.payer_save(:'ta', :'b', :'p', 'Groupe Lacs', 'factures@lacs.fr', 'Zoe', null, '732829320', '');
do $$ begin
  assert (select (name, email, contact, address, siren, vat_number) is not distinct from ('Groupe Lacs'::text, 'factures@lacs.fr'::text, 'Zoe'::text, null::text, '732829320'::text, null::text) from public.payers), 'payeur modifié';
  assert (select count(*) from public.subscribers where payer_id is not null) = 2, 'un payeur, deux bénéficiaires';
end $$;
-- P2. Refus : saisie, écriture directe, autre média, lecteur seul
select pg_temp.refused(format('select public.payer_save(%L, %L, null, ''X'', ''pas un mail'', '''', '''', '''', '''')', :'ta', :'a'), 'violates check');
select pg_temp.refused(format('select public.payer_save(%L, %L, null, ''X'', ''x@e.fr'', '''', '''', ''123'', '''')', :'ta', :'a'), 'violates check');
select pg_temp.refused('update public.payers set name = ''x''', 'permission denied');
select pg_temp.refused('update public.subscribers set payer_id = null', 'permission denied');
select pg_temp.refused(format('select public.payer_sweep(%L)', :'p'), 'permission denied');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000033b1');
select pg_temp.refused(format('select public.payer_choose(%L, %L, %L)', :'tb', :'x', :'p'), 'violates foreign key');
select pg_temp.refused(format('select public.payer_choose(%L, %L, null)', :'ta', :'a'), 'forbidden');
select pg_temp.refused(format('select public.payer_choose(%L, %L, null)', :'tb', :'a'), 'not found');
select pg_temp.refused(format('select public.payer_save(%L, %L, %L, ''X'', ''x@t.fr'', '''', '''', '''', '''')', :'tb', :'x', :'p'), 'not found');
do $$ begin assert (select count(*) from public.payers) = 0, 'rien du voisin'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000033c1');
do $$ begin assert (select count(*) from public.payers) = 0, 'coordonnées cachées au lecteur seul'; end $$;
select pg_temp.refused(format('select public.payer_choose(%L, %L, null)', :'ta', :'a'), 'forbidden');
reset role;
-- P3. Il disparaît quand il ne paie plus pour personne, y compris par anonymisation
select pg_temp.as_user('00000000-0000-0000-0000-0000000033a1');
select public.payer_choose(:'ta', :'a', null);
do $$ begin assert (select count(*) from public.payers) = 1, 'paie encore pour b'; end $$;
reset role;
select public.anonymize_subscriber(:'ta', :'b', '00000000-0000-0000-0000-0000000033a1');
do $$ begin assert (select count(*) from public.payers where tenant_id = current_setting('t.ta')::uuid) = 0, 'payeur effacé'; end $$;
-- P4. Papier : l'exemplaire part à l'organisation, à son nom et à son adresse ; le payeur n'y change rien
insert into public.tenant_options(tenant_id, option_key, state) values (:'ta', 'institutions', 'gift'), (:'ta', 'print', 'gift') on conflict (tenant_id, option_key) do update set state = 'gift', ends_on = null;
insert into public.offers(tenant_id, kind, price_cents, print) values (:'ta', 'year', 5000, true) returning id as o \gset
insert into public.mailings(tenant_id, title, ship_on) values (:'ta', 'N1', public.paris_today()) returning id as m \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000033a1');
select public.institution_save(:'ta', null, 'Bibliothèque', 'biblio@lacs.fr', 'Zoe', 'Roy', '{lacs.fr}', null, current_date + 30, :'o') as org \gset
select public.payer_save(:'ta', :'org', null, 'Mairie', 'compta@mairie.fr', '', 'Place du Marché', '', '');
reset role;
insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, status) values (:'org', :'ta', '3 rue des Livres', '74000', 'Annecy', 'ok');
select set_config('t.m', :'m', false);
do $$ begin
  assert (select (recipient, line1, reason) is not distinct from ('Bibliothèque'::text, '3 rue des Livres'::text, null::text) from public.mailing_pool(current_setting('t.m')::uuid) where email = 'biblio@lacs.fr'), 'servie à son nom';
end $$;
-- P5. Numéros : le média et l'organisation ; ni une personne, ni un lecteur seul, ni le voisin
select pg_temp.as_user('00000000-0000-0000-0000-0000000033a1');
update public.tenants set legal_name = 'Eva Presse SAS', siren = '732829320', vat_number = 'FR44732829320' where id = :'ta';
update public.subscribers set siren = '73282932000074' where id = :'org';
select pg_temp.refused(format('update public.subscribers set siren = ''732829320'' where id = %L', :'a'), 'violates check');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000033c1');
update public.tenants set siren = null where id = :'ta';
update public.subscribers set siren = null where id = :'org';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000033b1');
update public.tenants set siren = null where id = :'ta';
update public.subscribers set siren = null where id = :'org';
reset role;
select set_config('t.org', :'org', false);
do $$ begin
  assert (select legal_name = 'Eva Presse SAS' and siren = '732829320' and vat_number = 'FR44732829320' from public.tenants where id = current_setting('t.ta')::uuid), 'numéros du média gardés';
  assert (select siren = '73282932000074' from public.subscribers where id = current_setting('t.org')::uuid), 'numéro de l''organisation gardé';
end $$;
select public.anonymize_subscriber(:'ta', :'org', '00000000-0000-0000-0000-0000000033a1');
do $$ begin assert (select siren is null from public.subscribers where id = current_setting('t.org')::uuid), 'effacé avec l''organisation'; end $$;
\echo Payeurs : OK
