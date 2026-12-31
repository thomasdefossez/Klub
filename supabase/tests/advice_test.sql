-- Conseil du lundi : faits donnés à l'application, montants prudents, isolation entre marques.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000000ec1','ana-conseil@l.fr'),
 ('00000000-0000-0000-0000-000000000ec2','bob-conseil@m.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000ec1');
select public.create_tenant('Ana Conseil', 'media') as ta \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000ec2');
select public.create_tenant('Bob Conseil', 'media') as tb \gset
reset role;
select set_config('c.ta', :'ta', false);

insert into public.offers(tenant_id, kind, price_cents) values (:'ta', 'month', 900);
insert into public.subscribers(tenant_id, offer_id, email, started_at, current_period_end, cancel_at_period_end, stripe_subscription_id, tracking)
select :'ta', o.id, x.email, now() - interval '90 days', now() + x.ends, x.leaving, x.sub, x.tracking
from public.offers o, (values
  ('part@x.fr', interval '10 days', true, 'sub_c1', null::boolean),        -- résilié, part bientôt
  ('part-tard@x.fr', interval '200 days', true, 'sub_c2', null),           -- résilié, mais dans longtemps
  ('reste@x.fr', interval '10 days', false, 'sub_c3', null),               -- renouvelé bientôt
  ('muet@x.fr', interval '10 days', false, 'sub_c4', true),                -- plus venu, renouvelé bientôt
  ('gratuit@x.fr', interval '10 days', true, 'sub_c5', null),              -- jamais rien payé
  ('demo@example.com', interval '10 days', true, 'sub_c6', null),          -- démonstration
  ('impaye@x.fr', interval '10 days', false, 'sub_c7', null),              -- relances épuisées
  ('relance@x.fr', interval '10 days', false, 'sub_c8', null)              -- relances en cours
) x(email, ends, leaving, sub, tracking) where o.tenant_id = :'ta';
insert into public.payments(tenant_id, subscriber_id, amount_cents, status, provider, provider_ref, paid_at)
select tenant_id, id, case when email = 'part@x.fr' then 1200 else 500 end, 'paid', 'stripe', 'adv_' || email, now() - interval '20 days'
from public.subscribers where tenant_id = :'ta' and email <> 'gratuit@x.fr';
create function pg_temp.sid(m text) returns uuid language sql as $$ select id from public.subscribers where email = m and tenant_id = current_setting('c.ta')::uuid $$;
insert into public.subscriber_events(tenant_id, subscriber_id, type, at) values (:'ta', pg_temp.sid('muet@x.fr'), 'login', now() - interval '60 days');
insert into public.payment_reminders(tenant_id, subscriber_id, invoice_id, amount_cents, status, step, failed_at, next_on) values
 (:'ta', pg_temp.sid('impaye@x.fr'), 'in_c1', 900, 'open', 3, now() - interval '14 days', null),
 (:'ta', pg_temp.sid('relance@x.fr'), 'in_c2', 900, 'open', 1, now() - interval '4 days', current_date + 3);
create function pg_temp.got(k text) returns text language sql as $$
  select coalesce(string_agg(s.email || '=' || (f->>'cents'), ',' order by s.email), '') from jsonb_array_elements(public.advice_facts(current_setting('c.ta')::uuid)) f
  join public.subscribers s on s.id = (f->>'id')::uuid where f->>'kind' = k $$;

-- C1. Chacun à sa place, au montant le plus prudent (dernier paiement, plafonné au prix de l'offre)
do $$ begin
  assert pg_temp.got('leaving') = 'part@x.fr=900', 'départs : ' || pg_temp.got('leaving');
  assert pg_temp.got('unpaid') = 'impaye@x.fr=900', 'impayés : ' || pg_temp.got('unpaid');
  assert pg_temp.got('quiet') = 'muet@x.fr=500', 'silencieux : ' || pg_temp.got('quiet');
  assert pg_temp.got('renewal') = 'muet@x.fr=500,reste@x.fr=500', 'renouvelés : ' || pg_temp.got('renewal');
  assert pg_temp.got('reminders') = '', 'relances allumées';
end $$;

-- C2. Relances coupées : tous les impayés comptent, et l'action devient de les rallumer
update public.tenants set reminders_enabled = false where id = :'ta';
do $$ begin
  assert pg_temp.got('unpaid') = '' and pg_temp.got('reminders') = 'impaye@x.fr=900,relance@x.fr=900', 'relances coupées';
end $$;

-- C3. Un vieil impayé n'est plus de l'argent à récupérer
update public.payment_reminders set failed_at = now() - interval '60 days' where invoice_id = 'in_c1';
do $$ begin assert pg_temp.got('reminders') = 'relance@x.fr=900', 'vieil impayé'; end $$;

-- C4. Un seul conseil par semaine, daté du lundi
insert into public.weekly_advice(tenant_id, week, kind, amount_cents, subscriber_ids) values (:'ta', '2027-01-04', 'leaving', 900, array[pg_temp.sid('part@x.fr')]);
do $$ begin
  begin insert into public.weekly_advice(tenant_id, week, kind, amount_cents, subscriber_ids) values (current_setting('c.ta')::uuid, '2027-01-04', 'quiet', 1, array[gen_random_uuid()]); raise exception 'deux conseils';
  exception when unique_violation then null; end;
  begin insert into public.weekly_advice(tenant_id, week, kind, amount_cents, subscriber_ids) values (current_setting('c.ta')::uuid, '2027-01-05', 'quiet', 1, array[gen_random_uuid()]); raise exception 'un mardi';
  exception when check_violation then null; end;
end $$;

-- C5. Ana lit son conseil, sans pouvoir l'écrire ni appeler les calculs internes ; Bob ne voit rien
select pg_temp.as_user('00000000-0000-0000-0000-000000000ec1');
do $$ begin
  assert (select count(*) from public.weekly_advice) = 1, 'Ana lit son conseil';
  assert (select count(*) from public.subscriber_lists(current_setting('c.ta')::uuid, now())) = 8, 'Ana garde ses listes';
  begin perform public.advice_facts(current_setting('c.ta')::uuid); raise exception 'faits ouverts'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.subscriber_lists_raw(current_setting('c.ta')::uuid, now()); raise exception 'listes ouvertes'; exception when insufficient_privilege then null; end;
  begin delete from public.weekly_advice; raise exception 'écriture ouverte'; exception when insufficient_privilege then null; end;
  begin update public.memberships set advice_email = false; raise exception 'réglage ouvert'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000ec2');
do $$ begin
  assert (select count(*) from public.weekly_advice) = 0, 'Bob lit le conseil d''Ana';
  assert (select count(*) from public.subscriber_lists(current_setting('c.ta')::uuid, now())) = 0, 'Bob lit les listes d''Ana';
end $$;
reset role;
set role anon;
do $$ begin begin perform 1 from public.weekly_advice; raise exception 'anon lit'; exception when insufficient_privilege then null; end; end $$;
reset role;
select 'ALL ADVICE TESTS PASSED';
