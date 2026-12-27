-- Réglages du paywall : lus par les membres, écrits par le propriétaire et les admins de CE média, valeurs bornées.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a9','nora@n.fr'),
 ('00000000-0000-0000-0000-0000000000b9','omar@o.fr'),
 ('00000000-0000-0000-0000-0000000000c9','lea@n.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
select public.create_tenant('Nora Mag', 'media') as tn \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
select public.create_tenant('Omar Mag', 'media') as tomar \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tn', '00000000-0000-0000-0000-0000000000c9', 'viewer');
select set_config('t.tn', :'tn', false);

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
insert into public.paywall_settings(tenant_id, headline, keep_paragraphs, layout) values (:'tn', 'La suite ?', 2, 'modal');
do $$ begin
  begin update public.paywall_settings set keep_paragraphs = 50; raise exception 'borne ignorée'; exception when check_violation then null; end;
  begin update public.paywall_settings set layout = 'popup'; raise exception 'disposition inconnue'; exception when check_violation then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
do $$ declare n int; begin
  assert (select count(*) from public.paywall_settings) = 1, 'lecture seule : voit';
  update public.paywall_settings set headline = 'x'; get diagnostics n = row_count;
  assert n = 0, 'lecture seule : ne modifie pas';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b9');
do $$ begin
  assert (select count(*) from public.paywall_settings) = 0, 'Omar ne voit pas Nora';
  begin insert into public.paywall_settings(tenant_id) values (current_setting('t.tn')::uuid); raise exception 'écriture chez un autre'; exception when insufficient_privilege or unique_violation then null; end;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform 1 from public.paywall_settings; raise exception 'anon lit'; exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Infolettre : écrite par le serveur, lue et effacée par l'équipe du média (pas en lecture seule), effacée avec l'abonné
insert into public.newsletter_signups(tenant_id, email, consent_text) values (:'tn', 'zoe@lecteur.fr', 'J''accepte'), (:'tn', 'max@lecteur.fr', 'J''accepte'), (:'tomar', 'zoe@lecteur.fr', 'J''accepte');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
do $$ begin assert (select count(*) from public.newsletter_signups) = 0, 'lecture seule : pas d''adresses'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a9');
do $$ declare n int; begin
  assert (select count(*) from public.newsletter_signups) = 2, 'Nora voit ses 2 adresses';
  begin insert into public.newsletter_signups(tenant_id, email, consent_text) values (current_setting('t.tn')::uuid, 'a@b.fr', 'x'); raise exception 'écriture navigateur'; exception when insufficient_privilege then null; end;
  delete from public.newsletter_signups where email = 'max@lecteur.fr'; get diagnostics n = row_count;
  assert n = 1, 'effacement';
  -- Double opt-in : l'équipe voit si l'adresse est confirmée, jamais le jeton du lien de confirmation
  perform confirmed_at from public.newsletter_signups;
  begin perform token_hash from public.newsletter_signups; raise exception 'jeton lisible'; exception when insufficient_privilege then null; end;
  begin perform sent_at from public.newsletter_signups; raise exception 'date d''envoi lisible'; exception when insufficient_privilege then null; end;
  begin update public.newsletter_signups set confirmed_at = now(); raise exception 'confirmation par le navigateur'; exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into public.subscribers(id, tenant_id, email) values ('00000000-0000-0000-0000-00002000f901', :'tn', 'Zoe@lecteur.fr');
select public.anonymize_subscriber(:'tn', '00000000-0000-0000-0000-00002000f901', '00000000-0000-0000-0000-0000000000a9');
do $$ begin
  assert (select array_agg(tenant_id) from public.newsletter_signups where email = 'zoe@lecteur.fr') <> array[current_setting('t.tn')::uuid], 'inscription effacée avec l''abonné, autre média intact';
end $$;
select 'PAYWALL SETTINGS OK';
