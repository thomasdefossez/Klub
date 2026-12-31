-- Reprise des abonnés d'un autre outil : droits, reprise, mise à jour, échéances, paiement par Klubo, annulation. Personnes inventées.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000001a1','lea-import@l.fr'),
 ('00000000-0000-0000-0000-0000000001b1','marc-import@m.fr'),
 ('00000000-0000-0000-0000-0000000001c1','gestion-import@l.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000001a1');
select public.create_tenant('Lea Import', 'media') as tl \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000001b1');
select public.create_tenant('Marc Import', 'media') as tm \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tl', '00000000-0000-0000-0000-0000000001c1', 'manager');
insert into public.offers(tenant_id, kind, price_cents) values (:'tl', 'month', 799) returning id as ol \gset
insert into public.offers(tenant_id, kind, price_cents) values (:'tm', 'month', 599) returning id as om \gset
insert into public.subscribers(tenant_id, email, source, stripe_subscription_id) values (:'tl', 'paye@x.fr', 'checkout', 'sub_import_1');
insert into public.subscribers(tenant_id, email, source) values (:'tl', 'demo@x.fr', 'import'); -- ancienne étiquette, sans reprise
select set_config('i.tl', :'tl', false), set_config('i.tm', :'tm', false), set_config('i.ol', :'ol', false), set_config('i.om', :'om', false);
create function pg_temp.sub(m text) returns public.subscribers language sql as $$ select * from public.subscribers where email = m and tenant_id = current_setting('i.tl')::uuid $$;
create function pg_temp.d(n int) returns text language sql security definer as $$ select (public.paris_today() + n)::text $$;
create function pg_temp.day(t timestamptz) returns date language sql as $$ select (t at time zone 'Europe/Paris')::date $$;
create function pg_temp.refused(q text) returns text language plpgsql as $$
begin execute q; return null; exception when others then return sqlstate; end $$;

-- I1. Réservé au propriétaire et aux admins de ce média ; les fonctions internes sont fermées
select pg_temp.as_user('00000000-0000-0000-0000-0000000001c1');
do $$ begin assert pg_temp.refused(format('select public.import_start(%L)', current_setting('i.tl'))) = '42501', 'gestionnaire refusé'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000001b1');
do $$ begin
  assert pg_temp.refused(format('select public.import_start(%L)', current_setting('i.tl'))) = '42501', 'autre média refusé';
  assert pg_temp.refused(format('select * from public.import_check(%L, array[''paye@x.fr''])', current_setting('i.tl'))) = '42501', 'on ne sonde pas les abonnés d''un autre';
  assert pg_temp.refused('select public.end_imports()') = '42501', 'passage quotidien : serveur seul';
end $$;
reset role;

-- I2. Reprise
select pg_temp.as_user('00000000-0000-0000-0000-0000000001a1');
select public.import_start(:'tl') as i1 \gset
select set_config('i.i1', :'i1', false);
do $$
declare
  r jsonb;
  rows jsonb := jsonb_build_array(
    jsonb_build_object('email', ' Anna@X.fr ', 'first', 'Anna', 'last', 'Roy', 'offer', current_setting('i.ol'), 'status', 'active', 'start', '2019-03-01', 'end', pg_temp.d(30)),
    jsonb_build_object('email', 'bob@x.fr', 'offer', current_setting('i.om'), 'status', 'active', 'end', pg_temp.d(0)),
    jsonb_build_object('email', 'sansfin@x.fr', 'status', 'paused'),
    jsonb_build_object('email', 'paye@x.fr', 'first', 'Pirate', 'status', 'active', 'end', pg_temp.d(30)),
    jsonb_build_object('email', 'demo@x.fr', 'status', 'active', 'end', pg_temp.d(30)),
    jsonb_build_object('email', 'inconnu@x.fr', 'status', 'ended'),
    jsonb_build_object('email', 'faux', 'status', 'active'),
    jsonb_build_object('email', 'passe@x.fr', 'status', 'active', 'end', pg_temp.d(-1)),
    jsonb_build_object('email', 'etat@x.fr', 'status', 'cancelled'));
  c record;
