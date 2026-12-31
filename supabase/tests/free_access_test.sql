-- Accès offerts : droits, isolation, reprise d'un ancien abonné, fin automatique, passage au payant.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000042a1','ana@fa.fr'), ('00000000-0000-0000-0000-0000000042b1','bob@fb.fr'), ('00000000-0000-0000-0000-0000000042c1','lit@fa.fr');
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
select pg_temp.as_user('00000000-0000-0000-0000-0000000042a1');
select public.create_tenant('Ana Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b1');
select public.create_tenant('Bob Mag', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000042c1', 'viewer');
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 700) returning id as o \gset
insert into public.subscribers(tenant_id, email, offer_id, status, stripe_subscription_id) values (:'ta', 'paie@fa.fr', :'o', 'active', 'sub_42paie');
insert into public.subscribers(tenant_id, email, first_name, offer_id, status, stripe_subscription_id, stripe_customer_id, cancel_at_period_end, current_period_end)
  values (:'ta', 'ancien@fa.fr', 'Léa', :'o', 'cancelled', 'sub_42old', 'cus_42old', true, now()) returning id as old \gset
insert into public.payers(tenant_id, name, email) values (:'ta', 'Payeur', 'p@fa.fr') returning id as p \gset
update public.subscribers set payer_id = :'p', price_cents = 700 where id = :'old';
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at) values (:'ta', :'old', 'in_42', 700, now());
select set_config('t.ta', :'ta', false), set_config('t.old', :'old', false);

select public.paris_today() as today \gset
select set_config('t.today', :'today', false);
-- F1. Offrir, avec et sans date ; saisie nettoyée
select pg_temp.as_user('00000000-0000-0000-0000-0000000042a1');
select public.free_access_offer(:'ta', ' Presse@Fa.FR ', ' Zoé ', '', :'today'::date) as n \gset
select set_config('t.n', :'n', false);
select public.free_access_offer(:'ta', 'equipe@fa.fr', '', '', null) as e \gset
select set_config('t.e', :'e', false);
do $$ begin
  assert (select (email, first_name, last_name, status::text, free, free_until, offer_id, kind) is not distinct from ('presse@fa.fr'::text, 'Zoé'::text, null::text, 'active'::text, true, current_setting('t.today')::date, null::uuid, 'individual'::text) from public.subscribers where id = current_setting('t.n')::uuid), 'accès créé';
  assert (select free and free_until is null from public.subscribers where id = current_setting('t.e')::uuid), 'sans date de fin';
end $$;
-- F2. Refus : déjà abonné, e-mail, dates, écriture directe, lecteur seul, autre média
select pg_temp.refused(format('select public.free_access_offer(%L, ''paie@fa.fr'', '''', '''', null)', :'ta'), 'taken');
select pg_temp.refused(format('select public.free_access_offer(%L, ''presse@fa.fr'', '''', '''', null)', :'ta'), 'taken');
select pg_temp.refused(format('select public.free_access_offer(%L, ''rien'', '''', '''', null)', :'ta'), 'email');
select pg_temp.refused(format('select public.free_access_offer(%L, null, '''', '''', null)', :'ta'), 'email');
select pg_temp.refused(format('select public.free_access_offer(%L, ''z@fa.fr'', '''', '''', current_setting(''t.today'')::date - 1)', :'ta'), 'date');
select pg_temp.refused(format('select public.free_access_until(%L, %L, current_setting(''t.today'')::date + 4000)', :'ta', :'n'), 'date');
select pg_temp.refused('update public.subscribers set free = true', 'permission denied');
select pg_temp.refused('select public.end_free_access()', 'permission denied');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000042c1');
select pg_temp.refused(format('select public.free_access_offer(%L, ''z@fa.fr'', '''', '''', null)', :'ta'), 'forbidden');
select pg_temp.refused(format('select public.free_access_until(%L, %L, null)', :'ta', :'n'), 'forbidden');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b1');
select pg_temp.refused(format('select public.free_access_offer(%L, ''z@fa.fr'', '''', '''', null)', :'ta'), 'forbidden');
select pg_temp.refused(format('select public.free_access_until(%L, %L, null)', :'tb', :'n'), 'not found');
reset role;
-- F3. Un ancien abonné est repris, sans rien garder de son abonnement payé
select pg_temp.as_user('00000000-0000-0000-0000-0000000042a1');
do $$ begin
  assert public.free_access_offer(current_setting('t.ta')::uuid, 'ancien@fa.fr', '', '', current_setting('t.today')::date + 30) = current_setting('t.old')::uuid, 'même fiche';
