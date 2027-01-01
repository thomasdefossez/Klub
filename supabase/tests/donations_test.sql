-- Dons : réglages, bornes, cloisonnement, totaux, ménage au passage en réel.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000090a1','dona@d.fr'), ('00000000-0000-0000-0000-0000000090b1','eric@e.fr'), ('00000000-0000-0000-0000-0000000090c1','lecture@d.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000090a1');
select public.create_tenant('Dona Mag', 'media') as td \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000090b1');
select public.create_tenant('Eric Mag', 'media') as te \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'td', '00000000-0000-0000-0000-0000000090c1', 'viewer');
select set_config('t.td', :'td', false), set_config('t.te', :'te', false);

select pg_temp.as_user('00000000-0000-0000-0000-0000000090a1');
do $$ declare td uuid := current_setting('t.td')::uuid; te uuid := current_setting('t.te')::uuid; begin
  insert into public.donation_settings(tenant_id) values (td);
  assert (select not enabled and amounts = array[500, 1000, 2000] from public.donation_settings where tenant_id = td), 'éteint au départ';
  begin update public.donation_settings set enabled = true where tenant_id = td; raise exception 'ouvert sans but'; exception when check_violation then null; end;
  update public.donation_settings set enabled = true, purpose = 'Payer nos enquêtes' where tenant_id = td;
  begin update public.donation_settings set amounts = array[50, 1000, 2000] where tenant_id = td; raise exception 'trop petit'; exception when check_violation then null; end;
  begin update public.donation_settings set amounts = array[500, 1000, 100001] where tenant_id = td; raise exception 'trop grand'; exception when check_violation then null; end;
  begin update public.donation_settings set amounts = array[500, 1000] where tenant_id = td; raise exception 'deux montants'; exception when check_violation then null; end;
  begin update public.donation_settings set amounts = array[500, null, 2000] where tenant_id = td; raise exception 'montant vide'; exception when check_violation then null; end;
  begin insert into public.donation_settings(tenant_id) values (te); raise exception 'chez un autre'; exception when insufficient_privilege then null; end;
  begin insert into public.donations(payment_ref, tenant_id, amount_cents, paid_at) values ('pi_x', td, 500, now()); raise exception 'don inventé'; exception when insufficient_privilege then null; end;
end $$;
reset role;

insert into public.donations(payment_ref, tenant_id, amount_cents, refunded_cents, paid_at) values
  ('pi_1', :'td', 1000, 0, now()), ('pi_2', :'td', 2000, 500, now()), ('pi_3', :'td', 700, 700, now()),
  ('pi_4', :'td', 300, 0, now() - interval '40 days'), ('pi_5', :'td', 9900, 0, now() - interval '400 days'), ('pi_6', :'te', 5000, 0, now());
do $$ begin
  begin update public.donations set refunded_cents = 1001 where payment_ref = 'pi_1'; raise exception 'remboursé plus que donné'; exception when check_violation then null; end;
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000090c1');
do $$ declare td uuid := current_setting('t.td')::uuid; n integer; begin
  assert (select (month_cents, month_count, year_cents, year_count) = (2500::bigint, 2::bigint, 2800::bigint, 3::bigint) from public.donation_totals(td)), 'totaux, remboursements déduits';
  update public.donation_settings set enabled = false where tenant_id = td;
  get diagnostics n = row_count;
  assert n = 0, 'réglage en lecture seule';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000090b1');
do $$ declare td uuid := current_setting('t.td')::uuid; begin
  assert (select year_count = 0 from public.donation_totals(td)), 'totaux d''un autre';
  assert not exists (select 1 from public.donation_settings where tenant_id = td), 'réglages d''un autre';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.donation_settings; raise exception 'anon'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.donations; raise exception 'anon'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Lien avec la fiche d'un abonné : même média seulement, visible dans son fil, coupé par l'anonymisation.
insert into public.subscribers(tenant_id, email, status) values (:'td', 'lea@d.fr', 'active') returning id as sd \gset
insert into public.subscribers(tenant_id, email, status) values (:'te', 'lea@d.fr', 'active') returning id as se \gset
select set_config('t.sd', :'sd', false), set_config('t.se', :'se', false);
insert into public.donations(payment_ref, tenant_id, subscriber_id, amount_cents, refunded_cents, paid_at) values
  ('pi_l1', :'td', :'sd', 500, 0, now()), ('pi_l2', :'td', :'sd', 500, 200, now()), ('pi_l3', :'td', :'sd', 500, 500, now()), ('pi_l4', :'td', :'se', 500, 0, now());
select pg_temp.as_user('00000000-0000-0000-0000-0000000090a1');
do $$ declare sd uuid := current_setting('t.sd')::uuid; begin
  assert (select subscriber_id is null from public.donations where payment_ref = 'pi_l4'), 'abonné d''un autre média : don gardé, sans lien';
  assert (select array_agg(type order by id) = array['donation', 'donation_partial', 'donation_refunded'] from public.subscriber_activity where subscriber_id = sd and type like 'donation%'), 'dons dans le fil';
  assert (public.subscriber_activity_summary(sd, now() - interval '1 day') -> 'counts' ->> 'donation') = '1', 'dons comptés';
end $$;
reset role;
select public.anonymize_subscriber(:'td', :'sd', '00000000-0000-0000-0000-0000000090a1');
do $$ begin
  assert (select count(*) = 3 and count(subscriber_id) = 0 from public.donations where payment_ref in ('pi_l1', 'pi_l2', 'pi_l3')), 'anonymisé : dons gardés, lien coupé';
end $$;
update public.donations set subscriber_id = :'sd' where payment_ref = 'pi_l1';
do $$ begin
  assert (select subscriber_id is null from public.donations where payment_ref = 'pi_l1'), 'abonné anonymisé : plus jamais relié';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000090b1');
do $$ begin
  assert not exists (select 1 from public.subscriber_activity where type like 'donation%'), 'dons d''un autre média';
end $$;
reset role;

insert into public.stripe_accounts(tenant_id, account_id, livemode) values (:'td', 'acct_dontest', false);
select public.stripe_go_live(:'td', 'acct_donlive');
do $$ begin
  assert not exists (select 1 from public.donations where tenant_id = current_setting('t.td')::uuid), 'dons de test effacés';
  assert exists (select 1 from public.donations where tenant_id = current_setting('t.te')::uuid), 'dons des autres gardés';
end $$;