begin
  select * into c from public.import_check(current_setting('i.tl')::uuid, array['Anna@x.fr', 'bob@x.fr', 'paye@x.fr']);
  assert c.fresh = 2 and c.known = 0 and c.kept = 1, 'contrôle avant reprise';
  r := public.import_rows(current_setting('i.tl')::uuid, current_setting('i.i1')::uuid, rows);
  assert r = '{"created": 3, "updated": 0, "kept": 2, "refused": 3}', r::text;
  -- Rejouer le même paquet (réseau coupé) ne crée personne de plus
  r := public.import_rows(current_setting('i.tl')::uuid, current_setting('i.i1')::uuid, rows);
  assert r->>'created' = '0' and r->>'updated' = '3', r::text;
end $$;
reset role;
do $$
declare s public.subscribers := pg_temp.sub('anna@x.fr');
begin
  assert s.source = 'import' and s.status = 'active' and s.offer_id::text = current_setting('i.ol') and s.first_name = 'Anna', 'anna reprise';
  assert pg_temp.day(s.started_at) = '2019-03-01' and pg_temp.day(s.current_period_end) = public.paris_today() + 30 and s.cancel_at_period_end, 'ancienneté et échéance';
  assert (pg_temp.sub('bob@x.fr')).offer_id is null, 'jamais l''offre d''un autre média';
  assert (pg_temp.sub('sansfin@x.fr')).status = 'paused' and not (pg_temp.sub('sansfin@x.fr')).cancel_at_period_end, 'sans échéance';
  assert (pg_temp.sub('paye@x.fr')).first_name is null and (pg_temp.sub('paye@x.fr')).import_id is null, 'un abonné Klubo n''est jamais touché';
  assert not exists (select 1 from public.subscriber_emails e join public.subscribers x on x.id = e.subscriber_id where x.tenant_id = current_setting('i.tl')::uuid), 'aucun e-mail';
  assert not exists (select 1 from public.subscriber_addresses where tenant_id = current_setting('i.tl')::uuid), 'pas d''adresse sans l''option papier';
end $$;

-- I3. Le dernier jour payé est compris ; le lendemain, l'accès se ferme. Les autres ne bougent pas.
select public.end_imports();
do $$ begin assert (pg_temp.sub('bob@x.fr')).status = 'active', 'dernier jour compris'; end $$;
update public.subscribers set current_period_end = public.import_day(public.paris_today() - 1) where email = 'bob@x.fr' and tenant_id = :'tl';
select public.end_imports();
do $$ begin
  assert (pg_temp.sub('bob@x.fr')).status = 'cancelled' and (pg_temp.sub('anna@x.fr')).status = 'active' and (pg_temp.sub('sansfin@x.fr')).status = 'paused' and (pg_temp.sub('demo@x.fr')).status = 'active', 'fermeture à l''échéance';
end $$;

-- I4. Nouveau fichier : rouvre un accès arrivé à son terme, ferme un abonné parti, respecte une résiliation de l'équipe
update public.subscribers set status = 'cancelled' where email = 'sansfin@x.fr' and tenant_id = :'tl';
select pg_temp.as_user('00000000-0000-0000-0000-0000000001a1');
select public.import_start(:'tl') as i2 \gset
select set_config('i.i2', :'i2', false);
do $$ declare r jsonb; begin
  r := public.import_rows(current_setting('i.tl')::uuid, current_setting('i.i2')::uuid, jsonb_build_array(
    jsonb_build_object('email', 'bob@x.fr', 'status', 'active', 'end', pg_temp.d(31)),
    jsonb_build_object('email', 'anna@x.fr', 'status', 'ended'),
    jsonb_build_object('email', 'sansfin@x.fr', 'status', 'active'),
    jsonb_build_object('email', 'chloe@x.fr', 'status', 'active', 'end', pg_temp.d(60))));
  assert r = '{"created": 1, "updated": 2, "kept": 1, "refused": 0}', r::text;
end $$;
reset role;
do $$ begin
  assert (pg_temp.sub('bob@x.fr')).status = 'active' and pg_temp.day((pg_temp.sub('bob@x.fr')).current_period_end) = public.paris_today() + 31, 'échéance prolongée';
  assert (pg_temp.sub('anna@x.fr')).status = 'cancelled', 'partie dans l''ancien outil';
  assert (pg_temp.sub('sansfin@x.fr')).status = 'cancelled', 'résiliée par l''équipe';
