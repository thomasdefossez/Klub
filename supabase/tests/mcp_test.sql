-- Assistants IA (MCP) : accord, jetons, cloisonnement entre médias, rôles, étendue, coupure, limites et journal.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000040a1','eva@mcp.fr'), ('00000000-0000-0000-0000-0000000040b1','max@mcp.fr'), ('00000000-0000-0000-0000-0000000040c1','lecture@mcp.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.h(t text) returns text language sql as $$ select encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;
-- Un appel qui doit être refusé avec ce code d'erreur
create or replace function pg_temp.refused(q text, code text) returns void language plpgsql as $$
declare got text := 'aucune erreur';
begin
  begin execute q; exception when others then got := sqlstate; end;
  if got <> code then raise exception 'attendu %, reçu % : %', code, got, q; end if;
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000040a1');
select public.create_tenant('Eva MCP', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040b1');
select public.create_tenant('Max MCP', 'media') as tb \gset
reset role;
select set_config('t.ta', :'ta', false), set_config('t.tb', :'tb', false);
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000040c1', 'viewer');
insert into public.offers(id, tenant_id, kind, price_cents) values ('00000000-0000-0000-0000-0000000041a0', :'ta', 'month', 790);
insert into public.subscribers(id, tenant_id, email, first_name, last_name, offer_id, status, started_at, note) values
 ('00000000-0000-0000-0000-0000000041a1', :'ta', 'zoe@l.fr', 'Zoé', 'Petit', '00000000-0000-0000-0000-0000000041a0', 'active', now() - interval '40 days', 'note secrète'),
 ('00000000-0000-0000-0000-0000000041a2', :'ta', 'a_b%c@l.fr', null, null, null, 'paused', now() - interval '3 days', null),
 ('00000000-0000-0000-0000-0000000041b1', :'tb', 'intrus@l.fr', 'Zoé', 'Autre', null, 'active', now(), null);
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref, paid_at) values
 (:'ta', '00000000-0000-0000-0000-0000000041a1', 790, 'paid', 't', 'mcp1', now() - interval '32 days'), (:'ta', '00000000-0000-0000-0000-0000000041a1', 790, 'failed', 't', 'mcp2', now() - interval '2 days'),
 (:'tb', '00000000-0000-0000-0000-0000000041b1', 99900, 'paid', 't', 'mcp3', now());
insert into public.subscriber_addresses(subscriber_id, tenant_id, line1, postcode, city, country, status) values ('00000000-0000-0000-0000-0000000041a1', :'ta', '1 rue Cachée', '75001', 'Paris', 'FR', 'ok');
insert into public.support_requests(tenant_id, subscriber_id, messages) values
 (:'ta', '00000000-0000-0000-0000-0000000041a1', '[{"q":"Où est ma facture ?","a":"Ici."}]'), (:'tb', '00000000-0000-0000-0000-0000000041b1', '[{"q":"secret de Max","a":"x"}]');
update public.tenants set einvoice_iban = case when id = :'ta' then 'FR7630006000011234567890189' else 'FR7612345678901234567890123' end where id in (:'ta', :'tb');
insert into public.einvoices(id, tenant_id, subscriber_id, sandbox, year, seq, prefix, seller_number, buyer_name, total_cents, iban, issued_on, due_on, status, superpdp_id) values
 (gen_random_uuid(), :'ta', '00000000-0000-0000-0000-0000000041a1', false, 2026, 1, 'UNI', '000000011', 'Univ A', 12000, 'FR7612345', '2026-01-01', '2026-02-01', 'sent', 4001),
 (gen_random_uuid(), :'tb', '00000000-0000-0000-0000-0000000041b1', false, 2026, 1, 'MAX', '000000012', 'Client de Max', 5000, 'FR7699999', '2026-01-01', '2026-02-01', 'sent', 4002);

