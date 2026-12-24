-- Adresses des abonnés : isolation entre clients et rôles.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a7','nora@n.fr'),
 ('00000000-0000-0000-0000-0000000000b7','omar@o.fr'),
 ('00000000-0000-0000-0000-0000000000c7','vera@n.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a7');
select public.create_tenant('Nora Hebdo', 'media') as tn \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b7');
select public.create_tenant('Omar Club', 'sport') as tp \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tn', '00000000-0000-0000-0000-0000000000c7', 'viewer');
insert into public.subscribers(id, tenant_id, email) values
 ('00000000-0000-0000-0000-00000000e001', :'tn', 'a@n.fr'),
 ('00000000-0000-0000-0000-00000000e002', :'tp', 'b@o.fr');
select set_config('t.tn', :'tn', false), set_config('t.tp', :'tp', false);

-- A1. Nora enregistre l'adresse de son abonné, pas celle de l'abonné d'un autre compte
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a7');
insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, status)
  values ('00000000-0000-0000-0000-00000000e001', :'tn', '8 bd du port', '80000', 'amiens', 'ok');
do $$ begin
  insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, status)
    values ('00000000-0000-0000-0000-00000000e002', current_setting('t.tn')::uuid, 'x', '80000', 'x', 'ok');
  raise exception 'abonné d''un autre compte accepté';
exception when foreign_key_violation then null; end $$;
do $$ begin
  insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, status)
    values ('00000000-0000-0000-0000-00000000e002', current_setting('t.tp')::uuid, 'x', '80000', 'x', 'ok');
  raise exception 'écriture chez un autre client acceptée';
exception when insufficient_privilege then null; end $$;
reset role;

-- A2. Omar ne voit, ne modifie et n'efface rien chez Nora
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b7');
do $$ declare n int; begin
  assert (select count(*) from public.subscriber_addresses) = 0, 'Omar ne voit pas l''adresse';
  update public.subscriber_addresses set city = 'pirate'; get diagnostics n = row_count; assert n = 0, 'update refusé';
  delete from public.subscriber_addresses; get diagnostics n = row_count; assert n = 0, 'delete refusé';
end $$;
reset role;

-- A3. Lecture seule : Vera ne voit pas l'adresse et ne peut pas l'écrire
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c7');
do $$ declare n int; begin
  assert (select count(*) from public.subscriber_addresses) = 0, 'lecture seule : adresse cachée';
  update public.subscriber_addresses set city = 'x'; get diagnostics n = row_count; assert n = 0, 'lecture seule : update';
  delete from public.subscriber_addresses; get diagnostics n = row_count; assert n = 0, 'lecture seule : delete';
end $$;
reset role;

-- A4. Anonyme : rien
set role anon;
do $$ begin
  perform 1 from public.subscriber_addresses;
  raise exception 'anon lit les adresses';
exception when insufficient_privilege then null; end $$;
reset role;

-- A5. L'adresse disparaît avec l'abonné
delete from public.subscribers where id = '00000000-0000-0000-0000-00000000e001';
do $$ begin assert (select count(*) from public.subscriber_addresses) = 0, 'adresse effacée avec l''abonné'; end $$;
