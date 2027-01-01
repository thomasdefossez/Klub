-- Préfixe des factures électroniques, choisi par chaque média (KL par défaut) : MONDE-2027-0001.
-- Figé dès la première vraie facture, pour que la suite reste continue. Huit signes au plus : avec l'année et le rang, le numéro tient en 20 signes.
alter table public.tenants add column einvoice_prefix text not null default 'KL' check (einvoice_prefix ~ '^[A-Z][A-Z0-9]{1,7}$' and einvoice_prefix <> 'TEST'); -- TEST : bac à sable
grant update (einvoice_prefix) on public.tenants to authenticated; -- propriétaire et admins seulement (RLS)

-- Chaque facture garde son préfixe et l'entreprise qui l'émet
alter table public.einvoices add column prefix text not null default 'KL', add column seller_number text;
alter table public.einvoices alter column prefix drop default;
update public.einvoices e set seller_number = c.company_number from public.superpdp_connections c where c.tenant_id = e.tenant_id;
alter table public.einvoices add constraint einvoices_seller check (sandbox or seller_number is not null);
alter table public.einvoices drop column number;
alter table public.einvoices add column number text not null generated always as
  (case when sandbox then 'TEST' else prefix end || '-' || year::text || '-' || case when seq < 10000 then lpad(seq::text, 4, '0') else seq::text end) stored;
-- Une entreprise avec deux espaces Klubo : jamais deux fois le même numéro
create unique index einvoices_seller_number on public.einvoices(seller_number, prefix, year, seq) where not sandbox;

-- Un autre espace de la même entreprise a-t-il déjà émis avec ce préfixe ?
create function public.einvoice_prefix_taken(p_tenant uuid, p_prefix text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.superpdp_connections c join public.einvoices e on e.seller_number = c.company_number
    where c.tenant_id = p_tenant and not c.sandbox and not e.sandbox and e.tenant_id <> p_tenant and e.prefix = p_prefix);
$$;
revoke all on function public.einvoice_prefix_taken(uuid, text) from public, anon, authenticated;

create function public.einvoice_prefix_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.einvoices where tenant_id = new.id and not sandbox) then raise exception 'prefix locked' using errcode = 'P0001'; end if;
  if public.einvoice_prefix_taken(new.id, new.einvoice_prefix) then raise exception 'prefix taken' using errcode = 'P0001'; end if;
  return new;
end;
$$;
revoke all on function public.einvoice_prefix_guard() from public, anon, authenticated;
create trigger tenants_einvoice_prefix before update of einvoice_prefix on public.tenants
  for each row when (old.einvoice_prefix is distinct from new.einvoice_prefix) execute function public.einvoice_prefix_guard();

create or replace function public.einvoice_reserve(p_id uuid, p_tenant uuid, p_subscriber uuid, p_buyer text, p_total integer, p_iban text, p_due date)
returns table (number text, issued_on date) language plpgsql security definer set search_path = '' as $$
declare
  v_sandbox boolean;
  v_seller text;
  v_prefix text;
  v_today date := public.paris_today();
  v_year integer := extract(year from v_today);
begin
  select c.sandbox, c.company_number into v_sandbox, v_seller from public.superpdp_connections c where c.tenant_id = p_tenant and not c.broken for update;
  if not found then raise exception 'not connected' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.subscribers s where s.id = p_subscriber and s.tenant_id = p_tenant and s.anonymized_at is null) then raise exception 'not found' using errcode = 'P0002'; end if;
  -- Verrou : le préfixe ne change pas pendant que la première facture prend son numéro
  select t.einvoice_prefix into v_prefix from public.tenants t where t.id = p_tenant for share;
  if not v_sandbox and public.einvoice_prefix_taken(p_tenant, v_prefix) then raise exception 'prefix taken' using errcode = 'P0001'; end if;
  return query insert into public.einvoices as e (id, tenant_id, subscriber_id, sandbox, year, seq, prefix, seller_number, buyer_name, total_cents, iban, issued_on, due_on)
    values (p_id, p_tenant, p_subscriber, v_sandbox, v_year,
      (select coalesce(max(x.seq), 0) + 1 from public.einvoices x where x.tenant_id = p_tenant and x.sandbox = v_sandbox and x.year = v_year),
      v_prefix, v_seller, btrim(p_buyer), p_total, p_iban, v_today, p_due)
    returning e.number, e.issued_on;
end;
$$;
