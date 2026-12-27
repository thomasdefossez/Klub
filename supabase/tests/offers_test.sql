-- Offres libres : création, droits, prix de bienvenue, prix Stripe remis à zéro.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000045a1','ola@o.fr'), ('00000000-0000-0000-0000-0000000045b1','pia@p.fr'), ('00000000-0000-0000-0000-0000000045c1','gest@o.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when insufficient_privilege or check_violation then return true; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000045a1');
select public.create_tenant('Ola Mag', 'media') as ta \gset
reset role;
select set_config('t.oa', :'ta', false);
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000045c1', 'manager');

-- O1. Plusieurs offres au même rythme, dont une réservée au lien
select pg_temp.as_user('00000000-0000-0000-0000-0000000045a1');
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 799);
insert into public.offers(tenant_id, kind, price_cents, name, perks, intro_price_cents, intro_periods) values (:'ta', 'month', 799, 'Découverte', '{Accès illimité}', 100, 1);
insert into public.offers(tenant_id, kind, price_cents, name, link_only) values (:'ta', 'quarter', 1200, 'Étudiant', true);
do $$ begin assert (select count(*) from public.offers where tenant_id = current_setting('t.oa')::uuid) = 3, 'trois offres'; end $$;

-- O2. Valeurs refusées
do $$ declare q text; begin
  foreach q in array array[
    'update public.offers set intro_price_cents = 799, intro_periods = 1 where name = ''Découverte''',
    'update public.offers set intro_periods = null where name = ''Découverte''',
    'update public.offers set intro_periods = 7 where name = ''Découverte''',
    'update public.offers set name = ''  '' where name = ''Découverte''',
    'update public.offers set perks = ''{a,b,c,d}'' where name = ''Découverte''',
    'update public.offers set perks = array[''a'', null] where name = ''Découverte''',
    -- O3. Colonnes réservées au serveur ou figées
    'update public.offers set kind = ''year''',
    'update public.offers set tenant_id = gen_random_uuid()',
    'update public.offers set stripe_price_id = ''price_x''',
    'update public.subscribers set price_cents = 1'] loop
    assert pg_temp.refused(q), q;
  end loop;
end $$;
reset role;

-- O4. Nouveau prix ou nouveau nom : le prix Stripe est à recréer ; le reste ne le touche pas
update public.offers set stripe_price_id = 'price_1', stripe_price_cents = 799 where tenant_id = :'ta' and name = 'Découverte';
select pg_temp.as_user('00000000-0000-0000-0000-0000000045a1');
update public.offers set active = false, perks = '{}' where name = 'Découverte';
do $$ begin assert (select stripe_price_id from public.offers where name = 'Découverte') = 'price_1', 'prix Stripe gardé'; end $$;
update public.offers set price_cents = 899 where name = 'Découverte';
do $$ begin assert (select stripe_price_id is null and stripe_price_cents is null from public.offers where name = 'Découverte'), 'prix Stripe à recréer'; end $$;
reset role;

-- O5. Ni un gestionnaire ni un autre média n'y touche
select pg_temp.as_user('00000000-0000-0000-0000-0000000045c1');
update public.offers set price_cents = 1 where tenant_id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000045b1');
update public.offers set price_cents = 1 where tenant_id = :'ta';
do $$ begin
  assert (select count(*) from public.offers) = 0, 'invisible pour un autre média';
  assert pg_temp.refused(format('insert into public.offers(tenant_id, kind, price_cents) values (%L, ''month'', 100)', current_setting('t.oa'))), 'insertion chez un autre';
end $$;
reset role;
do $$ begin assert not exists (select 1 from public.offers where tenant_id = current_setting('t.oa')::uuid and price_cents = 1), 'prix intacts'; end $$;
