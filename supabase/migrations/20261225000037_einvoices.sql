-- Factures électroniques des médias par Super PDP : le compte relié de chaque média, et les factures qu'il envoie à ses payeurs professionnels.

create table public.superpdp_connections (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  sandbox boolean not null, -- bac à sable de Super PDP : rien n'est transmis pour de vrai
  company_name text not null,
  company_number text not null,
  address text not null,
  postcode text not null,
  city text not null,
  country text not null,
  secrets text not null, -- jetons chiffrés par l'application (src/lib/superpdp.ts), jamais lisibles par un membre
  renewing_until timestamptz, -- un jeton de renouvellement ne sert qu'une fois : un seul renouvellement à la fois
  broken boolean not null default false, -- accès retiré côté Super PDP : à relier de nouveau
  last_event_id bigint not null default 0,
  connected_at timestamptz not null default now()
);
alter table public.superpdp_connections enable row level security;
revoke all on public.superpdp_connections from anon, authenticated;
grant select (tenant_id, sandbox, company_name, company_number, broken, connected_at) on public.superpdp_connections to authenticated;
create policy superpdp_connections_select on public.superpdp_connections for select to authenticated using (public.has_role(tenant_id, array['owner', 'admin', 'manager']::public.member_role[]));

create table public.einvoices (
  id uuid primary key, -- choisi par le formulaire : un double envoi du même formulaire est refusé
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid,
  sandbox boolean not null,
  year integer not null,
  seq integer not null check (seq > 0),
  number text not null generated always as (case when sandbox then 'TEST-' else 'KL-' end || year::text || '-' || case when seq < 10000 then lpad(seq::text, 4, '0') else seq::text end) stored,
  buyer_name text not null check (char_length(buyer_name) between 1 and 80),
  total_cents integer not null check (total_cents > 0),
  iban text not null,
  issued_on date not null,
  due_on date not null check (due_on >= issued_on),
  status text not null default 'sending' check (status in ('sending', 'sent', 'received', 'accepted', 'disputed', 'refused', 'rejected', 'paid')),
  superpdp_id bigint unique,
  created_at timestamptz not null default now(),
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete set null (subscriber_id),
  unique (tenant_id, sandbox, year, seq),
  check ((status = 'sending') = (superpdp_id is null))
);
create index einvoices_subscriber on public.einvoices(subscriber_id, created_at desc);
-- Un seul envoi à la fois par média : si une facture est refusée avant son départ, son numéro est rendu sans laisser de trou.
create unique index einvoices_one_sending on public.einvoices(tenant_id) where status = 'sending';
alter table public.einvoices enable row level security;
revoke all on public.einvoices from anon, authenticated;
grant select on public.einvoices to authenticated;
create policy einvoices_select on public.einvoices for select to authenticated using (public.has_role(tenant_id, array['owner', 'admin', 'manager']::public.member_role[]));

-- Réserve le numéro suivant. Appelée par le serveur de Klubo seulement, qui a vérifié le rôle.
create function public.einvoice_reserve(p_id uuid, p_tenant uuid, p_subscriber uuid, p_buyer text, p_total integer, p_iban text, p_due date)
returns table (number text, issued_on date) language plpgsql security definer set search_path = '' as $$
declare
  v_sandbox boolean;
  v_today date := public.paris_today();
  v_year integer := extract(year from v_today);
begin
  select c.sandbox into v_sandbox from public.superpdp_connections c where c.tenant_id = p_tenant and not c.broken for update;
  if not found then raise exception 'not connected' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.subscribers s where s.id = p_subscriber and s.tenant_id = p_tenant and s.anonymized_at is null) then raise exception 'not found' using errcode = 'P0002'; end if;
  return query insert into public.einvoices as e (id, tenant_id, subscriber_id, sandbox, year, seq, buyer_name, total_cents, iban, issued_on, due_on)
    values (p_id, p_tenant, p_subscriber, v_sandbox, v_year,
      (select coalesce(max(x.seq), 0) + 1 from public.einvoices x where x.tenant_id = p_tenant and x.sandbox = v_sandbox and x.year = v_year),
      btrim(p_buyer), p_total, p_iban, v_today, p_due)
    returning e.number, e.issued_on;
end;
$$;
revoke all on function public.einvoice_reserve(uuid, uuid, uuid, text, integer, text, date) from public, anon, authenticated;

-- Anonymiser un abonné : la facture reste, la loi l'impose, mais ne mène plus à lui.
create function public.einvoices_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.einvoices set subscriber_id = null where subscriber_id = new.id;
  return null;
end;
$$;
revoke all on function public.einvoices_forget() from public, anon, authenticated;
create trigger subscribers_einvoices_forget after update of anonymized_at on public.subscribers
  for each row when (old.anonymized_at is null and new.anonymized_at is not null) execute function public.einvoices_forget();
