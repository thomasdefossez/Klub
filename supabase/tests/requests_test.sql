-- Demandes des abonnés : créées par la transmission, isolées par marque, statut réservé à l'équipe, effacées à temps.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000024a1','eva@e.fr'), ('00000000-0000-0000-0000-0000000024b1','max@m.fr'),
 ('00000000-0000-0000-0000-0000000024c1','lecture@e.fr'), ('00000000-0000-0000-0000-0000000024d1','gestion@e.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000024a1');
select public.create_tenant('Eva Mag', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000024b1');
select public.create_tenant('Max Mag', 'media') as tb \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values
 (:'ta', '00000000-0000-0000-0000-0000000024c1', 'viewer'), (:'ta', '00000000-0000-0000-0000-0000000024d1', 'manager');
insert into public.subscribers(id, tenant_id, email) values
 ('00000000-0000-0000-0000-0000000241a1', :'ta', 'r1@l.fr'), ('00000000-0000-0000-0000-0000000241a2', :'ta', 'r2@l.fr');
insert into public.assistant_conversations(id, tenant_id, subscriber_id, messages) values
 ('00000000-0000-0000-0000-0000000242a1', :'ta', '00000000-0000-0000-0000-0000000241a1', '[{"q":"q1","a":"a1"}]'),
 ('00000000-0000-0000-0000-0000000242a2', :'ta', '00000000-0000-0000-0000-0000000241a2', '[{"q":"q2","a":"a2"}]');
select set_config('t.ta', :'ta', false), set_config('t.tb', :'tb', false);

select set_config('request.jwt.claim.sub', '', false); -- le serveur appelle sans utilisateur

-- R0. Sans l'option : transmise par e-mail seulement, rien n'est enregistré
do $$ declare ta uuid := current_setting('t.ta')::uuid; l1 uuid := '00000000-0000-0000-0000-0000000241a1'; h record; begin
  select * into h from public.assistant_hand_over(ta, l1, 'it');
  assert h.id is not null and h.request_id is null and not exists (select 1 from public.support_requests where tenant_id = ta), 'sans option';
  update public.assistant_conversations set handed_at = null where id = h.id;
end $$;
insert into public.tenant_options(tenant_id, option_key, state) values (:'ta', 'tickets', 'gift'), (:'tb', 'tickets', 'gift');

-- R1. Transmettre crée la demande, une seule fois ; une nouvelle tentative ne fait pas de doublon
do $$ declare ta uuid := current_setting('t.ta')::uuid; l1 uuid := '00000000-0000-0000-0000-0000000241a1'; l2 uuid := '00000000-0000-0000-0000-0000000241a2'; h record; begin
  assert (select count(*) from public.assistant_hand_over(current_setting('t.tb')::uuid, l1, 'it')) = 0, 'autre marque';
  select * into h from public.assistant_hand_over(ta, l1, 'it');
  assert h.id = '00000000-0000-0000-0000-0000000242a1', 'conversation';
  assert (select locale = 'it' and status = 'open' and messages->0->>'q' = 'q1' from public.support_requests where id = h.request_id), 'demande créée';
  assert (select count(*) from public.assistant_hand_over(ta, l1, 'it')) = 0, 'une seule fois';
  update public.assistant_conversations set handed_at = null where id = h.id;
  assert (select request_id from public.assistant_hand_over(ta, l1)) = h.request_id, 'même demande';
  perform public.assistant_hand_over(ta, l2); -- appel du code déjà en ligne, sans langue
  assert (select count(*) from public.support_requests where tenant_id = ta) = 2, 'deux demandes';
  insert into public.support_replies(request_id, tenant_id, author, body) values (h.request_id, ta, '00000000-0000-0000-0000-0000000024a1', 'Bonjour');
end $$;

-- R2. L'équipe lit et change le statut, rien d'autre
select pg_temp.as_user('00000000-0000-0000-0000-0000000024d1');
do $$ declare q text; ta text := current_setting('t.ta'); begin
  assert (select count(*) from public.support_requests) = 2 and (select count(*) from public.support_replies) = 1, 'gestion : lit';
  update public.support_requests set status = 'done' where subscriber_id = '00000000-0000-0000-0000-0000000241a1';
  assert (select status from public.support_requests where subscriber_id = '00000000-0000-0000-0000-0000000241a1') = 'done', 'gestion : classe';
  foreach q in array array[
    'update public.support_requests set messages = ''[]''', 'update public.support_requests set tenant_id = gen_random_uuid()',
    'delete from public.support_requests', 'delete from public.support_replies', 'update public.support_replies set body = ''x''',
    'insert into public.support_requests(tenant_id, subscriber_id, messages) values (''' || ta || ''', ''00000000-0000-0000-0000-0000000241a1'', ''[]'')',
    'insert into public.support_replies(request_id, tenant_id, body) select id, tenant_id, ''x'' from public.support_requests',
    'select * from public.assistant_hand_over(''' || ta || ''', ''00000000-0000-0000-0000-0000000241a1'', ''fr'')']
  loop
    begin execute q; raise exception 'autorisé à tort : %', q;
    exception when insufficient_privilege then null; end;
  end loop;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000024c1');
do $$ begin
  assert (select count(*) from public.support_requests) = 2, 'lecture seule : lit';
  update public.support_requests set status = 'open';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000024b1');
do $$ begin
  assert (select count(*) from public.support_requests) = 0 and (select count(*) from public.support_replies) = 0, 'autre marque : ne voit rien';
  update public.support_requests set status = 'open';
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.support_requests; raise exception 'anon lit'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.support_replies; raise exception 'anon lit'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Option arrêtée : même la propriétaire ne voit et ne change plus rien
update public.tenant_options set ends_on = public.paris_today() where tenant_id = :'ta' and option_key = 'tickets';
select pg_temp.as_user('00000000-0000-0000-0000-0000000024a1');
do $$ begin
  assert (select count(*) from public.support_requests) = 0 and (select count(*) from public.support_replies) = 0, 'option arrêtée : invisible';
  update public.support_requests set status = 'open';
end $$;
reset role;

-- R3. Anonymisation et 12 mois : demandes et réponses effacées
do $$ declare ta uuid := current_setting('t.ta')::uuid; l1 uuid := '00000000-0000-0000-0000-0000000241a1'; l2 uuid := '00000000-0000-0000-0000-0000000241a2'; begin
  assert (select status from public.support_requests where subscriber_id = l1) = 'done', 'statut intact';
  assert public.anonymize_subscriber(ta, l1, null), 'anonymisé';
  assert not exists (select 1 from public.support_requests where subscriber_id = l1) and not exists (select 1 from public.support_replies where tenant_id = ta), 'effacées';
  begin insert into public.support_requests(tenant_id, subscriber_id, messages) values (ta, l1, '[]'); raise exception 'anonymisé accepté' using errcode = 'P0002';
  exception when raise_exception then null; end;
  update public.support_requests set created_at = now() - interval '11 months' where subscriber_id = l2;
  perform public.purge_assistant();
  assert exists (select 1 from public.support_requests where subscriber_id = l2), 'gardée 12 mois';
  update public.support_requests set created_at = now() - interval '13 months' where subscriber_id = l2;
  perform public.purge_assistant();
  assert not exists (select 1 from public.support_requests where subscriber_id = l2), 'purge';
end $$;