end $$;

-- I5. L'équipe rouvre un accès terminé : il ne se referme pas le lendemain
update public.subscribers set status = 'active' where email = 'anna@x.fr' and tenant_id = :'tl';
select public.end_imports();
do $$ begin assert (pg_temp.sub('anna@x.fr')).status = 'active' and (pg_temp.sub('anna@x.fr')).current_period_end is null, 'rouvert par l''équipe'; end $$;

-- I6. Elle paie par Klubo : abonnée ordinaire, qui garde son ancienneté ; ni l'échéance, ni l'annulation ne la touchent plus
update public.subscribers set stripe_subscription_id = 'sub_import_2', started_at = now(), current_period_end = now() + interval '30 days' where email = 'anna@x.fr' and tenant_id = :'tl';
do $$ declare s public.subscribers := pg_temp.sub('anna@x.fr'); begin
  assert s.import_id is null and s.source = 'checkout' and pg_temp.day(s.started_at) = '2019-03-01', 'passée à Klubo';
end $$;

-- I7. Annulation : les personnes ajoutées partent, sauf celles qui paient déjà
select pg_temp.as_user('00000000-0000-0000-0000-0000000001b1');
do $$ begin assert pg_temp.refused(format('select public.import_undo(%L, %L)', current_setting('i.tm'), current_setting('i.i1'))) = 'P0002', 'pas celle d''un autre média'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000001a1');
do $$ begin assert public.import_undo(current_setting('i.tl')::uuid, current_setting('i.i1')::uuid) = 2, 'bob et sansfin'; end $$;
reset role;
do $$ begin
  assert (select array_agg(email order by email) from public.subscribers where tenant_id = current_setting('i.tl')::uuid) = array['anna@x.fr', 'chloe@x.fr', 'demo@x.fr', 'paye@x.fr'], 'restent les autres';
end $$;
update public.subscriber_imports set created_at = now() - interval '8 days' where id = :'i2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000001a1');
do $$ begin
  assert pg_temp.refused(format('select public.import_undo(%L, %L)', current_setting('i.tl'), current_setting('i.i2'))) = 'P0002', 'plus d''annulation après 7 jours';
  assert pg_temp.refused(format('select public.import_rows(%L, %L, ''[]'')', current_setting('i.tl'), current_setting('i.i2'))) = 'P0002', 'une vieille reprise ne se remplit plus';
end $$;
reset role;

-- I8. Avec l'option papier : l'adresse est reprise une fois, et une correction de l'équipe n'est pas écrasée
update public.klubo_options set mode = 'incl' where key = 'print';
select pg_temp.as_user('00000000-0000-0000-0000-0000000001a1');
select public.import_start(:'tl') as i3 \gset
select set_config('i.i3', :'i3', false);
do $$ declare
  a jsonb := jsonb_build_object('email', 'papier@x.fr', 'status', 'active', 'end', pg_temp.d(30), 'line1', '1 rue Haute', 'postcode', '01000', 'city', 'Bourg');
begin
  perform public.import_rows(current_setting('i.tl')::uuid, current_setting('i.i3')::uuid, jsonb_build_array(a));
  update public.subscriber_addresses set line1 = '2 rue Basse' where subscriber_id = (pg_temp.sub('papier@x.fr')).id;
  perform public.import_rows(current_setting('i.tl')::uuid, current_setting('i.i3')::uuid, jsonb_build_array(a));
end $$;
reset role;
do $$ begin
  assert (select line1 || status || reason from public.subscriber_addresses where subscriber_id = (pg_temp.sub('papier@x.fr')).id) = '2 rue Basseuncheckedimported', 'adresse reprise, correction gardée';
  perform public.anonymize_subscriber(current_setting('i.tl')::uuid, (pg_temp.sub('papier@x.fr')).id, null);
  assert not exists (select 1 from public.subscribers where import_id::text = current_setting('i.i3')), 'une personne anonymisée sort de la reprise';
end $$;
update public.klubo_options set mode = 'off' where key = 'print';
select 'import: ok';
