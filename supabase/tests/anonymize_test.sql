-- Anonymisation : l'identité disparaît partout, les paiements restent, rien ne peut la remettre, et seul le serveur l'appelle.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000020a7','zoe@z.fr'), ('00000000-0000-0000-0000-0000000020b7','yan@y.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000020a7');
select public.create_tenant('Zoe Mag', 'media') as tz \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000020b7');
select public.create_tenant('Yan Mag', 'media') as ty \gset
reset role;
insert into public.offers(id, tenant_id, kind, price_cents) values ('00000000-0000-0000-0000-00002000e701', :'tz', 'month', 900);
-- Colonne qui pourrait être ajoutée par une autre migration
alter table public.subscribers add column test_phone text;
insert into public.subscribers(id, tenant_id, email, first_name, last_name, note, offer_id, stripe_customer_id, stripe_subscription_id, current_period_end, cancel_at_period_end, source, test_phone, started_at) values
 ('00000000-0000-0000-0000-00002000d701', :'tz', 'jean@lecteur.fr', 'Jean', 'Dupont', 'rappeler Jean', '00000000-0000-0000-0000-00002000e701', 'cus_1', 'sub_1', now(), true, 'checkout', '0600000000', '2026-01-05'),
 ('00000000-0000-0000-0000-00002000d702', :'ty', 'jean@lecteur.fr', 'Jean', 'Dupont', null, null, null, null, null, false, 'manual', null, now());
insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, status) values ('00000000-0000-0000-0000-00002000d701', :'tz', '1 rue de Jean', '75001', 'Paris', 'ok');
insert into public.subscriber_events(tenant_id, subscriber_id, type, page) values (:'tz', '00000000-0000-0000-0000-00002000d701', 'article_view', '/jean');
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref) values (:'tz', '00000000-0000-0000-0000-00002000d701', 900, 'paid', 'stripe', 'in_a7');
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at, next_on) values (:'tz', '00000000-0000-0000-0000-00002000d701', 'in_b7', 900, now(), current_date);
insert into public.reader_codes(tenant_id, email, code_hash, expires_at) values (:'tz', 'jean@lecteur.fr', repeat('a', 64), now()), (:'ty', 'jean@lecteur.fr', repeat('b', 64), now());
select set_config('t.tz', :'tz', false), set_config('t.ty', :'ty', false);

-- A1. Même le propriétaire ne l'appelle pas directement (Stripe serait oublié)
select pg_temp.as_user('00000000-0000-0000-0000-0000000020a7');
do $$ begin
  perform public.anonymize_subscriber(current_setting('t.tz')::uuid, '00000000-0000-0000-0000-00002000d701', null);
  raise exception 'appel direct autorisé';
exception when insufficient_privilege then null; end $$;
reset role;

-- A2. Effacement complet, chiffres conservés, autre compte intact
do $$ declare s public.subscribers; tz uuid := current_setting('t.tz')::uuid; id1 uuid := '00000000-0000-0000-0000-00002000d701'; begin
  assert not public.anonymize_subscriber(current_setting('t.ty')::uuid, id1, null), 'abonné d''un autre compte refusé';
  assert public.anonymize_subscriber(tz, id1, '00000000-0000-0000-0000-0000000020a7'), 'anonymisé';
  assert not public.anonymize_subscriber(tz, id1, null), 'une seule fois';
  select * into s from public.subscribers where id = id1;
  assert to_jsonb(s)::text !~* 'jean|dupont|cus_1|sub_1|0600000000', 'plus aucune trace : ' || to_jsonb(s)::text;
  assert s.status = 'cancelled' and s.cancelled_at is not null and s.anonymized_at is not null and not s.cancel_at_period_end, 'résilié';
  assert s.offer_id is not null and s.source = 'checkout' and s.started_at = '2026-01-05', 'chiffres gardés';
  assert (select count(*) from public.payments where subscriber_id = id1) = 1, 'paiement gardé';
  assert (select status = 'stopped' and next_on is null from public.payment_reminders where invoice_id = 'in_b7'), 'relance arrêtée';
  assert not exists (select 1 from public.reader_codes where tenant_id = tz), 'codes effacés';
  assert exists (select 1 from public.reader_codes where tenant_id = current_setting('t.ty')::uuid), 'codes de l''autre compte gardés';
  assert not exists (select 1 from public.subscriber_events where subscriber_id = id1), 'activité effacée';
  assert not exists (select 1 from public.subscriber_addresses where subscriber_id = id1), 'adresse effacée';
  assert (select email from public.subscribers where id = '00000000-0000-0000-0000-00002000d702') = 'jean@lecteur.fr', 'autre compte intact';
  assert (select actor from public.audit_log where action = 'subscriber.anonymized' and target = id1::text) = '00000000-0000-0000-0000-0000000020a7', 'journal';
end $$;

-- A3. Rien ne revient, ni par le serveur, ni par un membre ; une formule reste supprimable ; la personne peut se réabonner
do $$ declare s public.subscribers; id1 uuid := '00000000-0000-0000-0000-00002000d701'; begin
  update public.subscribers set email = 'jean@lecteur.fr', first_name = 'Jean', status = 'active', stripe_customer_id = 'cus_1', anonymized_at = null where id = id1;
  select * into s from public.subscribers where id = id1;
  assert to_jsonb(s)::text !~* 'jean|cus_1' and s.status = 'cancelled' and s.cancelled_at is not null and s.anonymized_at is not null, 'ligne figée';
  perform public.record_subscriber_event(current_setting('t.tz')::uuid, id1, 'article_view', '/x', null, now());
  assert not exists (select 1 from public.subscriber_events where subscriber_id = id1), 'visite ignorée';
  begin
    insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, status) values (id1, current_setting('t.tz')::uuid, 'x', '75001', 'Paris', 'ok');
    raise exception 'adresse acceptée' using errcode = 'P0002';
  exception when raise_exception then null; end;
  delete from public.offers where id = '00000000-0000-0000-0000-00002000e701';
  assert (select offer_id is null from public.subscribers where id = id1), 'formule détachée';
  insert into public.subscribers(tenant_id, email) values (current_setting('t.tz')::uuid, 'jean@lecteur.fr');
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000020a7');
update public.subscribers set note = 'Jean', status = 'active' where id = '00000000-0000-0000-0000-00002000d701';
do $$ begin
  assert (select note is null and status = 'cancelled' from public.subscribers where id = '00000000-0000-0000-0000-00002000d701'), 'membre : ligne figée';
end $$;
reset role;
alter table public.subscribers drop column test_phone;