end $$;
reset role;
do $$ begin
  assert (select status = 'active' and free and first_name = 'Léa' and offer_id is null and price_cents is null and payer_id is null and stripe_subscription_id is null and stripe_customer_id = 'cus_42old'
    and not cancel_at_period_end and current_period_end is null and cancelled_at is null from public.subscribers where id = current_setting('t.old')::uuid), 'repris';
  assert (select status from public.payment_reminders where invoice_id = 'in_42') = 'stopped', 'relance arrêtée';
  assert not exists (select 1 from public.payers where tenant_id = current_setting('t.ta')::uuid), 'payeur effacé';
end $$;
-- F4. Fin : le dernier jour est compris, le lendemain ferme ; une nouvelle date rouvre, sauf après une résiliation à la main
select public.end_free_access();
do $$ begin assert (select status = 'active' from public.subscribers where id = current_setting('t.n')::uuid), 'dernier jour compris'; end $$;
update public.subscribers set free_until = public.paris_today() - 1 where id = :'n';
select public.end_free_access();
do $$ begin
  assert (select status = 'cancelled' from public.subscribers where id = current_setting('t.n')::uuid), 'fermé';
  assert (select status = 'active' from public.subscribers where id = current_setting('t.e')::uuid), 'sans fin : toujours ouvert';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000042a1');
select public.free_access_until(:'ta', :'n', :'today'::date + 10);
update public.subscribers set status = 'cancelled' where id = :'e';
select public.free_access_until(:'ta', :'e', :'today'::date + 10);
do $$ begin
  assert (select status = 'active' from public.subscribers where id = current_setting('t.n')::uuid), 'rouvert';
  assert (select status = 'cancelled' from public.subscribers where id = current_setting('t.e')::uuid), 'résilié à la main : reste résilié';
end $$;
reset role;
-- F4 bis. Dans les listes : reconnu, et jamais « à risque » même sans visite depuis longtemps
insert into public.subscriber_events(tenant_id, subscriber_id, type, at) select :'ta', id, 'login', now() - interval '90 days' from public.subscribers where tenant_id = :'ta';
update public.subscribers set tracking = true, started_at = now() - interval '100 days' where tenant_id = :'ta';
update public.subscriber_events set at = now() - interval '100 days' where tenant_id = :'ta' and type <> 'login';
select pg_temp.as_user('00000000-0000-0000-0000-0000000042a1');
do $$ begin
  assert (select offer_kind = 'free' and not at_risk from public.subscriber_lists(current_setting('t.ta')::uuid, now()) where email = 'presse@fa.fr'), 'offert, pas à risque';
  assert (select offer_kind = 'month' and at_risk from public.subscriber_lists(current_setting('t.ta')::uuid, now()) where email = 'paie@fa.fr'), 'payant, à risque';
end $$;
reset role;
-- F5. Il s'abonne pour de bon : l'accès offert s'efface. Anonymiser aussi l'efface.
update public.subscribers set stripe_subscription_id = 'sub_42new', offer_id = :'o' where id = :'n';
select public.anonymize_subscriber(:'ta', :'old', '00000000-0000-0000-0000-0000000042a1');
do $$ begin
  assert (select not free and free_until is null and stripe_subscription_id = 'sub_42new' from public.subscribers where id = current_setting('t.n')::uuid), 'devenu payant';
  assert (select not free and free_until is null and status = 'cancelled' from public.subscribers where id = current_setting('t.old')::uuid), 'anonymisé';
