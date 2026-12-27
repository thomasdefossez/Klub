-- TVA : choisie par le propriétaire, parmi les taux permis, et les taux Stripe restent au serveur.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000035a1','val@v.fr'), ('00000000-0000-0000-0000-0000000035b1','wim@w.fr'), ('00000000-0000-0000-0000-0000000035c1','gest@v.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000035a1');
select public.create_tenant('Val Mag', 'media') as ta \gset
reset role;
select set_config('t.va', :'ta', false);
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000035c1', 'manager');

-- V1. Vide au départ ; le propriétaire choisit ; un taux inventé est refusé
select pg_temp.as_user('00000000-0000-0000-0000-0000000035a1');
do $$ declare a uuid := current_setting('t.va')::uuid; begin
  assert (select vat_bps is null from public.tenants where id = a), 'pas de taux par défaut';
  update public.tenants set vat_bps = 210 where id = a;
  assert (select vat_bps from public.tenants where id = a) = 210, 'taux choisi';
  begin
    update public.tenants set vat_bps = 1960 where id = a;
    raise exception 'taux inventé accepté';
  exception when check_violation then null; end;
end $$;
-- V2. Les taux Stripe ne se lisent ni ne s'écrivent depuis le navigateur
do $$ begin
  perform 1 from public.stripe_tax_rates;
  raise exception 'lecture autorisée à tort';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into public.stripe_tax_rates(account_id, vat_bps, tenant_id, tax_rate_id) values ('acct_x', 210, current_setting('t.va')::uuid, 'txr_x');
  raise exception 'écriture autorisée à tort';
exception when insufficient_privilege then null; end $$;
reset role;

-- V3. Ni un autre média ni un gestionnaire ne change le taux
select pg_temp.as_user('00000000-0000-0000-0000-0000000035b1');
update public.tenants set vat_bps = 2000 where id = :'ta';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000035c1');
update public.tenants set vat_bps = 2000 where id = :'ta';
reset role;
do $$ begin assert (select vat_bps from public.tenants where id = current_setting('t.va')::uuid) = 210, 'taux inchangé'; end $$;
