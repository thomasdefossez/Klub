-- Listes d'abonnés : contenu des trois listes, démarrage sans fausse alerte, isolation entre marques.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000000ea9','lea-listes@l.fr'),
 ('00000000-0000-0000-0000-000000000eb9','marc-listes@m.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000ea9');
select public.create_tenant('Lea Listes', 'media') as tl \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000eb9');
select public.create_tenant('Marc Listes', 'media') as tm \gset
reset role;
select set_config('l.tl', :'tl', false), set_config('l.tm', :'tm', false);

insert into public.subscribers(tenant_id, email, status, started_at) values
 (:'tl', 'assidu@x.fr', 'active', now() - interval '90 days'),
 (:'tl', 'absent@x.fr', 'active', now() - interval '90 days'),
 (:'tl', 'jamais@x.fr', 'active', now() - interval '90 days'),
 (:'tl', 'suspendu@x.fr', 'paused', now() - interval '90 days'),
 (:'tl', 'parti@x.fr', 'cancelled', now() - interval '90 days'),
 (:'tl', 'repris@x.fr', 'active', now() - interval '90 days'),
 (:'tl', 'nouveau@x.fr', 'active', now() - interval '2 days'),
 (:'tl', 'abandon@x.fr', 'cancelled', now() - interval '2 days');
insert into public.subscribers(tenant_id, kind, org_name, email, started_at) values (:'tl', 'organization', 'Bibliothèque', 'biblio@x.fr', now() - interval '90 days');
insert into public.offers(tenant_id, kind, price_cents, print) values (:'tl', 'month', 799, true);
insert into public.subscribers(tenant_id, email, started_at, offer_id) select :'tl', 'papier@x.fr', now() - interval '90 days', id from public.offers where tenant_id = :'tl' and kind = 'month';
update public.subscribers set tracking = true where tenant_id = :'tl';
create function pg_temp.sid(m text) returns uuid language sql as $$ select id from public.subscribers where email = m and tenant_id = current_setting('l.tl')::uuid $$;
create function pg_temp.members(flag text) returns text[] language plpgsql as $$
declare r text[];
begin
  execute format('select coalesce(array_agg(email order by email), ''{}'') from public.subscriber_lists($1, now() - interval ''5 days'') where %I', flag)
    into r using current_setting('l.tl')::uuid;
  return r;
end $$;

-- L1. Aucune visite enregistrée chez ce média : personne à risque
select pg_temp.as_user('00000000-0000-0000-0000-000000000ea9');
do $$ begin assert pg_temp.members('at_risk') = '{}', 'pas de fausse alerte sans paywall'; end $$;
reset role;

-- L2. Suivi commencé il y a 10 jours : toujours personne
insert into public.subscriber_events(tenant_id, subscriber_id, type, at) values (:'tl', pg_temp.sid('assidu@x.fr'), 'article_view', now() - interval '10 days');
select pg_temp.as_user('00000000-0000-0000-0000-000000000ea9');
do $$ begin assert pg_temp.members('at_risk') = '{}', 'pas de fausse alerte au démarrage'; end $$;
reset role;

-- L3. Suivi ancien : absent et jamais venu, mais ni l'assidu, ni le suspendu, ni l'abonnement repris hier
insert into public.subscriber_events(tenant_id, subscriber_id, type, at) values
 (:'tl', pg_temp.sid('assidu@x.fr'), 'login', now() - interval '80 days'),
 (:'tl', pg_temp.sid('absent@x.fr'), 'article_view', now() - interval '47 days'),
 (:'tl', pg_temp.sid('suspendu@x.fr'), 'login', now() - interval '47 days'),
 (:'tl', pg_temp.sid('repris@x.fr'), 'login', now() - interval '47 days'),
 (:'tl', pg_temp.sid('repris@x.fr'), 'reactivated', now() - interval '1 day');
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, status, failed_at, next_on) values
 (:'tl', pg_temp.sid('assidu@x.fr'), 'in_l1', 799, 'open', now() - interval '4 days', current_date + 3),
 (:'tl', pg_temp.sid('assidu@x.fr'), 'in_l2', 799, 'open', now() - interval '1 day', current_date + 2),
 (:'tl', pg_temp.sid('nouveau@x.fr'), 'in_l3', 799, 'recovered', now() - interval '1 day', null),
 (:'tl', pg_temp.sid('parti@x.fr'), 'in_l4', 799, 'open', now() - interval '9 days', null);
select pg_temp.as_user('00000000-0000-0000-0000-000000000ea9');
do $$
declare tl uuid := current_setting('l.tl')::uuid;
begin
  assert pg_temp.members('at_risk') = array['absent@x.fr', 'jamais@x.fr'], 'à risque, sans organisation ni formule papier';
  assert (select last_visit is null and quiet_since < now() - interval '79 days' from public.subscriber_lists(tl, now()) where email = 'jamais@x.fr'), 'jamais venu';
  assert pg_temp.members('failed') = array['assidu@x.fr'], 'paiement refusé';
  assert (select count(*) = 1 and min(next_on) = current_date + 2 and min(failed_at) < now() - interval '3 days' from public.subscriber_lists(tl, now()) where failed), 'une ligne par abonné';
  assert pg_temp.members('fresh') = array['nouveau@x.fr'], 'nouveaux, sans les paiements abandonnés';
  assert public.subscriber_list_counts(tl, now() - interval '5 days') = '{"all": 10, "risk": 2, "failed": 1, "new": 1}'::jsonb, 'compteurs';
end $$;
reset role;

-- L3 bis. Un lecteur qui refuse le suivi, ou dont l'accord n'a jamais été transmis, n'est pas signalé
update public.subscribers set tracking = false where email = 'absent@x.fr' and tenant_id = :'tl';
update public.subscribers set tracking = null where email = 'jamais@x.fr' and tenant_id = :'tl';
select pg_temp.as_user('00000000-0000-0000-0000-000000000ea9');
do $$ begin assert pg_temp.members('at_risk') = '{}', 'à risque sans accord'; end $$;
reset role;

-- L4. Marc et les anonymes ne voient rien de Léa
select pg_temp.as_user('00000000-0000-0000-0000-000000000eb9');
do $$ begin
  assert (select count(*) from public.subscriber_lists(current_setting('l.tl')::uuid, now())) = 0, 'Marc lit les listes de Léa';
  assert public.subscriber_list_counts(current_setting('l.tl')::uuid, now())->>'all' = '0', 'Marc lit les compteurs de Léa';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.subscriber_lists(current_setting('l.tl')::uuid, now()); raise exception 'anon lit les listes';
  exception when insufficient_privilege then null; end;
  begin perform public.subscriber_list_counts(current_setting('l.tl')::uuid, now()); raise exception 'anon lit les compteurs';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'ALL LIST TESTS PASSED';
