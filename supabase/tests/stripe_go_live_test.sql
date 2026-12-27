-- Passage de Stripe du test au réel : ménage complet, un seul média, une seule fois, serveur seulement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000034a1','gil@g.fr'), ('00000000-0000-0000-0000-0000000034b1','ugo@u.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000034a1');
select public.create_tenant('Gil Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000034b1');
select public.create_tenant('Ugo Mag', 'media') as tb \gset
reset role;
select set_config('t.ga', :'ta', false), set_config('t.gb', :'tb', false);

insert into public.stripe_accounts(tenant_id, account_id, charges_enabled, details_submitted) values (:'ta', 'acct_testA', true, true), (:'tb', 'acct_testB', true, true);
insert into public.offers(tenant_id, kind, price_cents, active) values (:'ta', 'month', 500, true), (:'tb', 'month', 500, true)
  on conflict (tenant_id, kind) do update set price_cents = 500, active = true;
update public.offers set stripe_price_id = 'price_test', stripe_price_cents = 500 where tenant_id in (:'ta', :'tb') and kind = 'month';
insert into public.subscribers(tenant_id, email, source, stripe_customer_id, stripe_subscription_id, current_period_end)
  values (:'ta', 'carte@g.fr', 'checkout', 'cus_a', 'sub_a', now()), (:'tb', 'carte@u.fr', 'checkout', 'cus_b', 'sub_b', now());
insert into public.subscribers(tenant_id, email) values (:'ta', 'main@g.fr');
insert into public.payments(tenant_id, subscriber_id, amount_cents, currency, status, provider, provider_ref, paid_at)
  select tenant_id, id, 500, 'EUR', 'paid', 'stripe', 'in_' || stripe_subscription_id, now() from public.subscribers where stripe_subscription_id in ('sub_a', 'sub_b');
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at)
  select tenant_id, id, 'in_r_' || stripe_subscription_id, 500, now() from public.subscribers where stripe_subscription_id in ('sub_a', 'sub_b');

-- G1. Le propriétaire ne peut pas l'appeler depuis le navigateur
select pg_temp.as_user('00000000-0000-0000-0000-0000000034a1');
do $$ begin
  perform public.stripe_go_live(current_setting('t.ga')::uuid, 'acct_liveA');
  raise exception 'appel autorisé à tort';
exception when insufficient_privilege then null; end $$;
reset role;

-- G2. Un compte refusé annule tout le ménage
do $$ begin
  begin
    perform public.stripe_go_live(current_setting('t.ga')::uuid, 'pas un compte');
    raise exception 'compte invalide accepté';
  exception when check_violation then null; end;
  assert exists (select 1 from public.subscribers where stripe_subscription_id = 'sub_a' and status = 'active'), 'rien n''a bougé';
end $$;

-- G3. Bascule : le fictif disparaît, l'abonné ajouté à la main reste actif, l'autre média n'est pas touché
do $$ declare a uuid := current_setting('t.ga')::uuid; b uuid := current_setting('t.gb')::uuid; begin
  assert public.stripe_go_live(a, 'acct_liveA'), 'bascule faite';
  assert (select account_id = 'acct_liveA' and livemode and not charges_enabled and not details_submitted from public.stripe_accounts where tenant_id = a), 'vrai compte enregistré, à compléter';
  assert (select status = 'cancelled' and stripe_customer_id is null and stripe_subscription_id is null and current_period_end is null from public.subscribers where email = 'carte@g.fr'), 'abonnement de test fermé';
  assert (select status = 'active' from public.subscribers where email = 'main@g.fr'), 'abonné manuel gardé';
  assert not exists (select 1 from public.payments where tenant_id = a) and not exists (select 1 from public.payment_reminders where tenant_id = a), 'paiements et relances de test retirés';
  assert not exists (select 1 from public.offers where tenant_id = a and stripe_price_id is not null), 'prix de test oubliés';
  assert (select account_id = 'acct_testB' and not livemode and charges_enabled from public.stripe_accounts where tenant_id = b), 'autre média : compte';
  assert (select status = 'active' and stripe_subscription_id = 'sub_b' from public.subscribers where email = 'carte@u.fr'), 'autre média : abonné';
  assert (select count(*) from public.payments where tenant_id = b) = 1 and (select count(*) from public.payment_reminders where tenant_id = b) = 1, 'autre média : paiements';
end $$;

-- G4. Une fois en réel, la fonction ne touche plus à rien
do $$ declare a uuid := current_setting('t.ga')::uuid; begin
  update public.subscribers set status = 'active', stripe_subscription_id = 'sub_live' where email = 'carte@g.fr';
  assert not public.stripe_go_live(a, 'acct_autre'), 'pas de seconde bascule';
  assert (select account_id from public.stripe_accounts where tenant_id = a) = 'acct_liveA', 'vrai compte gardé';
  assert (select status = 'active' from public.subscribers where stripe_subscription_id = 'sub_live'), 'vrai abonné gardé';
end $$;
