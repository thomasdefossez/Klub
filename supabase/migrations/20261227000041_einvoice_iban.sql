-- IBAN des factures électroniques : saisi une fois par le propriétaire ou un admin (RLS de tenants), jamais sur la facture.
-- Avant, chaque gestionnaire le tapait à l'envoi et la facture suivante reprenait le dernier : un gestionnaire pouvait
-- détourner les paiements des entreprises clientes en y mettant le sien.
alter table public.tenants add column einvoice_iban text check (einvoice_iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$');
grant update (einvoice_iban) on public.tenants to authenticated;

-- Reprend l'IBAN de la dernière facture déjà envoyée : il a été choisi avant ce changement, à relire dans Mon compte.
update public.tenants t set einvoice_iban = (select e.iban from public.einvoices e where e.tenant_id = t.id order by e.created_at desc limit 1)
  where einvoice_iban is null and exists (select 1 from public.einvoices e where e.tenant_id = t.id and e.iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$');

-- La facture prend l'IBAN du média, quel que soit celui que l'application lui passe.
create or replace function public.einvoice_iban_from_tenant() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select t.einvoice_iban into new.iban from public.tenants t where t.id = new.tenant_id;
  if new.iban is null then raise exception 'no iban' using errcode = '23502'; end if;
  return new;
end;
$$;
revoke all on function public.einvoice_iban_from_tenant() from public, anon, authenticated;
create trigger einvoices_iban_from_tenant before insert on public.einvoices for each row execute function public.einvoice_iban_from_tenant();
