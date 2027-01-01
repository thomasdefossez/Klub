-- Reçu fiscal d'un don, au choix du média : aucun (au départ), par un organisme habilité, ou par le média lui-même s'il y a droit.
alter table public.donation_settings
  add column receipt text not null default 'none' check (receipt in ('none', 'partner', 'own')),
  add column partner_name text check (char_length(partner_name) between 1 and 80),
  add column partner_url text check (partner_url ~ '^https://[^[:space:]]+$' and char_length(partner_url) <= 300),
  add check (receipt <> 'partner' or (partner_name is not null and partner_url is not null));

-- L'organisme qui signe les reçus. Une ligne n'est jamais modifiée : chaque reçu garde la version qui l'a signé.
-- Une ligne est aussi la déclaration du média qu'il a le droit d'en délivrer : qui, et quand.
create table public.receipt_issuers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  legal_name text not null check (char_length(legal_name) between 2 and 150),
  identifier text not null check (identifier ~ '^([0-9]{9}|W[0-9A-Z]{9})$'), -- SIREN ou RNA
  address text not null check (char_length(address) between 3 and 150),
  postcode text not null check (postcode ~ '^[0-9]{5}$'),
  city text not null check (char_length(city) between 1 and 100),
  object text not null check (char_length(object) between 5 and 300),
  category text not null check (category in ('oig', 'rup', 'other')), -- intérêt général, utilité publique, autre
  category_detail text check (char_length(category_detail) between 3 and 200),
  signer_name text not null check (char_length(signer_name) between 2 and 100),
  signer_role text not null check (char_length(signer_role) between 2 and 100),
  signature text not null check (char_length(signature) <= 280000 and signature ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+=*$'),
  confirmed_by uuid default auth.uid() references auth.users(id) on delete set null,
  confirmed_at timestamptz not null default now(),
  check (category = 'oig' or category_detail is not null)
);
create index receipt_issuers_tenant_idx on public.receipt_issuers(tenant_id, confirmed_at desc);
alter table public.receipt_issuers enable row level security;
create policy receipt_issuers_select on public.receipt_issuers for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy receipt_issuers_insert on public.receipt_issuers for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]) and confirmed_by = (select auth.uid()));
revoke all on public.receipt_issuers from anon, authenticated;
grant select on public.receipt_issuers to authenticated;
grant insert (tenant_id, legal_name, identifier, address, postcode, city, object, category, category_detail, signer_name, signer_role, signature) on public.receipt_issuers to authenticated;

create function public.donation_receipt_needs_issuer() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.receipt_issuers i where i.tenant_id = new.tenant_id) then
    raise exception 'issuer required' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger donation_settings_issuer before insert or update on public.donation_settings
  for each row when (new.receipt = 'own') execute function public.donation_receipt_needs_issuer();

-- Le registre : une suite par année, sans trou. Un reçu annulé garde son numéro, son remplaçant prend le suivant.
-- Pas d'e-mail : il est dans le compte Stripe du média.
create table public.donation_receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  payment_ref text not null references public.donations(payment_ref) on delete cascade,
  issuer_id uuid not null references public.receipt_issuers(id),
  year integer not null,
  seq integer not null check (seq > 0),
  donor_name text not null check (char_length(donor_name) between 1 and 200),
  donor_address text not null check (char_length(donor_address) between 1 and 500), -- lignes séparées par un retour
  amount_cents integer not null check (amount_cents > 0),
  paid_at timestamptz not null,
  issued_at timestamptz not null default now(),
  livemode boolean not null, -- faux : spécimen, effacé avec les dons de test
  sent_at timestamptz,
  cancelled_at timestamptz,
  unique (tenant_id, year, seq)
);
create unique index donation_receipts_active_idx on public.donation_receipts(payment_ref) where cancelled_at is null;
create index donation_receipts_issuer_idx on public.donation_receipts(issuer_id);
alter table public.donation_receipts enable row level security;
create policy donation_receipts_select on public.donation_receipts for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke all on public.donation_receipts from anon, authenticated;
grant select on public.donation_receipts to authenticated;

-- Met le reçu d'un don en accord avec ce qui a été gardé : l'émet, ou l'annule (et le remplace) après un remboursement.
-- Rejouable : sans changement, ne fait rien. Aucun reçu si le média ne déclare pas, aujourd'hui, pouvoir en délivrer.
create function public.sync_receipt(p_tenant uuid, p_ref text, p_live boolean, p_name text default null, p_address text default null)
returns table (cancelled uuid, issued uuid) language plpgsql security definer set search_path = '' as $$
declare mode text; d public.donations; r public.donation_receipts; net integer; y integer := extract(year from public.paris_today()); v_issuer uuid;
begin
  select s.receipt into mode from public.donation_settings s where s.tenant_id = p_tenant for update; -- un numéro à la fois
  select * into d from public.donations where payment_ref = p_ref and tenant_id = p_tenant;
  if d.payment_ref is null then return; end if;
  net := d.amount_cents - d.refunded_cents;
  select * into r from public.donation_receipts x where x.payment_ref = p_ref and x.cancelled_at is null;
  if r.id is not null then
    if r.amount_cents = net then return; end if;
    update public.donation_receipts set cancelled_at = now() where id = r.id;
    cancelled := r.id;
  end if;
  if net > 0 and mode = 'own' and coalesce(r.donor_name, p_name) is not null and coalesce(r.donor_address, p_address) is not null then
    select i.id into v_issuer from public.receipt_issuers i where i.tenant_id = p_tenant order by i.confirmed_at desc, i.id limit 1;
    insert into public.donation_receipts(tenant_id, payment_ref, issuer_id, year, seq, donor_name, donor_address, amount_cents, paid_at, livemode)
      values (p_tenant, p_ref, v_issuer, y, (select coalesce(max(x.seq), 0) + 1 from public.donation_receipts x where x.tenant_id = p_tenant and x.year = y),
        coalesce(r.donor_name, p_name), coalesce(r.donor_address, p_address), net, d.paid_at, coalesce(r.livemode, p_live))
      returning id into issued;
  end if;
  if cancelled is not null or issued is not null then return next; end if;
end $$;

-- À déclarer chaque année : nombre et montant des reçus valables, par année du don.
create function public.receipt_totals(p_tenant uuid) returns table (year integer, n bigint, cents bigint)
language sql stable set search_path = '' as $$
  select extract(year from r.paid_at at time zone 'Europe/Paris')::integer, count(*), sum(r.amount_cents)
  from public.donation_receipts r where r.tenant_id = p_tenant and r.cancelled_at is null group by 1 order by 1 desc $$;

-- Six années pleines après celle du reçu, puis plus rien sur le donateur. Passage quotidien.
create function public.purge_receipts() returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.donation_receipts where year < extract(year from public.paris_today()) - 6;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.sync_receipt(uuid, text, boolean, text, text), public.receipt_totals(uuid), public.purge_receipts(), public.donation_receipt_needs_issuer() from public, anon, authenticated;
grant execute on function public.receipt_totals(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.receipt_issuers, public.donation_receipts to service_role';
    execute 'grant execute on function public.sync_receipt(uuid, text, boolean, text, text), public.purge_receipts() to service_role';
  end if;
end $$;