-- M1. Coupé par défaut : aucun accord possible. Un membre en lecture seule ne peut pas l'allumer.
select pg_temp.as_user('00000000-0000-0000-0000-0000000040a1');
select pg_temp.refused(format('select public.mcp_approve(%L, ''claude'', true, %L, ''ch'')', :'ta', pg_temp.h('c1')), '42501');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040c1');
update public.tenants set mcp_enabled = true where id = :'ta';
reset role;
do $$ begin assert not (select mcp_enabled from public.tenants where id = current_setting('t.ta')::uuid), 'lecture seule : allumé à tort'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040a1');
update public.tenants set mcp_enabled = true where id = :'ta';
-- Eva ne peut pas donner accès au média de Max, même allumé
reset role; update public.tenants set mcp_enabled = true where id = :'tb'; select pg_temp.as_user('00000000-0000-0000-0000-0000000040a1');
select pg_temp.refused(format('select public.mcp_approve(%L, ''claude'', true, %L, ''ch'')', :'tb', pg_temp.h('c1')), '42501');
select public.mcp_approve(:'ta', 'claude', true, pg_temp.h('c1'), 'ch');
-- Rien de tout cela n'est ouvert à un membre, même propriétaire
do $$ declare q text; begin
  foreach q in array array['select * from public.mcp_tokens', 'insert into public.mcp_connections(tenant_id, user_id, client, people) select tenant_id, user_id, client, true from public.mcp_connections',
    'update public.mcp_connections set people = true', 'select public.mcp_redeem('''','''','''','''','''')', 'select public.mcp_refresh('''','''','''','''')', 'select * from public.mcp_session('''')',
    'select public.mcp_call('''','''',''{}'')', 'select public.mcp_overview(gen_random_uuid(), 1)', 'select public.mcp_subscribers(gen_random_uuid(), ''{}'')', 'select public.mcp_subscriber(gen_random_uuid(), gen_random_uuid())',
    'select public.mcp_requests(gen_random_uuid(), ''{}'')', 'select public.mcp_invoices(gen_random_uuid(), ''{}'')', 'select public.mcp_issue(gen_random_uuid(), '''', '''')', 'insert into public.mcp_calls(tenant_id, connection_id, client, tool) values (gen_random_uuid(), gen_random_uuid(), '''', '''')', 'delete from public.mcp_calls']
  loop perform pg_temp.refused(q, '42501'); end loop;
end $$;
reset role; set role anon;
select pg_temp.refused(q, '42501') from unnest(array['select * from public.mcp_connections', 'select * from public.mcp_calls', 'select public.mcp_approve(gen_random_uuid(), ''claude'', true, '''', '''')', 'select public.mcp_call('''','''',''{}'')']) q;
reset role;
select set_config('request.jwt.claim.sub', '', false); -- le serveur appelle sans utilisateur

-- M2. Le code : bon vérificateur, bon assistant, une seule fois ; rejoué, tout tombe
do $$ declare ta uuid := current_setting('t.ta')::uuid; begin
  assert (select count(*) from public.mcp_session(pg_temp.h('c1'))) = 0, 'un code n''est pas un jeton';
  assert public.mcp_redeem(pg_temp.h('c1'), 'claude', 'ch', pg_temp.h('a1'), pg_temp.h('r1')) is true, 'échange';
  assert (select tenant_id = ta and tools = array['overview', 'search_subscribers', 'get_subscriber', 'list_invoices'] from public.mcp_session(pg_temp.h('a1'))), 'droits du propriétaire';
  assert (select count(*) from public.mcp_session(pg_temp.h('r1'))) = 0, 'un jeton de renouvellement ne lit rien';
  assert public.mcp_redeem(pg_temp.h('c1'), 'claude', 'ch', pg_temp.h('x'), pg_temp.h('y')) is null, 'code rejoué';
  assert not exists (select 1 from public.mcp_connections where tenant_id = ta), 'rejeu : connexion coupée';
end $$;
create function pg_temp.link(u text, t uuid, people boolean, n text, cl text default 'claude') returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claim.sub', u, true);
  perform public.mcp_approve(t, cl, people, pg_temp.h('c' || n), 'ch');
  perform set_config('request.jwt.claim.sub', '', true);
  assert public.mcp_redeem(pg_temp.h('c' || n), cl, 'ch', pg_temp.h('a' || n), pg_temp.h('r' || n)) = people, 'lien ' || n;
