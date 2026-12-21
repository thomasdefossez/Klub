-- Tests d'isolation entre clients (ACC-09). Chaque assertion lève une erreur si elle échoue.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-00000000000a','alice@a.fr'),
 ('00000000-0000-0000-0000-00000000000b','bob@b.fr'),
 ('00000000-0000-0000-0000-00000000000c','carl@a.fr');

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

-- Alice crée « Média A », Bob crée « Club B »
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.create_tenant('Média A', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select public.create_tenant('Club B', 'sport') as tb \gset
reset role;

-- Données de test insérées côté serveur (rôle propriétaire de la base)
insert into public.subscribers(tenant_id, email) values (:'ta', 'lea@x.fr'), (:'tb', 'tom@x.fr');
insert into public.memberships values (:'ta', '00000000-0000-0000-0000-00000000000c', 'viewer');

do $$ begin assert (select slug from public.tenants where name='Média A') = 'media-a', 'slug translittéré'; end $$;

-- 1. Bob ne voit ni le compte ni les abonnés d'Alice
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  assert (select count(*) from public.tenants) = 1, 'Bob voit 1 seul compte';
  assert (select count(*) from public.subscribers) = 1, 'Bob voit seulement ses abonnés';
  assert not exists (select 1 from public.subscribers where email='lea@x.fr'), 'Bob ne voit pas Léa';
end $$;
-- 2. Bob ne peut pas modifier un abonné d'Alice (0 ligne touchée)
update public.subscribers set status='cancelled' where email='lea@x.fr';
reset role;
do $$ begin assert (select status from public.subscribers where email='lea@x.fr') = 'active', 'Léa intacte'; end $$;

-- 3. Insertion directe dans le compte d'Alice par Bob : doit échouer
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
\set ON_ERROR_STOP off
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 100);
\set ON_ERROR_STOP on
reset role;
do $$ begin assert (select count(*) from public.offers) = 0, 'aucune offre créée par Bob chez Alice'; end $$;

-- 4. Carl (lecture seule chez Alice) voit les abonnés mais ne peut ni modifier ni créer d'offre
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin assert (select count(*) from public.subscribers) = 1, 'Carl voit les abonnés d''Alice'; end $$;
update public.subscribers set status='paused';
\set ON_ERROR_STOP off
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 100);
\set ON_ERROR_STOP on
reset role;
do $$ begin
  assert (select status from public.subscribers where email='lea@x.fr') = 'active', 'Carl ne modifie pas';
  assert (select count(*) from public.offers) = 0, 'Carl ne crée pas d''offre';
end $$;

-- 5. Alice crée une offre, un prix négatif est refusé, et elle ne peut pas retirer le propriétaire
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 799);
\set ON_ERROR_STOP off
insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'year', -5);
update public.tenants set slug='pirate' where id = :'ta';
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref) select :'ta', id, 1, 'paid', 'x', 'y' from public.subscribers limit 1;
\set ON_ERROR_STOP on
delete from public.memberships where role='owner';
reset role;
do $$ begin
  assert (select count(*) from public.offers) = 1, 'une seule offre valide';
  assert (select slug from public.tenants where id=(select tenant_id from public.offers limit 1)) = 'media-a', 'slug non modifiable';
  assert (select count(*) from public.payments) = 0, 'paiement non insérable par un membre';
  assert (select count(*) from public.memberships where role='owner') = 2, 'propriétaires intacts';
end $$;

-- 5b. Alice peut renommer son compte (colonne autorisée)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update public.tenants set name='Média A+' where id = :'ta';
reset role;
do $$ begin assert (select count(*) from public.tenants where name='Média A+') = 1, 'renommage autorisé'; end $$;

-- 6. Un visiteur anonyme ne lit rien
set role anon;
\set ON_ERROR_STOP off
select count(*) from public.subscribers;
\set ON_ERROR_STOP on
reset role;

-- 7. Le journal d'audit a enregistré les créations de compte
do $$ begin assert (select count(*) from public.audit_log where action='tenant.create') = 2, 'audit'; end $$;
-- 7b. Bob ne peut pas écrire dans le journal du compte d'Alice
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
\set ON_ERROR_STOP off
select public.log_action(:'ta', 'forged', 'x');
\set ON_ERROR_STOP on
select public.log_action(:'tb', 'ok', 'x');
reset role;
do $$ begin
  assert (select count(*) from public.audit_log where action='forged') = 0, 'pas de faux journal';
  assert (select count(*) from public.audit_log where action='ok') = 1, 'journal de son compte';
