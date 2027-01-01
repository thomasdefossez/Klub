-- Reçus fiscaux : qui peut en délivrer, suite sans trou, remboursements, cloisonnement.
\set ON_ERROR_STOP on
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000091a1','rosa@r.fr'), ('00000000-0000-0000-0000-0000000091b1','sam@s.fr'), ('00000000-0000-0000-0000-0000000091c1','lecture@r.fr');
create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000091a1');
select public.create_tenant('Rosa Asso', 'asso') as tr \gset
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000091b1');
select public.create_tenant('Sam Mag', 'media') as ts \gset
reset role;
insert into public.memberships(tenant_id, user_id, role) values (:'tr', '00000000-0000-0000-0000-0000000091c1', 'viewer');
select set_config('t.tr', :'tr', false), set_config('t.ts', :'ts', false);

select pg_temp.as_user('00000000-0000-0000-0000-0000000091a1');
do $$ declare tr uuid := current_setting('t.tr')::uuid; ts uuid := current_setting('t.ts')::uuid; begin
  insert into public.donation_settings(tenant_id, enabled, purpose) values (tr, true, 'Nos enquêtes');
  assert (select receipt = 'none' from public.donation_settings where tenant_id = tr), 'aucun reçu au départ';
  begin update public.donation_settings set receipt = 'partner' where tenant_id = tr; raise exception 'sans lien'; exception when check_violation then null; end;
  begin update public.donation_settings set receipt = 'partner', partner_name = 'X', partner_url = 'javascript:alert(1)' where tenant_id = tr; raise exception 'mauvais lien'; exception when check_violation then null; end;
  update public.donation_settings set receipt = 'partner', partner_name = 'J''aime l''info', partner_url = 'https://exemple.fr/rosa' where tenant_id = tr;
  begin update public.donation_settings set receipt = 'own' where tenant_id = tr; raise exception 'sans déclaration'; exception when check_violation then null; end;
  begin insert into public.receipt_issuers(tenant_id, legal_name, identifier, address, postcode, city, object, category, signer_name, signer_role, signature)
    values (ts, 'Sam', '123456789', '1 rue A', '75001', 'Paris', 'Informer', 'oig', 'Sam', 'Président', 'data:image/png;base64,AAAA'); raise exception 'chez un autre'; exception when insufficient_privilege then null; end;
  begin insert into public.receipt_issuers(tenant_id, legal_name, identifier, address, postcode, city, object, category, signer_name, signer_role, signature)
    values (tr, 'Rosa', '123456789', '1 rue A', '75001', 'Paris', 'Informer', 'rup', 'Rosa', 'Présidente', 'data:image/png;base64,AAAA'); raise exception 'utilité publique sans décret'; exception when check_violation then null; end;
  insert into public.receipt_issuers(tenant_id, legal_name, identifier, address, postcode, city, object, category, signer_name, signer_role, signature)
    values (tr, 'Rosa Asso', 'W751234567', '1 rue A', '75001', 'Paris', 'Informer', 'oig', 'Rosa', 'Présidente', 'data:image/png;base64,AAAA');
  assert (select confirmed_by = '00000000-0000-0000-0000-0000000091a1' from public.receipt_issuers where tenant_id = tr), 'qui a déclaré';
  begin update public.receipt_issuers set legal_name = 'Autre' where tenant_id = tr; raise exception 'version modifiée'; exception when insufficient_privilege then null; end;
  begin perform public.sync_receipt(tr, 'pi_r1', false, 'A', 'B'); raise exception 'reçu inventé'; exception when insufficient_privilege then null; end;
end $$;
reset role;

insert into public.donations(payment_ref, tenant_id, amount_cents, paid_at) values ('pi_r1', :'tr', 5000, now()), ('pi_r2', :'tr', 2000, now()), ('pi_r3', :'tr', 1000, now()), ('pi_s1', :'ts', 900, now());
do $$ declare tr uuid := current_setting('t.tr')::uuid; ts uuid := current_setting('t.ts')::uuid; x record; begin
  assert not exists (select 1 from public.sync_receipt(tr, 'pi_r1', false, 'Léa', '2 rue B')), 'pas de reçu si un organisme s''en charge';
  update public.donation_settings set receipt = 'own' where tenant_id = tr;
  select * into x from public.sync_receipt(tr, 'pi_r1', false, 'Léa', '2 rue B');
  assert x.issued is not null and x.cancelled is null, 'premier reçu';
  assert not exists (select 1 from public.sync_receipt(tr, 'pi_r1', false, 'Léa', '2 rue B')), 'rejoué : un seul reçu';
  assert not exists (select 1 from public.sync_receipt(tr, 'pi_r3', false)), 'pas de reçu sans nom ni adresse';
  assert not exists (select 1 from public.sync_receipt(ts, 'pi_s1', false, 'Léa', '2 rue B')), 'média sans déclaration';
  assert not exists (select 1 from public.sync_receipt(tr, 'pi_s1', false, 'Léa', '2 rue B')), 'don d''un autre média';
  perform public.sync_receipt(tr, 'pi_r2', false, 'Max', '3 rue C');
  update public.donations set refunded_cents = 2000 where payment_ref = 'pi_r1';
  select * into x from public.sync_receipt(tr, 'pi_r1', false);
  assert x.cancelled is not null and x.issued is not null, 'remboursé en partie : annulé et remplacé';
  assert (select seq = 3 and amount_cents = 3000 and donor_name = 'Léa' from public.donation_receipts where id = x.issued), 'numéro suivant, montant gardé';
  update public.donations set refunded_cents = 2000 where payment_ref = 'pi_r2';
  select * into x from public.sync_receipt(tr, 'pi_r2', false);
  assert x.cancelled is not null and x.issued is null, 'remboursé en entier : annulé';
  assert not exists (select 1 from public.sync_receipt(tr, 'pi_r2', false, 'Max', '3 rue C')), 'pas de retour après annulation';
  assert (select array_agg(seq order by seq) = array[1, 2, 3] from public.donation_receipts where tenant_id = tr), 'suite sans trou, annulés gardés';
  update public.donation_settings set receipt = 'none' where tenant_id = tr;
  update public.donations set refunded_cents = 2500 where payment_ref = 'pi_r1';
  select * into x from public.sync_receipt(tr, 'pi_r1', false);
  assert x.cancelled is not null and x.issued is null, 'le média n''en délivre plus : annulé sans remplaçant';
  update public.donation_settings set receipt = 'own' where tenant_id = tr;
  perform public.sync_receipt(tr, 'pi_r3', false, 'Ana', '4 rue D');
  update public.donation_receipts set year = year - 7 where payment_ref = 'pi_r2';
  assert public.purge_receipts() = 1, 'effacé après six ans';
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000091a1');
do $$ begin assert (select n = 1 and cents = 1000 from public.receipt_totals(current_setting('t.tr')::uuid)), 'total à déclarer, annulés exclus'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000091c1');
do $$ begin
  assert not exists (select 1 from public.donation_receipts) and not exists (select 1 from public.receipt_issuers), 'donateurs et signature cachés en lecture seule';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000091b1');
do $$ begin assert not exists (select 1 from public.donation_receipts) and not exists (select 1 from public.receipt_issuers), 'un autre média'; end $$;
reset role;

insert into public.stripe_accounts(tenant_id, account_id, livemode) values (:'tr', 'acct_rectest', false);
select public.stripe_go_live(:'tr', 'acct_reclive');
do $$ begin assert not exists (select 1 from public.donation_receipts where tenant_id = current_setting('t.tr')::uuid), 'spécimens effacés au passage en réel'; end $$;
