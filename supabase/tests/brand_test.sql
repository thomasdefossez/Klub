-- Marque blanche : isolation et droits sur brand_settings. Chaque assertion lève une erreur si elle échoue.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000d1','dora@d.fr'),
 ('00000000-0000-0000-0000-0000000000e1','eli@e.fr'),
 ('00000000-0000-0000-0000-0000000000f1','fred@d.fr');

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select public.create_tenant('Dora Mag', 'media') as td \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select public.create_tenant('Eli Club', 'sport') as te \gset
reset role;
insert into public.memberships values (:'td', '00000000-0000-0000-0000-0000000000f1', 'manager');
select set_config('t.td', :'td', false);

-- B1. La propriétaire enregistre ses couleurs
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
insert into public.brand_settings(tenant_id, primary_color, font, headline) values (:'td', '#0055FF', 'editorial', 'Le journal');
update public.brand_settings set accent_color = '#00AA55' where tenant_id = :'td';
reset role;

-- B2. Le propriétaire d'un autre compte ne voit ni ne modifie ces réglages
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
do $$ begin assert (select count(*) from public.brand_settings) = 0, 'Eli ne voit pas les réglages de Dora'; end $$;
update public.brand_settings set primary_color = '#000000';
do $$ begin
  begin
    insert into public.brand_settings(tenant_id) values (current_setting('t.td')::uuid);
    raise exception 'Eli a pu créer des réglages pour Dora';
  exception when insufficient_privilege or check_violation then null; end;
end $$;
reset role;
do $$ begin assert (select primary_color from public.brand_settings where tenant_id = (select id from public.tenants where name='Dora Mag')) = '#0055FF', 'couleur intacte'; end $$;

-- B3. Un membre « gestion des abonnés » voit mais ne modifie pas
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
do $$ begin assert (select count(*) from public.brand_settings) = 1, 'Fred voit les réglages de son compte'; end $$;
update public.brand_settings set primary_color = '#111111';
reset role;
do $$ begin assert (select primary_color from public.brand_settings where tenant_id = (select id from public.tenants where name='Dora Mag')) = '#0055FF', 'manager ne modifie pas'; end $$;

-- B4. Personne ne peut écrire logo_path depuis le navigateur, ni une couleur invalide
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
do $$ begin
  begin
    update public.brand_settings set logo_path = 'x/logo-0000000000000000.png';
    raise exception 'logo_path modifiable par un membre';
  exception when insufficient_privilege then null; end;
  begin
    update public.brand_settings set primary_color = 'red;}body{';
    raise exception 'couleur invalide acceptée';
  exception when check_violation then null; end;
end $$;
reset role;

-- B5. Les visiteurs anonymes n'ont aucun accès direct
set role anon;
do $$ begin
  begin
    perform 1 from public.brand_settings;
    raise exception 'anon lit brand_settings';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select 'ALL BRAND TESTS PASSED';

-- Mise en page : « simple » d'office, modifiable par la propriétaire, valeurs limitées
do $$ begin assert (select layout from public.brand_settings where tenant_id = current_setting('t.td')::uuid) = 'simple', 'mise en page d''origine'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
update public.brand_settings set layout = 'tabs' where tenant_id = current_setting('t.td')::uuid;
do $$ begin
  assert (select layout from public.brand_settings where tenant_id = current_setting('t.td')::uuid) = 'tabs', 'mise en page enregistrée';
  begin
    update public.brand_settings set layout = 'autre' where tenant_id = current_setting('t.td')::uuid;
    raise exception 'mise en page inconnue acceptée';
  exception when check_violation then null; end;
end $$;
reset role;
