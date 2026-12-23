-- Options payantes : qui peut activer, ce qui est facturé, et l'étanchéité entre médias.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000001ac7','editeur7@klubo.fr'),
 ('00000000-0000-0000-0000-000000001bc7','olga@o.fr'),
 ('00000000-0000-0000-0000-000000001cc7','paul@o.fr'),
 ('00000000-0000-0000-0000-000000001dc7','rival@r.fr');
insert into public.platform_admins(user_id) values ('00000000-0000-0000-0000-000000001ac7');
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
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);

select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
select public.create_tenant('Olga Mag', 'media') as tn \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000001dc7');
select public.create_tenant('Rival Mag', 'media') as tr \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tn', '00000000-0000-0000-0000-000000001cc7', 'admin');
select set_config('t.tn', :'tn', false), set_config('t.tr', :'tr', false);

-- O1. Au départ : tout est caché, sans prix, et rien n'est ouvert
select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
do $$ begin
  assert (select count(*) from public.option_catalog() where mode = 'off' and price_cents is null) = 4, 'catalogue vide au départ';
  assert not public.has_option(current_setting('t.tn')::uuid, 'onboarding'), 'rien ouvert';
end $$;
-- O2. Un média ne peut rien écrire directement ni appeler les fonctions de l'éditeur ou du serveur
do $$ declare q text; begin
  foreach q in array array[
    'select * from public.klubo_options', 'update public.klubo_options set price_cents = 100',
    'insert into public.tenant_options(tenant_id, option_key, state) values (''' || current_setting('t.tn') || ''', ''segments'', ''gift'')',
    'update public.tenant_options set state = ''gift''', 'delete from public.klubo_charges', 'update public.klubo_invoices set status = ''paid''',
    'insert into public.klubo_billing(tenant_id, customer_id, method_label) values (''' || current_setting('t.tn') || ''', ''cus_x'', ''x'')',
    'select customer_id from public.klubo_billing', 'select lines from public.klubo_invoices',
    'select * from public.admin_options()', 'select public.admin_save_option(''segments'',''incl'',null)',
    'select public.admin_client_options(''' || current_setting('t.tn') || ''')', 'select public.admin_set_option(''' || current_setting('t.tn') || ''',''onboarding'',''gift'')',
    'select public.billing_prepare(''' || current_setting('t.tn') || ''', ''2027-01-01'', 0, ''[]'', 1, ''{}'', false)']
  loop
    begin execute q; raise exception 'autorisé à tort : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform public.has_option(gen_random_uuid(), 'segments'); raise exception 'anon autorisé'; exception when insufficient_privilege then null; end;
  begin perform public.option_catalog(); raise exception 'anon autorisé'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- O3. L'éditeur fixe les prix. Une option pas encore construite reste invendable.
select pg_temp.as_user('00000000-0000-0000-0000-000000001ac7');
select pg_temp.refused('select public.admin_save_option(''segments'',''paid'',null)', 'price required');
select public.admin_save_option('segments', 'paid', 3100);
select public.admin_save_option('onboarding', 'paid', 50000);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
select pg_temp.refused(format('select public.option_activate(%L, ''segments'', 3100)', :'tn'), 'not for sale');
reset role;
update public.klubo_options set available = true where key in ('segments', 'institutions');

-- O4. Activation : propriétaire seulement, moyen de paiement obligatoire, prix affiché identique, pas chez le voisin
select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
select pg_temp.refused(format('select public.option_activate(%L, ''segments'', 3100)', :'tn'), 'no payment method');
reset role;
insert into public.klubo_billing(tenant_id, customer_id, method_label) values (:'tn', 'cus_olga', 'Visa 4242'), (:'tr', 'cus_rival', 'Visa 1111');
select pg_temp.as_user('00000000-0000-0000-0000-000000001cc7');
select pg_temp.refused(format('select public.option_activate(%L, ''segments'', 3100)', :'tn'), 'forbidden');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
select pg_temp.refused(format('select public.option_activate(%L, ''segments'', 100)', :'tn'), 'price changed');
select pg_temp.refused(format('select public.option_activate(%L, ''segments'', 3100)', :'tr'), 'forbidden');
select pg_temp.refused(format('select public.option_activate(%L, ''institutions'', null)', :'tn'), 'not for sale');
select public.option_activate(:'tn', 'segments', 3100);
select public.option_activate(:'tn', 'segments', 3100); -- double clic
do $$ declare d int := public_days.d from (select extract(day from (date_trunc('month', (now() at time zone 'Europe/Paris')) + interval '1 month - 1 day'))::int as d) public_days;
  left_days int := d - extract(day from now() at time zone 'Europe/Paris')::int + 1; begin
  assert public.has_option(current_setting('t.tn')::uuid, 'segments'), 'option ouverte';
  assert not public.has_option(current_setting('t.tr')::uuid, 'segments'), 'un membre ne lit pas les options du voisin';
  assert (select array_agg(amount_cents) from public.klubo_charges) = array[round(3100::numeric * left_days / d)::int], 'un seul prorata, exact';
  assert (select count(*) from public.klubo_billing) = 1, 'moyen de paiement du voisin invisible';
end $$;

-- O5. Arrêt en fin de mois, annulable, sans nouveau prorata
select public.option_set_ending(:'tn', 'segments', true);
do $$ begin
  assert (select extract(day from ends_on) = 1 and ends_on > current_date from public.tenant_options), 'fin au 1er du mois suivant';
  assert public.has_option(current_setting('t.tn')::uuid, 'segments'), 'ouverte jusque-là';
end $$;
select public.option_set_ending(:'tn', 'segments', false);
select public.option_activate(:'tn', 'onboarding', 50000);
select public.option_set_ending(:'tn', 'onboarding', true);
do $$ begin
  assert (select bool_and(ends_on is null) from public.tenant_options), 'option gardée, prestation non résiliable';
  assert (select count(*) from public.klubo_charges) = 2, 'un prorata et une prestation';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000001dc7');
do $$ begin assert (select count(*) from public.tenant_options) + (select count(*) from public.klubo_charges) = 0, 'rien du voisin'; end $$;
reset role;

-- O6. Nouveau prix : au mois prochain si un média paie déjà, tout de suite sinon
select pg_temp.as_user('00000000-0000-0000-0000-000000001ac7');
select public.admin_save_option('segments', 'paid', 3900);
select public.admin_save_option('institutions', 'paid', 9900);
select public.admin_save_option('institutions', 'paid', 8900);
do $$ begin
  assert (select (price_cents, next_price_cents, sold) = (3100, 3900, 1::bigint) from public.admin_options() where key = 'segments'), 'prix en attente';
  assert (select price_cents = 8900 and next_price_cents is null from public.admin_options() where key = 'institutions'), 'prix immédiat';
end $$;
reset role;
update public.klubo_options set next_from = current_date - 1 where key = 'segments';
select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
do $$ begin assert (select price_cents = 3900 and next_price_cents is null from public.option_catalog() where key = 'segments'), 'nouveau prix en vigueur'; end $$;
reset role;

-- O7. L'éditeur offre ou retire : plus rien à facturer pour cette option. Comprise puis payante : offerte aux médias actuels
select pg_temp.as_user('00000000-0000-0000-0000-000000001ac7');
select public.admin_set_option(:'tn', 'segments', 'gift');
select pg_temp.refused(format('select public.admin_set_option(%L, ''segments'', ''stop'')', :'tn'), 'invalid state');
do $$ declare r jsonb := public.admin_client_options(current_setting('t.tn')::uuid); begin
  assert public.has_option(current_setting('t.tn')::uuid, 'segments'), 'lecture par l''éditeur';
  assert r->'options' = '{"segments":"gift","onboarding":"on"}'::jsonb and jsonb_array_length(r->'charges') = 1 and r->>'method' = 'Visa 4242', 'fiche client : ' || r::text;
end $$;
select public.admin_save_option('institutions', 'incl', null);
select public.admin_save_option('institutions', 'paid', 9900);
reset role;
do $$ begin
  assert (select count(*) from public.tenant_options where option_key = 'institutions' and state = 'gift') = (select count(*) from public.tenants), 'droits acquis';
end $$;

-- O8. Une facture par mois, montants figés repris une seule fois
select set_config('request.jwt.claim.sub', '', false);
do $$ declare t uuid := current_setting('t.tn')::uuid; c uuid[] := array(select id from public.klubo_charges where tenant_id = t); inv uuid; begin
  assert public.has_option(t, 'segments'), 'lecture par le serveur';
  inv := public.billing_prepare(t, '2027-01-01', 1200, '[]', 50000, c, false);
  assert inv is not null and (select bool_and(invoice_id = inv) from public.klubo_charges where tenant_id = t), 'facture préparée';
  assert public.billing_prepare(t, '2027-01-01', 1200, '[]', 50000, '{}', false) is null, 'pas de deuxième facture du même mois';
  begin perform public.billing_prepare(t, '2027-02-01', 1200, '[]', 50000, c, false); raise exception 'montants repris deux fois';
  exception when serialization_failure then null; end;
end $$;

-- O9. Une option finie est fermée, et la reprendre refait un prorata
update public.tenant_options set state = 'on', ends_on = current_date - 1 where tenant_id = :'tn' and option_key = 'segments';
select pg_temp.as_user('00000000-0000-0000-0000-000000001bc7');
do $$ begin assert not public.has_option(current_setting('t.tn')::uuid, 'segments'), 'option finie'; end $$;
select public.option_activate(:'tn', 'segments', 3900);
do $$ begin
  assert public.has_option(current_setting('t.tn')::uuid, 'segments') and (select count(*) from public.klubo_charges where option_key = 'segments') = 1, 'reprise';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false);
