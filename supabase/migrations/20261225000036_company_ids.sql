-- Raison sociale des médias, SIREN et numéro de TVA des médias, des organisations et des payeurs, pour les factures entre professionnels.
-- La clé de contrôle est vérifiée par l'application (src/lib/company-ids.ts) ; ici, la forme seulement.
do $$ begin
  if exists (select 1 from public.payers where tax_id is not null) then raise exception 'numéros déjà saisis : à répartir à la main avant cette migration'; end if;
end $$;

alter table public.tenants
  add column legal_name text check (char_length(legal_name) between 1 and 120), -- vide : le nom de marque
  add column siren text check (siren ~ '^[0-9]{9}$'),
  add column vat_number text check (vat_number ~ '^[A-Z]{2}[0-9A-Z+*]{2,13}$');
grant update (legal_name, siren, vat_number) on public.tenants to authenticated;

-- Une organisation qui paie pour elle-même. SIREN (9 chiffres) ou SIRET (14) : le secteur public demande le SIRET.
alter table public.subscribers
  add column siren text check (siren ~ '^[0-9]{9}([0-9]{5})?$'),
  add column vat_number text check (vat_number ~ '^[A-Z]{2}[0-9A-Z+*]{2,13}$'),
  add constraint subscribers_company_ids check (kind = 'organization' or (siren is null and vat_number is null));
grant update (siren, vat_number) on public.subscribers to authenticated;

-- Payeurs : le champ libre « SIRET ou TVA » devient deux champs
alter table public.payers
  add column siren text check (siren ~ '^[0-9]{9}([0-9]{5})?$'),
  add column vat_number text check (vat_number ~ '^[A-Z]{2}[0-9A-Z+*]{2,13}$'),
  drop column tax_id;
drop function public.payer_save(uuid, uuid, uuid, text, text, text, text, text);
create function public.payer_save(p_tenant uuid, p_subscriber uuid, p_payer uuid, p_name text, p_email text, p_contact text, p_address text, p_siren text, p_vat_number text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_payer is null then
    insert into public.payers(tenant_id, name, email, contact, address, siren, vat_number)
      values (p_tenant, btrim(p_name), lower(btrim(p_email)), nullif(btrim(p_contact), ''), nullif(btrim(p_address), ''), nullif(p_siren, ''), nullif(p_vat_number, '')) returning id into v_id;
    perform public.payer_choose(p_tenant, p_subscriber, v_id);
  else
    update public.payers set name = btrim(p_name), email = lower(btrim(p_email)), contact = nullif(btrim(p_contact), ''), address = nullif(btrim(p_address), ''), siren = nullif(p_siren, ''), vat_number = nullif(p_vat_number, '')
      where id = p_payer and tenant_id = p_tenant and exists (select 1 from public.subscribers s where s.id = p_subscriber and s.payer_id = p_payer);
    if not found then raise exception 'not found' using errcode = 'P0002'; end if;
    perform public.log_action(p_tenant, 'payer.updated', p_payer::text);
  end if;
end;
$$;
revoke all on function public.payer_save(uuid, uuid, uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.payer_save(uuid, uuid, uuid, text, text, text, text, text, text) to authenticated;

-- Fiche client de l'éditeur : les numéros du média en plus (droits inchangés)
create or replace function public.admin_client_options(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return jsonb_build_object(
    'legal_name', (select t.legal_name from public.tenants t where t.id = p_tenant),
    'siren', (select t.siren from public.tenants t where t.id = p_tenant),
    'vat_number', (select t.vat_number from public.tenants t where t.id = p_tenant),
    'method', (select b.method_label from public.klubo_billing b where b.tenant_id = p_tenant),
    'options', coalesce((select jsonb_object_agg(x.option_key, case when x.ends_on is not null then 'stop' else x.state end)
      from public.tenant_options x where x.tenant_id = p_tenant and (x.ends_on is null or x.ends_on > public.paris_today())), '{}'::jsonb),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('key', c.option_key, 'kind', c.kind, 'cents', c.amount_cents) order by c.created_at)
      from public.klubo_charges c where c.tenant_id = p_tenant and c.invoice_id is null), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'month', i.month, 'cents', i.total_cents, 'status', i.status, 'test', not i.livemode) order by i.month desc)
      from public.klubo_invoices i where i.tenant_id = p_tenant), '[]'::jsonb));
end;
$$;
