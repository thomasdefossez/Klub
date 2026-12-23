-- Adresse postale des abonnés, comparée à la Base Adresse Nationale.
-- Table à part : l'adresse n'existe que si le client en a besoin, et disparaît avec l'abonné (ou seule, d'un simple delete).
create table public.subscriber_addresses (
  subscriber_id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  -- Ce que l'équipe a saisi, jamais modifié par la vérification
  line1 text not null check (char_length(line1) between 1 and 100),
  line2 text check (char_length(line2) <= 100),
  postcode text not null check (char_length(postcode) between 1 and 12),
  city text not null check (char_length(city) between 1 and 60),
  country text not null default 'FR' check (country ~ '^[A-Z]{2}$'),
  -- Résultat : ok = distribuable, review = à confirmer, not_found = introuvable, unchecked = pas pu être vérifiée
  status text not null check (status in ('ok', 'review', 'not_found', 'unchecked')),
  reason text check (reason in ('number', 'postcode', 'city', 'street', 'foreign', 'unavailable', 'manual')),
  std_line1 text check (char_length(std_line1) <= 120),
  std_postcode text check (std_postcode ~ '^[0-9]{5}$'),
  std_city text check (char_length(std_city) <= 80),
  insee text check (insee ~ '^[0-9AB]{5}$'),
  score numeric(4, 3) check (score between 0 and 1),
  checked_at timestamptz not null default now(),
  -- Une adresse ne peut viser qu'un abonné du même compte
  constraint subscriber_addresses_same_tenant_fk foreign key (subscriber_id, tenant_id)
    references public.subscribers(id, tenant_id) on delete cascade
);
create index subscriber_addresses_tenant_idx on public.subscriber_addresses(tenant_id, status);

alter table public.subscriber_addresses enable row level security;
revoke all on public.subscriber_addresses from anon, authenticated;
grant select, insert, update, delete on public.subscriber_addresses to authenticated;

create policy subscriber_addresses_select on public.subscriber_addresses for select to authenticated
  using (public.is_member(tenant_id));
create policy subscriber_addresses_insert on public.subscriber_addresses for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
create policy subscriber_addresses_update on public.subscriber_addresses for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
create policy subscriber_addresses_delete on public.subscriber_addresses for delete to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
