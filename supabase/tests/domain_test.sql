-- Domaines personnalisés : isolation, aucune écriture navigateur, résolution limitée aux domaines actifs.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a2','gil@g.fr'),
 ('00000000-0000-0000-0000-0000000000b2','hana@h.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select public.create_tenant('Gil News', 'media') as tg \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.create_tenant('Hana Club', 'sport') as th \gset
reset role;
insert into public.custom_domains(tenant_id, hostname, verified, dns_ok) values (:'tg', 'abo.gil.fr', true, true), (:'th', 'abo.hana.fr', true, false);
select set_config('t.tg', :'tg', false);

-- D1. Hana ne voit pas le domaine de Gil et ne peut rien écrire
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  assert (select count(*) from public.custom_domains) = 1, 'Hana voit seulement son domaine';
  begin
    update public.custom_domains set hostname = 'pirate.fr';
    raise exception 'update autorisé';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.custom_domains(tenant_id, hostname) values (current_setting('t.tg')::uuid, 'x.pirate.fr');
    raise exception 'insert autorisé';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- D2. Résolution publique : domaine actif seulement, insensible à la casse
set role anon;
do $$ begin
  assert public.domain_slug('ABO.gil.fr') = 'gil-news', 'domaine actif résolu';
  assert public.domain_slug('abo.hana.fr') is null, 'DNS pas prêt : non résolu';
  assert public.domain_slug('inconnu.fr') is null, 'inconnu : non résolu';
  begin
    perform 1 from public.custom_domains;
    raise exception 'anon lit custom_domains';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- D3. Contrainte de format
do $$ begin
  begin
    insert into public.custom_domains(tenant_id, hostname) values ((select id from public.tenants where name='Hana Club'), 'Bad Host!');
    raise exception 'format invalide accepté';
  exception when check_violation or unique_violation then null; end;
end $$;
select 'ALL DOMAIN TESTS PASSED';

-- C1. cancelled_at posé et effacé automatiquement
insert into public.subscribers(tenant_id, email) select id, 'zed@x.fr' from public.tenants where name='Gil News';
update public.subscribers set status='cancelled' where email='zed@x.fr';
do $$ begin assert (select cancelled_at is not null from public.subscribers where email='zed@x.fr'), 'cancelled_at posé'; end $$;
update public.subscribers set status='active' where email='zed@x.fr';
do $$ begin assert (select cancelled_at is null from public.subscribers where email='zed@x.fr'), 'cancelled_at effacé'; end $$;
select 'CANCELLED_AT OK';
