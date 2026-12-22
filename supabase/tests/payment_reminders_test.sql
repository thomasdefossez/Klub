-- Relances de paiement : chacun ne voit que les siennes, personne n'écrit depuis l'application, seul propriétaire/admin coupe l'option.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a4','karim@k.fr'),
 ('00000000-0000-0000-0000-0000000000b4','lea@l.fr'),
 ('00000000-0000-0000-0000-0000000000c4','max@k.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
select public.create_tenant('Karim Mag', 'media') as tk \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
select public.create_tenant('Lea Club', 'sport') as tl \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tk', '00000000-0000-0000-0000-0000000000c4', 'manager');
insert into public.subscribers(id, tenant_id, email) values
 ('00000000-0000-0000-0000-00000000d001', :'tk', 'a@k.fr'),
 ('00000000-0000-0000-0000-00000000d002', :'tl', 'b@l.fr');
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at, next_on) values
 (:'tk', '00000000-0000-0000-0000-00000000d001', 'in_k', 900, now(), current_date),
 (:'tl', '00000000-0000-0000-0000-00000000d002', 'in_l', 900, now(), current_date);
select set_config('t.tk', :'tk', false), set_config('t.tl', :'tl', false);

-- R1. Une relance ne peut pas viser l'abonné d'un autre compte
do $$ begin
  insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, failed_at)
    values (current_setting('t.tk')::uuid, '00000000-0000-0000-0000-00000000d002', 'in_x', 1, now());
  raise exception 'abonné d''un autre compte accepté';
exception when foreign_key_violation then null; end $$;

-- R2. Karim voit la sienne seulement, n'écrit rien, et peut couper son option mais pas celle de Lea
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a4');
do $$ declare n int; begin
  assert (select array_agg(invoice_id) from public.payment_reminders) = array['in_k'], 'Karim voit seulement la sienne';
  begin
    update public.payment_reminders set status = 'stopped';
    raise exception 'update autorisé';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.payment_reminders;
    raise exception 'delete autorisé';
  exception when insufficient_privilege then null; end;
  update public.tenants set reminders_enabled = false where id = current_setting('t.tk')::uuid;
  get diagnostics n = row_count; assert n = 1, 'le propriétaire coupe ses relances';
  update public.tenants set reminders_enabled = false where id = current_setting('t.tl')::uuid;
  get diagnostics n = row_count; assert n = 0, 'pas celles des autres';
end $$;
reset role;

-- R3. Un gestionnaire ne change pas le réglage
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c4');
do $$ declare n int; begin
  update public.tenants set reminders_enabled = true where id = current_setting('t.tk')::uuid;
  get diagnostics n = row_count; assert n = 0, 'gestionnaire refusé';
end $$;
reset role;

-- R4. Anonyme : rien
set role anon;
do $$ begin
  perform 1 from public.payment_reminders;
  raise exception 'anon lit les relances';
exception when insufficient_privilege then null; end $$;
reset role;