end $$;
do $$ declare ta uuid := current_setting('t.ta')::uuid; eva text := '00000000-0000-0000-0000-0000000040a1'; begin
  perform set_config('request.jwt.claim.sub', eva, true);
  perform public.mcp_approve(ta, 'claude', true, pg_temp.h('c2'), 'ch'); perform public.mcp_approve(ta, 'claude', true, pg_temp.h('c3'), 'ch'); perform public.mcp_approve(ta, 'claude', true, pg_temp.h('c4'), 'ch');
  perform set_config('request.jwt.claim.sub', '', true);
  assert public.mcp_redeem(pg_temp.h('c2'), 'claude', 'faux', pg_temp.h('x'), pg_temp.h('y')) is null, 'mauvais vérificateur';
  assert public.mcp_redeem(pg_temp.h('c3'), 'chatgpt', 'ch', pg_temp.h('x'), pg_temp.h('y')) is null, 'autre assistant';
  update public.mcp_tokens set expires_at = now() - interval '1 second' where hash = pg_temp.h('c4');
  assert public.mcp_redeem(pg_temp.h('c4'), 'claude', 'ch', pg_temp.h('x'), pg_temp.h('y')) is null, 'code périmé';
  assert not exists (select 1 from public.mcp_connections where tenant_id = ta), 'codes refusés : rien ne reste';
end $$;

-- M3. Renouvellement : nouveau jeton à chaque fois, tolérance d'une minute, vol détecté
do $$ declare ta uuid := current_setting('t.ta')::uuid; eva text := '00000000-0000-0000-0000-0000000040a1'; begin
  perform pg_temp.link(eva, ta, true, '5');
  assert public.mcp_refresh(pg_temp.h('a5'), 'claude', pg_temp.h('x'), pg_temp.h('y')) is null, 'un jeton de lecture ne renouvelle pas';
  assert public.mcp_refresh(pg_temp.h('r5'), 'claude', pg_temp.h('a6'), pg_temp.h('r6')), 'renouvelé';
  assert public.mcp_refresh(pg_temp.h('r5'), 'claude', pg_temp.h('a7'), pg_temp.h('r7')), 'réponse perdue : redemandé aussitôt';
  assert (select count(*) from public.mcp_session(pg_temp.h('a7'))) = 1, 'nouveau jeton';
  update public.mcp_tokens set used_at = now() - interval '2 minutes' where hash = pg_temp.h('r5');
  assert public.mcp_refresh(pg_temp.h('r5'), 'claude', pg_temp.h('x'), pg_temp.h('y')) is null, 'jeton volé';
  assert (select count(*) from public.mcp_session(pg_temp.h('a7'))) = 0, 'vol : tout est coupé';
  perform pg_temp.link(eva, ta, true, '8');
  update public.mcp_tokens set expires_at = now() where hash = pg_temp.h('a8');
  perform pg_temp.refused(format('select public.mcp_call(%L, ''overview'', ''{}'')', pg_temp.h('a8')), '28000');
  -- Relier de nouveau remplace, sans toucher à l'autre assistant
  perform pg_temp.link(eva, ta, false, '9', 'chatgpt'); perform pg_temp.link(eva, ta, true, '10');
  assert (select count(*) from public.mcp_connections where tenant_id = ta) = 2 and (select count(*) from public.mcp_session(pg_temp.h('a9'))) = 1, 'un accord par assistant';
end $$;

