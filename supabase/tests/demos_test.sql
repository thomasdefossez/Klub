-- Démos des prospects : seul l'éditeur, en double authentification, les prépare et les lit. (Suite de editor_test.sql.)
\set ON_ERROR_STOP on
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

-- D1. Refusé : cliente même en aal2, éditeur en aal1, visiteur anonyme
select set_config('t.calls', $q$["select * from public.admin_demos()", "select public.admin_create_demo('Abc','https://a.fr/x','fr','#111111','#222222',null,'x')", "select public.admin_update_demo(gen_random_uuid(),'Abc','#111111','#222222',true)", "select public.admin_remove_demo(gen_random_uuid())", "select public.demo_opened(gen_random_uuid())", "select * from public.prospect_demos", "update public.prospect_demos set opens = 0", "delete from public.prospect_demos"]$q$, false);
create or replace function pg_temp.all_refused(who text) returns void language plpgsql as $$
declare q text; begin
  for q in select jsonb_array_elements_text(current_setting('t.calls')::jsonb) loop
    begin execute q; raise exception '% : autorisé à tort : %', who, q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
select pg_temp.all_refused('cliente');
reset role;
select set_config('request.jwt.claims', '{"aal":"aal1"}', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select pg_temp.all_refused('éditeur sans code');
reset role;
set role anon;
select pg_temp.all_refused('anonyme');
reset role;

-- D2. L'éditeur crée, modifie, supprime ; les valeurs dangereuses sont refusées par la base elle-même
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
do $$ declare v uuid; d record; begin
  v := public.admin_create_demo('Le Média', 'https://lemedia.fr/a', 'fr', '#123456', '#ABCDEF', 'https://lemedia.fr/i.png', '<p>x</p>');
  perform set_config('t.demo', v::text, false);
  perform public.admin_update_demo(v, 'Le Média 2', '#000000', '#FFFFFF', false);
  select * into d from public.admin_demos();
  assert d.id = v and d.name = 'Le Média 2' and d.primary_color = '#000000' and not d.show_logo and d.opens = 0, 'démo modifiée';
  assert d.expires_at between now() + interval '29 days' and now() + interval '31 days', '30 jours';
  begin perform public.admin_update_demo(v, 'Abc', 'red;}', '#FFFFFF', false); raise exception 'couleur acceptée'; exception when check_violation then null; end;
  begin perform public.admin_create_demo('Abc', 'javascript:alert(1)', 'fr', '#123456', '#ABCDEF', null, 'x'); raise exception 'adresse acceptée'; exception when check_violation then null; end;
  begin perform public.admin_create_demo('Abc', 'https://a.fr', 'fr', '#123456', '#ABCDEF', 'http://a.fr/i.png', 'x'); raise exception 'logo accepté'; exception when check_violation then null; end;
end $$;
reset role;

-- D3. Compteur : une visite par demi-heure, rien après la fin
select public.demo_opened(current_setting('t.demo')::uuid), public.demo_opened(current_setting('t.demo')::uuid);
do $$ begin assert (select opens from public.prospect_demos) = 1, 'une seule visite'; end $$;
update public.prospect_demos set last_open_at = now() - interval '31 minutes';
select public.demo_opened(current_setting('t.demo')::uuid);
do $$ begin assert (select opens from public.prospect_demos) = 2, 'deuxième visite'; end $$;
update public.prospect_demos set expires_at = now(), last_open_at = null;
select public.demo_opened(current_setting('t.demo')::uuid);
do $$ begin assert (select opens from public.prospect_demos) = 2, 'démo terminée : rien de compté'; end $$;

-- D4. Terminée : invisible, puis effacée à la création suivante ; suppression à la main
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
do $$ declare v uuid; begin
  assert (select count(*) from public.admin_demos()) = 0, 'terminée invisible';
  v := public.admin_create_demo('Autre', 'https://autre.fr/a', 'en', '#123456', '#ABCDEF', null, 'x');
  perform set_config('t.demo', v::text, false);
end $$;
reset role;
do $$ begin assert (select count(*) from public.prospect_demos) = 1, 'ancienne effacée'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5');
select public.admin_remove_demo(current_setting('t.demo')::uuid);
reset role;
do $$ begin assert (select count(*) from public.prospect_demos) = 0, 'supprimée'; end $$;
select 'demos ok' as resultat;
