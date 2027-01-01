-- Factures électroniques : jetons cachés, isolation, numéros sans trou, anonymisation.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000037a1','eva@f.fr'), ('00000000-0000-0000-0000-0000000037b1','tom@f.fr'), ('00000000-0000-0000-0000-0000000037c1','lit@f.fr'), ('00000000-0000-0000-0000-0000000037d1','ges@f.fr');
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
select pg_temp.as_user('00000000-0000-0000-0000-0000000037a1');
select public.create_tenant('Eva Fact', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037b1');
select public.create_tenant('Tom Fact', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000037c1', 'viewer'), (:'ta', '00000000-0000-0000-0000-0000000037d1', 'manager');
select set_config('t.ta', :'ta', false);
insert into public.subscribers(tenant_id, email) values (:'ta', 'a@f.fr') returning id as a \gset
insert into public.subscribers(tenant_id, email) values (:'tb', 'x@f.fr') returning id as x \gset
select format('select public.einvoice_reserve(gen_random_uuid(), %L, %L, ''Tricatel'', 102100, ''FR76'', current_date + 30)', :'ta', :'a') as reserve \gset

-- F1. Sans compte relié, rien ; puis numéros à la suite, un seul envoi à la fois, numéro rendu si la facture ne part pas
select pg_temp.refused(:'reserve', 'not connected');
insert into public.superpdp_connections(tenant_id, sandbox, company_name, company_number, address, postcode, city, country, secrets)
  values (:'ta', true, 'Burger Queen', '000000002', '809 avenue du Languedoc', '12100', 'Millau', 'FR', 'chiffré');
select pg_temp.refused(format('select public.einvoice_reserve(gen_random_uuid(), %L, %L, ''Tricatel'', 100, ''FR76'', current_date + 30)', :'ta', :'x'), 'not found');
-- Sans IBAN fixé par le média, aucune facture
select pg_temp.refused(:'reserve', 'no iban');
-- L'IBAN : propriétaire ou admin seulement. Un gestionnaire, un lecteur seul ou le voisin ne changent rien (RLS)
select pg_temp.as_user('00000000-0000-0000-0000-0000000037d1');
update public.tenants set einvoice_iban = 'FR7612345678901234567890123' where id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037c1');
update public.tenants set einvoice_iban = 'FR7612345678901234567890123' where id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037b1');
update public.tenants set einvoice_iban = 'FR7612345678901234567890123' where id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037a1');
update public.tenants set einvoice_iban = 'FR7630006000011234567890189' where id = :'ta';
reset role;
do $$ begin assert (select einvoice_iban from public.tenants where id = current_setting('t.ta')::uuid) = 'FR7630006000011234567890189', 'IBAN fixé par la propriétaire seule'; end $$;
:reserve;
select pg_temp.refused(:'reserve', 'einvoices_one_sending');
delete from public.einvoices where status = 'sending';
:reserve;
update public.einvoices set status = 'sent', superpdp_id = 41;
:reserve;
update public.einvoices set status = 'sent', superpdp_id = 42 where status = 'sending';
do $$ begin
  assert (select bool_and(iban = 'FR7630006000011234567890189') from public.einvoices), 'IBAN du média, pas celui passé à la facture';
  assert (select array_agg(number order by seq) from public.einvoices) = array['TEST-' || to_char(public.paris_today(), 'YYYY') || '-0001', 'TEST-' || to_char(public.paris_today(), 'YYYY') || '-0002'], 'numéros à la suite, sans trou';
end $$;
-- Le préfixe : choisi par la propriétaire, pas par un gestionnaire ni par le voisin ; forme vérifiée
select pg_temp.as_user('00000000-0000-0000-0000-0000000037d1');
update public.tenants set einvoice_prefix = 'PIRATE' where id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037b1');
update public.tenants set einvoice_prefix = 'PIRATE' where id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037a1');
select pg_temp.refused(format('update public.tenants set einvoice_prefix = %L where id = %L', p, :'ta'), 'check constraint') from unnest(array['TEST', 'a', 'X', '1AB', 'TROPLONGG', 'A-B']) p;
update public.tenants set einvoice_prefix = 'EVA' where id = :'ta';
reset role;
-- Passage au réel : sa propre suite, avec son préfixe, figé dès cette facture
update public.superpdp_connections set sandbox = false;
:reserve;
do $$ begin assert (select number from public.einvoices where not sandbox) = 'EVA-' || to_char(public.paris_today(), 'YYYY') || '-0001', 'suite réelle à part, avec le préfixe du média'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037a1');
select pg_temp.refused(format('update public.tenants set einvoice_prefix = ''AUTRE'' where id = %L', :'ta'), 'prefix locked');
reset role;
-- Un autre espace de la même entreprise : pas le même préfixe, ni au réglage ni à l'envoi. Une autre entreprise : aucun souci
insert into public.superpdp_connections(tenant_id, sandbox, company_name, company_number, address, postcode, city, country, secrets)
  values (:'tb', false, 'Autre', '000000001', '1 rue du Test', '75001', 'Paris', 'FR', 'chiffré');
update public.tenants set einvoice_iban = 'FR7630006000011234567890189', einvoice_prefix = 'EVA' where id = :'tb';
select format('select public.einvoice_reserve(gen_random_uuid(), %L, %L, ''Tricatel'', 100, ''FR76'', current_date + 30)', :'tb', :'x') as reserve_b \gset
:reserve_b;
do $$ begin assert (select count(*) from public.einvoices where not sandbox and number = 'EVA-' || to_char(public.paris_today(), 'YYYY') || '-0001') = 2, 'deux entreprises, même numéro permis'; end $$;
delete from public.einvoices where tenant_id = :'tb';
update public.superpdp_connections set company_number = '000000002' where tenant_id = :'tb';
select pg_temp.refused(:'reserve_b', 'prefix taken');
update public.tenants set einvoice_prefix = 'TOM' where id = :'tb';
select pg_temp.refused(format('update public.tenants set einvoice_prefix = ''EVA'' where id = %L', :'tb'), 'prefix taken');
:reserve_b;
delete from public.einvoices where tenant_id = :'tb';
delete from public.superpdp_connections where tenant_id = :'tb';

-- F2. Droits : jetons jamais lisibles, écriture par le serveur seulement, rien pour le voisin ni pour un lecteur seul
select pg_temp.as_user('00000000-0000-0000-0000-0000000037a1');
do $$ begin assert (select count(*) from public.einvoices) = 3 and (select company_name from public.superpdp_connections) = 'Burger Queen', 'le média voit les siennes'; end $$;
select pg_temp.refused('select secrets from public.superpdp_connections', 'permission denied');
select pg_temp.refused('delete from public.superpdp_connections', 'permission denied');
select pg_temp.refused('update public.einvoices set status = ''paid''', 'permission denied');
select pg_temp.refused(:'reserve', 'permission denied');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037b1');
do $$ begin assert (select count(*) from public.einvoices) + (select count(company_name) from public.superpdp_connections) = 0, 'rien du voisin'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000037c1');
do $$ begin assert (select count(*) from public.einvoices) = 0, 'caché au lecteur seul'; end $$;
reset role;

-- F3. Anonymiser garde la facture, sans lien vers l'abonné
select public.anonymize_subscriber(:'ta', :'a', '00000000-0000-0000-0000-0000000037a1');
do $$ begin assert (select count(*) from public.einvoices where subscriber_id is null) = 3, 'factures gardées, lien coupé'; end $$;
delete from public.tenants where id in (:'ta', :'tb');
select 'einvoices ok';