end $$;
-- F5 bis. PayPal, Stancer et reprise : un ancien abonnement qui se termine tard ne ferme rien ; un paiement convertit
insert into public.offers(tenant_id, kind, price_cents) values (:'tb', 'month', 900) returning id as ob \gset
insert into public.subscriber_imports(tenant_id) values (:'tb') returning id as imp \gset
insert into public.subscribers(tenant_id, email, status, import_id, source, current_period_end, cancel_at_period_end) values (:'tb', 'repris@fb.fr', 'cancelled', :'imp', 'import', now() - interval '3 days', true);
insert into public.subscribers(tenant_id, email, status, offer_id) values (:'tb', 'pp@fb.fr', 'cancelled', :'ob') returning id as pp \gset
insert into public.subscribers(tenant_id, email, status, offer_id) values (:'tb', 'st@fb.fr', 'cancelled', :'ob') returning id as st \gset
update public.subscribers set paypal_subscription_id = gen_random_uuid() where id = :'pp';
update public.subscribers set stancer_subscription_id = gen_random_uuid() where id = :'st';
select set_config('t.tb', :'tb', false), set_config('t.ob', :'ob', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000042b1');
select public.free_access_offer(:'tb', e, '', '', :'today'::date + 5) from unnest(array['repris@fb.fr', 'pp@fb.fr', 'st@fb.fr']) e;
reset role;
select public.end_imports();
do $$ begin
  assert (select count(*) from public.subscribers where tenant_id = current_setting('t.tb')::uuid and free and status = 'active' and import_id is null and current_period_end is null
    and coalesce(stripe_subscription_id, paypal_subscription_id::text, stancer_subscription_id::text) is null) = 3, 'trois anciens abonnés repris, rien de l''ancien';
end $$;
create function pg_temp.late(col text, st text) returns void language plpgsql as $$
begin
  execute format('update public.subscribers set status = %L, offer_id = %L, price_cents = 900, %I = %L, current_period_end = now(), cancel_at_period_end = true where tenant_id = %L and email = %L',
    st, current_setting('t.ob'), col, gen_random_uuid(), current_setting('t.tb'), case col when 'paypal_subscription_id' then 'pp@fb.fr' when 'stancer_subscription_id' then 'st@fb.fr' else 'repris@fb.fr' end);
end $$;
select pg_temp.late(c, s) from unnest(array['paypal_subscription_id', 'stancer_subscription_id', 'stripe_subscription_id']) c, unnest(array['cancelled', 'paused']) s;
do $$ begin
  assert (select count(*) from public.subscribers where tenant_id = current_setting('t.tb')::uuid and free and status = 'active' and free_until is not null and cancelled_at is null and offer_id is null
    and price_cents is null and current_period_end is null and not cancel_at_period_end and coalesce(stripe_subscription_id, paypal_subscription_id::text, stancer_subscription_id::text) is null) = 3, 'fin tardive : accès gardé';
end $$;
select pg_temp.late(c, 'active') from unnest(array['paypal_subscription_id', 'stancer_subscription_id', 'stripe_subscription_id']) c;
do $$ begin
  assert (select count(*) from public.subscribers where tenant_id = current_setting('t.tb')::uuid and not free and free_until is null and status = 'active' and offer_id is not null and price_cents = 900
    and coalesce(stripe_subscription_id, paypal_subscription_id::text, stancer_subscription_id::text) is not null) = 3, 'payés : devenus abonnés ordinaires';
end $$;
-- F6. 100 accès par jour au plus
insert into public.audit_log(tenant_id, action) select :'ta', 'subscriber.offered' from generate_series(1, 97);
select pg_temp.as_user('00000000-0000-0000-0000-0000000042a1');
select pg_temp.refused(format('select public.free_access_offer(%L, ''z@fa.fr'', '''', '''', null)', :'ta'), 'too many');
reset role;
\echo Accès offerts : OK