-- M4. Cloisonnement : Eva ne lit que son média, quels que soient les paramètres
insert into public.tenant_options(tenant_id, option_key, state) values (:'ta', 'tickets', 'gift'), (:'tb', 'tickets', 'gift');
do $$ declare tb text := current_setting('t.tb'); t text := pg_temp.h('a10'); r jsonb; all_text text; begin
  r := public.mcp_call(t, 'search_subscribers', jsonb_build_object('query', 'zoé', 'tenant_id', tb, 'p_tenant', tb));
  assert (r->>'total')::int = 1 and r->'subscribers'->0->>'email' = 'zoe@l.fr', 'recherche : ' || r;
  assert public.mcp_call(t, 'get_subscriber', '{"id":"00000000-0000-0000-0000-0000000041b1"}') is null, 'fiche d''un autre média';
  assert jsonb_array_length(public.mcp_call(t, 'get_subscriber', '{"id":"00000000-0000-0000-0000-0000000041a1"}')->'payments') = 2, 'paiements';
  assert (public.mcp_call(t, 'list_requests', '{}')->>'total')::int = 1 and (public.mcp_call(t, 'list_invoices', '{}')->>'total')::int = 1, 'demandes et factures';
  r := public.mcp_call(t, 'overview', '{"months": 3}');
  assert (r->>'active_subscribers')::int = 1 and (r->>'paused_subscribers')::int = 1 and r->'active_by_plan' = '{"month": 1}' and (r->>'failed_payments_last_30_days')::int = 1 and jsonb_array_length(r->'by_month') = 3, 'chiffres : ' || r;
  assert (r->'by_month'->2->>'subscribers_at_end')::int = 2 and (select sum((m->>'revenue')::numeric) from jsonb_array_elements(r->'by_month') m) = 7.9, 'par mois : ' || r;
  all_text := concat(r, public.mcp_call(t, 'search_subscribers', '{"limit": 1000}'), public.mcp_call(t, 'get_subscriber', '{"id":"00000000-0000-0000-0000-0000000041a1"}'), public.mcp_call(t, 'list_requests', '{}'), public.mcp_call(t, 'list_invoices', '{}'));
  assert all_text !~* 'max|intrus|secr|cachée|75001|FR76|stripe', 'donnée qui ne doit pas sortir : ' || all_text;
  -- Un % ou un _ saisi se cherche tel quel ; une valeur hostile reste une valeur
  assert (public.mcp_call(t, 'search_subscribers', '{"query":"%"}')->>'total')::int = 1 and (public.mcp_call(t, 'search_subscribers', '{"query":"'' or true --"}')->>'total')::int = 0, 'jokers';
  assert (public.mcp_call(t, 'search_subscribers', '{"last_payment":"failed"}')->>'total')::int = 1 and (public.mcp_call(t, 'search_subscribers', '{"plan":"year"}')->>'total')::int = 0
    and (public.mcp_call(t, 'search_subscribers', '{"status":"paused","type":"individual"}')->>'total')::int = 1, 'filtres';
end $$;

-- M5. L'étendue de l'accord et le rôle, relus à chaque appel
do $$ declare ta uuid := current_setting('t.ta')::uuid; v text := '00000000-0000-0000-0000-0000000040c1'; q text; begin
  foreach q in array array['search_subscribers', 'get_subscriber', 'list_requests', 'list_invoices', 'mcp_overview', ''] loop
    perform pg_temp.refused(format('select public.mcp_call(%L, %L, ''{}'')', pg_temp.h('a9'), q), '42501'); -- chiffres seulement
  end loop;
  perform pg_temp.link(v, ta, true, '11');
  assert (select tools = array['overview', 'search_subscribers', 'get_subscriber', 'list_requests'] from public.mcp_session(pg_temp.h('a11'))), 'lecture seule : pas de factures';
  perform pg_temp.refused(format('select public.mcp_call(%L, ''list_invoices'', ''{}'')', pg_temp.h('a11')), '42501');
  update public.memberships set role = 'manager' where user_id = v::uuid;
  assert (select 'list_invoices' = any(tools) from public.mcp_session(pg_temp.h('a11'))), 'promu gestionnaire';
  update public.memberships set role = 'viewer' where user_id = v::uuid;
  delete from public.tenant_options where tenant_id = ta;
  perform pg_temp.refused(format('select public.mcp_call(%L, ''list_requests'', ''{}'')', pg_temp.h('a11')), '42501');
