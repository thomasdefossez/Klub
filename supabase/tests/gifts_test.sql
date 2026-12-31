-- Offrir un article : nombre par mois, places par lien, un seul article par lien, cloisonnement, effacement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000064a1','gina@g.fr'), ('00000000-0000-0000-0000-0000000064b1','hugo@h.fr'), ('00000000-0000-0000-0000-0000000064c1','vera@g.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000064a1');
select public.create_tenant('Gina Mag', 'media') as tg \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000064b1');
select public.create_tenant('Hugo Mag', 'media') as th \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tg', '00000000-0000-0000-0000-0000000064c1', 'viewer');
select set_config('t.tg', :'tg', false), set_config('t.th', :'th', false);
insert into public.subscribers(id, tenant_id, email, status) values
  ('00000000-0000-0000-0000-000000640001', :'tg', 'abo@l.fr', 'active'), ('00000000-0000-0000-0000-000000640002', :'tg', 'parti@l.fr', 'cancelled');

do $$ declare tg uuid := current_setting('t.tg')::uuid; th uuid := current_setting('t.th')::uuid; s uuid := '00000000-0000-0000-0000-000000640001'; a record; b record; begin
  -- Éteint tant que le média n'a rien réglé
  assert (select state from public.article_gift_create(tg, s, 'aaaaaaaa', 14, 2)) = 'off', 'éteint au départ';
  insert into public.paywall_settings(tenant_id, gift_per_month) values (tg, 2), (th, 2);
  begin update public.paywall_settings set gift_per_month = 21 where tenant_id = tg; raise exception 'borne ignorée'; exception when check_violation then null; end;
  assert (select state from public.article_gift_create(tg, '00000000-0000-0000-0000-000000640002', 'aaaaaaaa', 14, 2)) = 'off', 'abonnement terminé';
  assert (select state from public.article_gift_create(th, s, 'aaaaaaaa', 14, 2)) = 'off', 'abonné d''un autre média';

  select * into a from public.article_gift_create(tg, s, 'aaaaaaaa', 14, 2);
  assert a.state = 'ok' and a.remaining = 1 and a.seats = 2 and a.expires_at > now() + interval '13 days', 'premier article';
  select * into b from public.article_gift_create(tg, s, 'aaaaaaaa', 14, 2);
  assert b.id = a.id and b.remaining = 1, 'même article : même lien, pas recompté';

  assert public.article_gift_open(tg, a.id, 'aaaaaaaa'), 'lien bon';
  assert not public.article_gift_open(tg, a.id, 'bbbbbbbb', 'ami@l.fr'), 'un autre article';
  assert not public.article_gift_open(th, a.id, 'aaaaaaaa', 'ami@l.fr'), 'un autre média';
  assert not public.article_gift_open(tg, gen_random_uuid(), 'aaaaaaaa', 'ami@l.fr'), 'lien inventé';
  assert not exists (select 1 from public.article_gift_readers), 'aucune place prise jusqu''ici';
  assert public.article_gift_open(tg, a.id, 'aaaaaaaa', 'ami@l.fr') and public.article_gift_open(tg, a.id, 'aaaaaaaa', 'AMI@l.fr'), 'relecture, même adresse';
  assert public.article_gift_open(tg, a.id, 'aaaaaaaa', 'deux@l.fr'), 'deuxième ami';
  assert not public.article_gift_open(tg, a.id, 'aaaaaaaa', 'trois@l.fr') and not public.article_gift_open(tg, a.id, 'aaaaaaaa'), 'lien plein';
  assert public.article_gift_open(tg, a.id, 'aaaaaaaa', 'ami@l.fr'), 'lien plein, ami déjà venu';

  select * into b from public.article_gift_create(tg, s, 'aaaaaaaa', 14, 2);
  assert b.id <> a.id and b.remaining = 0, 'lien plein : un nouveau, compté';
  assert (select state from public.article_gift_create(tg, s, 'cccccccc', 14, 2)) = 'limit', 'nombre du mois atteint';
  assert (select state from public.article_gift_create(tg, s, 'aaaaaaaa', 14, 2)) = 'ok', 'lien encore ouvert : redonné';
  update public.article_gifts set created_at = now() - interval '32 days', expires_at = now() - interval '1 day' where id = b.id;
  assert not public.article_gift_open(tg, b.id, 'aaaaaaaa', 'ami@l.fr'), 'lien expiré';
  assert (select state from public.article_gift_create(tg, s, 'cccccccc', 14, 2)) = 'ok', 'le mois passé ne compte plus';
  update public.paywall_settings set gift_per_month = 0 where tenant_id = tg;
  assert not public.article_gift_open(tg, a.id, 'aaaaaaaa', 'ami@l.fr'), 'média qui éteint : liens coupés';
  update public.paywall_settings set gift_per_month = 2 where tenant_id = tg;
  insert into public.subscribers(id, tenant_id, email, created_at) values ('00000000-0000-0000-0000-000000640003', tg, 'Ami@l.fr', now() + interval '1 hour');
end $$;

-- Le média voit des totaux, jamais les liens ; un autre média et un inconnu ne voient rien
select pg_temp.as_user('00000000-0000-0000-0000-0000000064c1');
do $$ declare tg uuid := current_setting('t.tg')::uuid; begin
  assert (select (gifts, readers, subscribed) = (3, 2, 1) from public.article_gift_stats(tg)), 'totaux';
  begin perform 1 from public.article_gifts; raise exception 'liens lisibles'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.article_gift_readers; raise exception 'amis lisibles'; exception when insufficient_privilege then null; end;
  begin perform public.article_gift_create(tg, '00000000-0000-0000-0000-000000640001', 'dddddddd', 14, 5); raise exception 'création par un membre'; exception when insufficient_privilege then null; end;
  begin perform public.article_gift_open(tg, gen_random_uuid(), 'dddddddd'); raise exception 'ouverture par un membre'; exception when insufficient_privilege then null; end;
  begin perform public.article_gift_forget(tg, 'deux@l.fr'); raise exception 'effacement en lecture seule'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000064b1');
do $$ begin
  begin perform public.article_gift_stats(current_setting('t.tg')::uuid); raise exception 'totaux d''un autre'; exception when insufficient_privilege then null; end;
  begin perform public.article_gift_forget(current_setting('t.tg')::uuid, 'deux@l.fr'); raise exception 'effacement chez un autre'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform public.article_gift_stats(current_setting('t.tg')::uuid); raise exception 'anon'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Effacement : à la demande, puis avec l'abonné (reçus et offerts)
select pg_temp.as_user('00000000-0000-0000-0000-0000000064a1');
do $$ declare tg uuid := current_setting('t.tg')::uuid; begin
  assert public.article_gift_forget(tg, 'Deux@l.fr') and not public.article_gift_forget(tg, 'deux@l.fr'), 'effacé une fois';
end $$;
reset role;
select public.anonymize_subscriber(:'tg', '00000000-0000-0000-0000-000000640003', '00000000-0000-0000-0000-0000000064a1');
do $$ begin
  assert not exists (select 1 from public.article_gift_readers), 'ami abonné puis anonymisé';
  assert exists (select 1 from public.article_gifts), 'les liens restent';
end $$;
select public.anonymize_subscriber(:'tg', '00000000-0000-0000-0000-000000640001', '00000000-0000-0000-0000-0000000064a1');
do $$ begin
  assert not exists (select 1 from public.article_gifts), 'liens de l''abonné effacés';
end $$;
select 'GIFTS OK';
