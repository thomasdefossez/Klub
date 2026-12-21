-- Paywall : clés lisibles par les membres sans l'empreinte secrète, codes lecteurs invisibles depuis l'application.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a3','ines@i.fr'),
 ('00000000-0000-0000-0000-0000000000b3','jules@j.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select public.create_tenant('Ines Mag', 'media') as ti \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select public.create_tenant('Jules Club', 'sport') as tj \gset
reset role;
insert into public.paywall_keys(tenant_id, site_key, secret_hash, secret_hint) values
 (:'ti', 'pk_aaaaaaaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'abcd'),
 (:'tj', 'pk_bbbbbbbbbbbbbbbbbbbbbbbb', null, null);
insert into public.reader_codes(tenant_id, email, code_hash, expires_at) values (:'ti', 'x@y.fr', repeat('b', 64), now() + interval '10 minutes');
select set_config('t.ti', :'ti', false);

-- P1. Ines voit sa clé publique, pas celle de Jules, jamais l'empreinte secrète, et n'écrit rien
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
do $$ begin
  assert (select count(*) from public.paywall_keys) = 1, 'Ines voit seulement sa clé';
  assert (select site_key from public.paywall_keys) = 'pk_aaaaaaaaaaaaaaaaaaaaaaaa', 'bonne clé';
  begin
    perform secret_hash from public.paywall_keys;
    raise exception 'empreinte secrète lisible';
  exception when insufficient_privilege then null; end;
  begin
    update public.paywall_keys set secret_hash = repeat('c', 64);
    raise exception 'update autorisé';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.reader_codes;
    raise exception 'codes lecteurs lisibles';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- P2. Anonyme : rien
set role anon;
do $$ begin
  begin
    perform 1 from public.paywall_keys;
    raise exception 'anon lit les clés';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- P3. Format des clés contrôlé
do $$ begin
  begin
    insert into public.paywall_keys(tenant_id, site_key) values (gen_random_uuid(), 'pas-une-cle');
    raise exception 'clé mal formée acceptée';
  exception when check_violation or foreign_key_violation then null; end;
end $$;
select 'ALL PAYWALL TESTS PASSED';

-- U1. Synchro des libellés : nouveau texte appliqué si non retouché, retouche manuelle conservée
insert into public.ui_messages(key, locale, value, source) values ('t.a','fr','ancien','ancien'), ('t.b','fr','retouché','ancien');
select public.sync_ui_messages('[{"key":"t.a","locale":"fr","value":"nouveau"},{"key":"t.b","locale":"fr","value":"nouveau"},{"key":"t.c","locale":"fr","value":"neuf"}]');
do $$ begin
  assert (select value from public.ui_messages where key='t.a') = 'nouveau', 'texte non retouché mis à jour';
  assert (select value from public.ui_messages where key='t.b') = 'retouché', 'retouche conservée';
  assert (select source from public.ui_messages where key='t.b') = 'nouveau', 'source suivie';
  assert (select value from public.ui_messages where key='t.c') = 'neuf', 'nouvelle clé ajoutée';
end $$;
set role anon;
do $$ begin
  begin perform public.sync_ui_messages('[]'); raise exception 'anon peut synchroniser';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'UI SYNC OK';

-- E1. Historique des e-mails abonnés : lisible par les membres de la marque seulement, aucune écriture navigateur
insert into public.subscriber_emails(tenant_id, kind, ref) values (:'ti', 'welcome', 'sub_test_1');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
do $$ begin
  assert (select count(*) from public.subscriber_emails) = 0, 'Jules ne voit pas les e-mails d''Ines';
  begin
    insert into public.subscriber_emails(tenant_id, kind, ref) values (current_setting('t.ti')::uuid, 'welcome', 'x');
    raise exception 'insert autorisé';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
do $$ begin assert (select count(*) from public.subscriber_emails) = 1, 'Ines voit son historique'; end $$;
reset role;
do $$ begin
  begin
    insert into public.subscriber_emails(tenant_id, kind, ref) values (current_setting('t.ti')::uuid, 'welcome', 'sub_test_1');
    raise exception 'doublon accepté';
  exception when unique_violation then null; end;
end $$;
select 'SUBSCRIBER EMAILS OK';
