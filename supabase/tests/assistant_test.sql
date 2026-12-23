-- Assistant IA : option ouverte par l'éditeur seul, isolation entre marques, limites, compteur, transmission, effacement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000022a1','ana@a.fr'), ('00000000-0000-0000-0000-0000000022b1','bob@b.fr'), ('00000000-0000-0000-0000-0000000022c1','vera@a.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000022a1');
select public.create_tenant('Ana Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000022b1');
select public.create_tenant('Bob Mag', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'ta', '00000000-0000-0000-0000-0000000022c1', 'manager');
insert into public.subscribers(id, tenant_id, email) values
 ('00000000-0000-0000-0000-0000000221a1', :'ta', 'l1@l.fr'), ('00000000-0000-0000-0000-0000000221a2', :'ta', 'l2@l.fr'), ('00000000-0000-0000-0000-0000000221a3', :'ta', 'l3@l.fr');
select set_config('t.ta', :'ta', false), set_config('t.tb', :'tb', false);
select set_config('request.jwt.claims', '{"aal":"aal2"}', false);

-- I1. Une propriétaire ne s'ouvre pas l'option, ne touche ni au compteur, ni aux échanges, ni à une autre marque
select pg_temp.as_user('00000000-0000-0000-0000-0000000022a1');
do $$ declare q text; ta text := current_setting('t.ta'); tb text := current_setting('t.tb'); begin
  foreach q in array array[
    'update public.tenants set assistant_quota = 500', 'insert into public.assistant_usage values (''' || ta || ''', ''2026-12-01'', 0)',
    'update public.assistant_usage set conversations = 0', 'select * from public.assistant_conversations',
    'select public.assistant_ask(''' || ta || ''', ''00000000-0000-0000-0000-0000000221a1'')', 'select public.assistant_answer(gen_random_uuid(), ''q'', ''a'')',
    'select * from public.assistant_hand_over(''' || ta || ''', ''00000000-0000-0000-0000-0000000221a1'')', 'select public.purge_assistant()',
    'select * from public.assistant_config(''' || ta || ''')', 'select public.admin_set_assistant(''' || ta || ''', 500)', 'select public.admin_assistant(''' || ta || ''')',
    'insert into public.assistant_settings(tenant_id) values (''' || tb || ''')', 'delete from public.assistant_settings']
  loop
    begin execute q; raise exception 'autorisé à tort : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
  begin insert into public.assistant_settings(tenant_id, enabled) values (ta::uuid, true); raise exception 'allumé sans adresse' using errcode = 'P0002';
  exception when check_violation then null; end;
  insert into public.assistant_settings(tenant_id, enabled, support_email, knowledge) values (ta::uuid, true, 'aide@a.fr', 'Secret Ana');
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000022b1');
do $$ begin
  assert (select count(*) from public.assistant_settings) = 0, 'réglages d''une autre marque invisibles';
  update public.assistant_settings set enabled = false;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000022c1');
update public.assistant_settings set knowledge = 'piraté';
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.assistant_settings; raise exception 'anon lit'; exception when insufficient_privilege then null; end;
  begin perform public.assistant_ask(gen_random_uuid(), gen_random_uuid()); raise exception 'anon demande'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- I2. Option prise, forfait réglé par l'éditeur (créé par editor_test), limites et compteur
do $$ declare ta uuid := current_setting('t.ta')::uuid; l1 uuid := '00000000-0000-0000-0000-0000000221a1'; l2 uuid := '00000000-0000-0000-0000-0000000221a2'; l3 uuid := '00000000-0000-0000-0000-0000000221a3'; r jsonb; r2 jsonb; begin
  assert (select enabled and knowledge = 'Secret Ana' from public.assistant_settings where tenant_id = ta), 'réglages intacts';
  assert public.assistant_ask(ta, l1)->>'status' = 'off', 'option non prise';
  insert into public.tenant_options(tenant_id, option_key, state) values (ta, 'assistant', 'gift');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a5', false);
  perform public.admin_set_assistant(ta, 2);
  begin perform public.admin_set_assistant(gen_random_uuid(), 2); raise exception 'client inconnu accepté'; exception when no_data_found then null; end;

  r := public.assistant_ask(ta, l1);
  assert r->>'status' = 'ok' and r->'messages' = '[]', 'première question';
  assert not exists (select 1 from public.assistant_usage where tenant_id = ta), 'sans réponse, rien n''est compté';
  r2 := public.assistant_ask(ta, l1);
  assert r2->>'id' = r->>'id', 'même conversation';
  assert jsonb_array_length(public.assistant_answer((r->>'id')::uuid, 'q1', 'a1')) = 1, 'échange gardé';
  perform public.assistant_answer((r->>'id')::uuid, 'q2', 'a2');
  assert (public.admin_assistant(ta)->>'used')::int = 1, 'une conversation, pas deux';
  r := public.assistant_ask(ta, l2);
  perform public.assistant_answer((r->>'id')::uuid, 'q', 'a');
  assert public.assistant_ask(ta, l3)->>'status' = 'quota', 'forfait atteint';
  assert public.assistant_ask(ta, l1)->'messages'->1->>'a' = 'a2', 'conversation en cours terminée malgré le forfait';

  update public.tenants set suspended_at = now() where id = ta;
  assert public.assistant_ask(ta, l1)->>'status' = 'off', 'client suspendu';
  update public.tenants set suspended_at = null where id = ta;
  update public.assistant_conversations set asked = 20 where subscriber_id = l1;
  assert public.assistant_ask(ta, l1)->>'status' = 'too_many', '20 questions par jour';

  -- Transmission : une fois, jamais pour une autre marque
  assert (select count(*) from public.assistant_hand_over(current_setting('t.tb')::uuid, l1)) = 0, 'autre marque';
  assert (select count(*) from public.assistant_hand_over(ta, l1)) = 1, 'transmise';
  assert (select count(*) from public.assistant_hand_over(ta, l1)) = 0, 'une seule fois';

  perform public.admin_set_assistant(ta, 50);
  -- Effacement : anonymisation et 30 jours ; le compteur reste
  assert public.anonymize_subscriber(ta, l1, null), 'anonymisé';
  assert not exists (select 1 from public.assistant_conversations where subscriber_id = l1), 'échanges effacés';
  begin perform public.assistant_ask(ta, l1); raise exception 'anonymisé accepté' using errcode = 'P0002'; exception when raise_exception then null; end;
  update public.assistant_conversations set last_at = now() - interval '31 days' where subscriber_id = l2;
  assert public.purge_assistant() = 1, 'purge';
  assert (public.admin_assistant(ta)->>'used')::int = 2, 'compteur conservé';
end $$;