end $$;

-- M6. Un abonné anonymisé n'a plus ni nom ni e-mail, et ne se retrouve pas par recherche
select public.anonymize_subscriber(:'ta', '00000000-0000-0000-0000-0000000041a1', null);
do $$ declare t text := pg_temp.h('a10'); r jsonb; begin
  r := public.mcp_call(t, 'get_subscriber', '{"id":"00000000-0000-0000-0000-0000000041a1"}');
  assert r->>'name' is null and r->>'email' is null and (r->>'anonymized')::boolean, 'anonymisé : ' || r;
  assert (public.mcp_call(t, 'search_subscribers', '{"query":"anonyme"}')->>'total')::int = 0, 'introuvable';
end $$;

-- M7. Limites et journal, sans question ni résultat
do $$ declare t text := pg_temp.h('a11'); i int; begin
  for i in 1..30 loop perform public.mcp_call(t, 'overview', '{}'); end loop;
  perform pg_temp.refused(format('select public.mcp_call(%L, ''overview'', ''{}'')', t), '54000');
  update public.mcp_calls set at = now() - interval '2 minutes' where client = 'claude';
  perform public.mcp_call(t, 'overview', '{}');
  insert into public.mcp_calls(tenant_id, connection_id, client, tool, at) select current_setting('t.ta')::uuid, gen_random_uuid(), 'claude', 'overview', now() - interval '1 hour' from generate_series(1, 1000);
  perform pg_temp.refused(format('select public.mcp_call(%L, ''overview'', ''{}'')', t), '54000');
  delete from public.mcp_calls where user_id is null;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040c1');
do $$ begin
  assert (select count(*) from public.mcp_calls) = 0, 'journal : réservé aux propriétaire et admins';
  assert (select count(*) from public.mcp_connections) = 1, 'lecture seule : voit la sienne';
end $$;
delete from public.mcp_connections where user_id <> '00000000-0000-0000-0000-0000000040c1';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040b1');
do $$ begin assert (select count(*) from public.mcp_connections) = 0 and (select count(*) from public.mcp_calls) = 0, 'autre média : ne voit rien'; end $$;
delete from public.mcp_connections;
reset role;
do $$ begin assert (select count(*) from public.mcp_connections where tenant_id = current_setting('t.ta')::uuid) = 3, 'rien n''a été coupé à tort'; end $$;

-- M8. Couper : le sien, celui d'un membre retiré, puis tous
select pg_temp.as_user('00000000-0000-0000-0000-0000000040a1');
do $$ begin assert (select count(*) from public.mcp_connections) = 3 and (select count(*) from public.mcp_calls) > 30, 'propriétaire : voit tout'; end $$;
delete from public.mcp_connections where client = 'chatgpt';
delete from public.memberships where user_id = '00000000-0000-0000-0000-0000000040c1';
reset role;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select count(*) from public.mcp_session(pg_temp.h('a9'))) + (select count(*) from public.mcp_session(pg_temp.h('a11'))) = 0, 'coupés aussitôt';
  assert public.mcp_refresh(pg_temp.h('r11'), 'claude', pg_temp.h('x'), pg_temp.h('y')) is null, 'membre retiré : plus de renouvellement';
  assert (select count(*) from public.mcp_session(pg_temp.h('a10'))) = 1, 'les autres restent';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000040a1');
update public.tenants set mcp_enabled = false where id = :'ta';
update public.tenants set mcp_enabled = true where id = :'ta';
reset role;
do $$ begin
  assert (select count(*) from public.mcp_session(pg_temp.h('a10'))) = 0 and (select count(*) from public.mcp_tokens k join public.mcp_connections c on c.id = k.connection_id where c.tenant_id = current_setting('t.ta')::uuid) = 0, 'coupé puis rallumé : rien ne revient';
end $$;
delete from public.tenants where id in (:'ta', :'tb');
delete from auth.users where email like '%@mcp.fr';
\echo 'MCP : tout est conforme'