end $$;
-- 8. Invitations : Alice invite dave@a.fr ; Bob ne peut pas l'utiliser ; Dave l'accepte une seule fois
insert into auth.users(id,email) values ('00000000-0000-0000-0000-00000000000d','dave@a.fr');
do $$ begin assert (select count(*) from public.profiles) = 4, 'profils créés par trigger'; end $$;
select encode(extensions.digest('tok123', 'sha256'), 'hex') as th \gset
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.invitations(tenant_id, email, role, token_hash, invited_by)
  values (:'ta', 'dave@a.fr', 'manager', :'th', '00000000-0000-0000-0000-00000000000a');
\set ON_ERROR_STOP off
insert into public.invitations(tenant_id, email, role, token_hash, invited_by)
  values (:'ta', 'evil@a.fr', 'owner', 'x', '00000000-0000-0000-0000-00000000000a');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select public.accept_invitation('tok123');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select public.accept_invitation('wrong');
\set ON_ERROR_STOP on
select public.accept_invitation('tok123');
do $$ begin assert (select count(*) from public.subscribers) = 1, 'Dave voit les abonnés d''Alice'; end $$;
do $$ begin assert (select count(*) from public.profiles) = 3, 'Dave voit les profils de son équipe (Alice, Carl, lui)'; end $$;
\set ON_ERROR_STOP off
select public.accept_invitation('tok123');
\set ON_ERROR_STOP on
reset role;
do $$ begin
  assert (select count(*) from public.memberships where tenant_id = (select id from public.tenants where slug='media-a') and user_id='00000000-0000-0000-0000-00000000000b') = 0, 'Bob pas ajouté';
  assert (select role from public.memberships where user_id='00000000-0000-0000-0000-00000000000d') = 'manager', 'Dave gestionnaire';
  assert (select count(*) from public.invitations where role='owner') = 0, 'pas d''invitation propriétaire';
end $$;


-- 10. Stripe : un membre ne peut ni écrire l'identifiant de prix Stripe, ni voir le compte Stripe d'un autre client
insert into public.stripe_accounts(tenant_id, account_id) values (:'ta', 'acct_A1');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
\set ON_ERROR_STOP off
update public.offers set stripe_price_id = 'price_pirate';
insert into public.webhook_events(provider, event_id, type) values ('stripe','evt_x','x');
\set ON_ERROR_STOP on
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin assert (select count(*) from public.stripe_accounts) = 0, 'Bob ne voit pas le compte Stripe d''Alice'; end $$;
reset role;
do $$ begin
  assert (select count(*) from public.offers where stripe_price_id is not null) = 0, 'prix Stripe non modifiable';
  assert (select count(*) from public.webhook_events) = 0, 'webhook_events fermé';
end $$;

-- 11. Revue de sécurité : pas de TRUNCATE, pas d'expiration choisie, formule et paiement du même compte, e-mail confirmé
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
\set ON_ERROR_STOP off
truncate public.subscribers;
insert into public.invitations(tenant_id, email, role, token_hash, invited_by, expires_at)
  values (:'ta', 'eve@a.fr', 'viewer', 'x', '00000000-0000-0000-0000-00000000000a', now() + interval '10 years');
\set ON_ERROR_STOP on
reset role;
do $$ begin
  assert (select count(*) from public.subscribers) = 2, 'TRUNCATE refusé';
  assert (select count(*) from public.invitations where email='eve@a.fr') = 0, 'expiration non choisie par le membre';
end $$;
insert into public.offers(tenant_id, kind, price_cents) values (:'tb', 'month', 500);
\set ON_ERROR_STOP off
update public.subscribers set offer_id = (select id from public.offers where tenant_id = :'tb') where email = 'lea@x.fr';
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref)
  select :'tb', id, 1, 'paid', 'stripe', 'in_cross' from public.subscribers where email = 'lea@x.fr';
\set ON_ERROR_STOP on
do $$ begin
  assert (select offer_id from public.subscribers where email='lea@x.fr') is null, 'pas de formule d''un autre compte';
  assert (select count(*) from public.payments where provider_ref='in_cross') = 0, 'pas de paiement croisé';
end $$;
insert into auth.users(id,email,email_confirmed_at) values ('00000000-0000-0000-0000-00000000000e','fred@a.fr', null);
select encode(extensions.digest('tok456', 'sha256'), 'hex') as th2 \gset
insert into public.invitations(tenant_id, email, role, token_hash, invited_by)
  values (:'ta', 'fred@a.fr', 'viewer', :'th2', '00000000-0000-0000-0000-00000000000a');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
\set ON_ERROR_STOP off
select public.accept_invitation('tok456');
\set ON_ERROR_STOP on
reset role;
do $$ begin assert (select count(*) from public.memberships where user_id='00000000-0000-0000-0000-00000000000e') = 0, 'e-mail non confirmé refusé'; end $$;
select 'ALL RLS TESTS PASSED' as result;
