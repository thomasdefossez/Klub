-- Espace éditeur : seul l'éditeur y accède, un client (même propriétaire) n'obtient rien.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a5','editeur@klubo.fr'),
 ('00000000-0000-0000-0000-0000000000b5','nina@n.fr');
insert into public.platform_admins(user_id) values ('00000000-0000-0000-0000-0000000000a5');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

-- E0. L'éditeur avec son seul mot de passe (aal1) est refusé partout ; le code à usage unique (aal2) ouvre l'accès
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select set_config('request.jwt.claims', '{"aal":"aal1"}', false);
do $$ declare q text; begin
  assert public.is_platform_admin(), 'compte éditeur reconnu';
  foreach q in array array['select * from public.admin_clients()', 'select * from public.admin_invites()', 'select * from public.admin_next_pricing()',
    'select public.admin_invite(''Abc'',''a@b.fr'')', 'select public.admin_remove_invite(gen_random_uuid())',
    'select public.admin_client_detail(gen_random_uuid())', 'select public.admin_set_suspended(gen_random_uuid(), true)', 'select public.admin_save_pricing(1,0,0,0)']
  loop
    begin execute q; raise exception 'autorisé sans double authentification : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
-- Toute la suite se fait en aal2 : la cliente reste refusée même avec une double authentification
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);

-- L'éditeur invite Nina avant qu'elle ait un compte
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_invite('Nina Mag', 'Nina@N.fr');
do $$ begin
  assert (select array_agg(email) from public.admin_invites()) = array['nina@n.fr'], 'invitation visible';
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
select public.create_tenant('Nina Mag', 'media') as tn \gset
reset role;
insert into public.subscribers(tenant_id, email, status) values (:'tn','x@n.fr','active'), (:'tn','y@n.fr','cancelled');
select set_config('t.tn', :'tn', false);

-- E1. Une cliente propriétaire : aucune fonction ni table éditeur, et ne peut ni se suspendre ni se réactiver
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
do $$ declare q text; begin
  assert not public.is_platform_admin(), 'cliente non éditeur';
  foreach q in array array[
    'select * from public.admin_clients()', 'select * from public.admin_invites()', 'select * from public.admin_next_pricing()',
    'select public.admin_invite(''Abc'',''a@b.fr'')', 'select public.admin_remove_invite(gen_random_uuid())',
    'select public.admin_set_suspended(''' || current_setting('t.tn') || ''', false)',
    'select public.admin_save_pricing(1,0,0,0)', 'select public.assert_platform_admin()', 'select public.log_editor(null,''x'',''y'')',
    'select public.admin_client_detail(''' || current_setting('t.tn') || ''')', 'select * from public.api_usage',
    'select public.count_api_call(''' || current_setting('t.tn') || ''', ''me'')',
    'select * from public.platform_admins', 'insert into public.platform_admins(user_id) values (auth.uid())',
    'select * from public.client_invites', 'select * from public.klubo_pricing', 'update public.klubo_pricing set rate_10k = 0',
    'update public.tenants set suspended_at = null']
  loop
    begin execute q; raise exception 'autorisé à tort : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;

-- E2. Anonyme : seulement la grille publique
set role anon;
do $$ begin
  assert (select rate_10k from public.current_pricing()) = 0.10, 'grille publique lisible';
  begin perform public.is_platform_admin(); raise exception 'anon autorisé'; exception when insufficient_privilege then null; end;
  begin perform public.admin_clients(); raise exception 'anon autorisé'; exception when insufficient_privilege then null; end;
  begin perform public.admin_client_detail(gen_random_uuid()); raise exception 'anon autorisé'; exception when insufficient_privilege then null; end;
  begin perform public.count_api_call(gen_random_uuid(), 'me'); raise exception 'anon autorisé'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- E3. L'éditeur voit les chiffres, suspend et réactive ; l'invitation acceptée disparaît ; aucun accès aux abonnés eux-mêmes
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
do $$ declare c record; begin
  select * into c from public.admin_clients() where id = current_setting('t.tn')::uuid;
  assert c.active_count = 1 and not c.stripe_ok and not c.offers_ok and not c.brand_ok and c.suspended_at is null, 'chiffres du client';
  assert (select count(*) from public.admin_invites()) = 0, 'invitation acceptée retirée';
  assert (select count(*) from public.subscribers) = 0, 'aucun abonné visible par l''éditeur';
  perform public.admin_set_suspended(c.id, true);
  assert (select a.suspended_at from public.admin_clients() a where a.id = c.id) is not null, 'suspendu';
  perform public.admin_set_suspended(c.id, false);
  assert (select a.suspended_at from public.admin_clients() a where a.id = c.id) is null, 'réactivé';
  begin perform public.admin_set_suspended(gen_random_uuid(), true); raise exception 'client inconnu accepté'; exception when no_data_found then null; end;
end $$;

reset role;

-- E3 bis. Fiche client : appels comptés, options et équipe, sans aucun abonné
select public.count_api_call(:'tn', 'access'), public.count_api_call(:'tn', 'access'), public.count_api_call(:'tn', 'me');
insert into public.api_usage(tenant_id, day, endpoint, calls) values (:'tn', current_date - 45, 'access', 100);
do $$ begin
  begin perform public.count_api_call(current_setting('t.tn')::uuid, 'autre'); raise exception 'type d''appel inconnu accepté'; exception when check_violation then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
do $$ declare d jsonb; begin
  d := public.admin_client_detail(current_setting('t.tn')::uuid);
  assert d->'api' = '{"access":2,"me":1}'::jsonb, 'appels des 30 derniers jours';
  assert d->'team'->0->>'email' = 'nina@n.fr' and d->'team'->0->>'role' = 'owner' and jsonb_array_length(d->'team') = 1, 'équipe';
  assert not (d->>'paywall')::boolean and (d->>'reminders')::boolean and d->>'domain' is null, 'options';
  assert d::text not like '%x@n.fr%' and d::text not like '%y@n.fr%', 'aucun abonné dans la fiche';
end $$;

-- E4. Un nouveau tarif ne change pas le mois en cours, et peut être corrigé avant son entrée en vigueur
do $$ begin
  perform public.admin_save_pricing(500, 0.2, 0.1, 0.05);
  perform public.admin_save_pricing(800, 0.2, 0.1, 0.05);
  assert (select free_subscribers from public.current_pricing()) = 1000, 'mois en cours inchangé';
  assert (select free_subscribers from public.admin_next_pricing()) = 800, 'mois suivant enregistré';
  begin perform public.admin_save_pricing(-1, 0, 0, 0); raise exception 'grille invalide acceptée'; exception when check_violation then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.audit_log where action in ('tenant.suspend','tenant.resume') and tenant_id = current_setting('t.tn')::uuid) = 2, 'journal';
  assert (select count(*) from public.audit_log where action in ('editor.invite','editor.pricing') and actor = '00000000-0000-0000-0000-0000000000a5') = 3, 'journal éditeur';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
do $$ begin
  assert (select count(*) from public.audit_log where action like 'editor.%') = 0, 'journal éditeur invisible aux clients';
end $$;
reset role;
\echo 'OK espace éditeur'
