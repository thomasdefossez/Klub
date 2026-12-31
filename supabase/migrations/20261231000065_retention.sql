-- Retenir un abonné qui résilie : une question facultative, puis le geste choisi par le média selon la raison (src/lib/retention.ts).
-- Résilier reste possible du premier coup : rien ici ne bloque ni ne retarde une résiliation.

-- Ce que le média propose, raison par raison. Sans ligne ou coupé : la page de résiliation ne change pas.
create table public.retention_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  on_price text not null default 'cheaper' check (on_price in ('none', 'pause', 'month', 'cheaper')),
  on_time text not null default 'pause' check (on_time in ('none', 'pause', 'month', 'cheaper')),
  on_content text not null default 'month' check (on_content in ('none', 'pause', 'month', 'cheaper')),
  on_other text not null default 'none' check (on_other in ('none', 'pause', 'month', 'cheaper')),
  offer_id uuid, -- l'offre moins chère
  updated_at timestamptz not null default now(),
  foreign key (offer_id, tenant_id) references public.offers(id, tenant_id) on delete set null (offer_id)
);
create index retention_settings_offer_idx on public.retention_settings(offer_id);
alter table public.retention_settings enable row level security;
create policy retention_settings_select on public.retention_settings for select to authenticated using (public.is_member(tenant_id));
create policy retention_settings_insert on public.retention_settings for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy retention_settings_update on public.retention_settings for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke all on public.retention_settings from anon, authenticated;
grant select, insert, update on public.retention_settings to authenticated;

-- Une ligne par départ ou par geste accepté. La raison est un choix dans une liste, jamais un texte libre.
create table public.cancel_answers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid references public.subscribers(id) on delete set null,
  reason text check (reason in ('price', 'time', 'content', 'other')),
  outcome text not null check (outcome in ('left', 'pause', 'month', 'cheaper')),
  confirmed boolean not null default true, -- faux : accord attendu chez PayPal
  at timestamptz not null default now()
);
create index cancel_answers_tenant_idx on public.cancel_answers(tenant_id, at desc);
create index cancel_answers_subscriber_idx on public.cancel_answers(subscriber_id, at desc);
alter table public.cancel_answers enable row level security;
create policy cancel_answers_select on public.cancel_answers for select to authenticated using (public.is_member(tenant_id));
revoke all on public.cancel_answers from anon, authenticated;
grant select on public.cancel_answers to authenticated;

-- Pause demandée par l'abonné : elle commence à la fin de la période payée, puis l'abonnement reprend seul.
create table public.subscriber_pauses (
  subscriber_id uuid primary key references public.subscribers(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  provider text not null check (provider in ('stripe', 'stancer')),
  subscription_id text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null, -- prochain paiement
  locale text not null,
  told boolean not null default false, -- rappel envoyé avant la reprise
  replaced boolean not null default false, -- la personne s'est réabonnée entre-temps : l'ancien abonnement est à arrêter
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index subscriber_pauses_tenant_idx on public.subscriber_pauses(tenant_id);
create index subscriber_pauses_ends_idx on public.subscriber_pauses(ends_at);
create trigger subscriber_pauses_refuse_anonymized before insert or update on public.subscriber_pauses
  for each row execute function public.refuse_anonymized();
alter table public.subscriber_pauses enable row level security;
create policy subscriber_pauses_select on public.subscriber_pauses for select to authenticated using (public.is_member(tenant_id));
revoke all on public.subscriber_pauses from anon, authenticated;
grant select on public.subscriber_pauses to authenticated;

-- Le statut de l'abonné est écrit par Stripe, Stancer et le média : la pause s'applique ici, quel que soit celui qui écrit.
create function public.keep_pause() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  p public.subscriber_pauses;
begin
  select * into p from public.subscriber_pauses where subscriber_id = new.id and not replaced;
  if not found then return new; end if;
  if (new.stripe_subscription_id is distinct from old.stripe_subscription_id and new.stripe_subscription_id is not null and new.stripe_subscription_id <> p.subscription_id)
    or (new.stancer_subscription_id is distinct from old.stancer_subscription_id and new.stancer_subscription_id is not null and new.stancer_subscription_id::text <> p.subscription_id)
    or (new.paypal_subscription_id is distinct from old.paypal_subscription_id and new.paypal_subscription_id is not null) then
    update public.subscriber_pauses set replaced = true where subscriber_id = new.id;
  elsif new.status = 'cancelled' or (new.status = 'active' and now() >= p.ends_at) then
    delete from public.subscriber_pauses where subscriber_id = new.id;
  elsif new.status = 'active' and now() >= p.starts_at then
    new.status := 'paused';
  end if;
  return new;
end $$;
-- « a » : passe avant les autres triggers BEFORE, qui lisent le statut
create trigger subscribers_a_keep_pause before update on public.subscribers for each row execute function public.keep_pause();

-- Anonymisation : la réponse reste dans les chiffres du média, sans lien avec la personne.
create function public.retention_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.cancel_answers set subscriber_id = null where subscriber_id = new.id;
  delete from public.subscriber_pauses where subscriber_id = new.id;
  return null;
end $$;
create trigger subscribers_retention_forget after update on public.subscribers
  for each row when (old.anonymized_at is null and new.anonymized_at is not null) execute function public.retention_forget();

-- Passage quotidien : pauses qui commencent, puis pauses finies.
create function public.pauses_tick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_started integer;
  v_ended integer;
begin
  update public.subscribers s set status = 'paused' from public.subscriber_pauses p
    where p.subscriber_id = s.id and not p.replaced and s.status = 'active' and p.starts_at <= now() and p.ends_at > now();
  get diagnostics v_started = row_count;
  update public.subscribers s set status = 'active' from public.subscriber_pauses p
    where p.subscriber_id = s.id and not p.replaced and s.status = 'paused' and p.ends_at <= now();
  get diagnostics v_ended = row_count;
  delete from public.subscriber_pauses where not replaced and ends_at <= now();
  return jsonb_build_object('started', v_started, 'ended', v_ended);
end $$;

-- Réserve un geste avant d'appeler le prestataire. Pause et mois offert : une fois par an et par abonné, même en cliquant deux fois.
create function public.retention_claim(p_tenant uuid, p_subscriber uuid, p_reason text, p_outcome text, p_confirmed boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
begin
  perform 1 from public.subscribers where id = p_subscriber and tenant_id = p_tenant and anonymized_at is null for update;
  if not found then return null; end if;
  delete from public.cancel_answers where subscriber_id = p_subscriber and not confirmed;
  if p_outcome <> 'cheaper' and exists (select 1 from public.cancel_answers where subscriber_id = p_subscriber and outcome = p_outcome and at > now() - interval '1 year') then return null; end if;
  insert into public.cancel_answers(tenant_id, subscriber_id, reason, outcome, confirmed) values (p_tenant, p_subscriber, p_reason, p_outcome, p_confirmed) returning id into v;
  return v;
end $$;

-- Stancer : Klubo tient le calendrier. « month » : la prochaine échéance recule et l'accès continue. « pause » : elle recule, l'accès s'arrête à la fin de la période payée.
create function public.stancer_stay(p_tenant uuid, p_sub uuid, p_kind text, p_until date) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
begin
  select * into s from public.stancer_subscriptions where id = p_sub and tenant_id = p_tenant for update;
  if not found or s.status <> 'active' or s.cancel_at_end or s.next_cents is not null or s.intro_left > 0 or s.paid_until <= public.paris_today()
    or s.next_charge_on is distinct from s.paid_until or p_until <= s.paid_until or p_until > s.paid_until + 100
    or exists (select 1 from public.stancer_charges where subscription_id = p_sub and kind = 'renewal' and status in ('open', 'failed')) then return false; end if;
  if p_kind = 'pause' then
    insert into public.subscriber_pauses(subscriber_id, tenant_id, provider, subscription_id, starts_at, ends_at, locale)
      values (s.subscriber_id, p_tenant, 'stancer', p_sub, s.paid_until::timestamp at time zone 'Europe/Paris', p_until::timestamp at time zone 'Europe/Paris', s.locale);
  elsif p_kind <> 'month' then
    raise exception 'kind' using errcode = '22023';
  end if;
  update public.stancer_subscriptions set anchor_on = p_until, anchor_months = 0, next_charge_on = p_until,
    paid_until = case when p_kind = 'month' then p_until else paid_until end where id = p_sub;
  perform public.stancer_sync(s.subscriber_id);
  return true;
end $$;

-- Fin d'une pause Stancer avant l'heure. Pas encore commencée : l'échéance d'origine revient. Commencée : la période repart aujourd'hui,
-- ou l'abonnement s'arrête (p_stop), puisque rien n'est payé. Renvoie « active », « ended », ou null sans pause.
create function public.stancer_unpause(p_tenant uuid, p_sub uuid, p_stop boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
  d date;
begin
  select * into s from public.stancer_subscriptions where id = p_sub and tenant_id = p_tenant for update;
  if not found or s.status <> 'active' then return null; end if;
  delete from public.subscriber_pauses where subscriber_id = s.subscriber_id and subscription_id = p_sub::text;
  if not found then return null; end if;
  if s.paid_until <= public.paris_today() and p_stop then
    perform public.stancer_stop(p_sub);
    return 'ended';
  end if;
  d := greatest(s.paid_until, public.paris_today());
  update public.stancer_subscriptions set anchor_on = d, anchor_months = 0, paid_until = d, next_charge_on = d where id = p_sub;
  perform public.stancer_sync(s.subscriber_id);
  return 'active';
end $$;

-- Résultats des 90 derniers jours, pour l'onglet Offres. Lue avec les droits du membre.
create function public.retention_results(p_tenant uuid) returns table (reason text, outcome text, n bigint)
language sql stable set search_path = '' as $$
  select a.reason, a.outcome, count(*) from public.cancel_answers a
    where a.tenant_id = p_tenant and a.confirmed and a.at > now() - interval '90 days' group by 1, 2 $$;

revoke all on function public.keep_pause(), public.retention_forget(), public.pauses_tick(), public.retention_claim(uuid, uuid, text, text, boolean),
  public.stancer_stay(uuid, uuid, text, date), public.stancer_unpause(uuid, uuid, boolean), public.retention_results(uuid) from public, anon, authenticated;
grant execute on function public.retention_results(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.retention_settings, public.cancel_answers, public.subscriber_pauses to service_role';
    execute 'grant execute on function public.pauses_tick(), public.retention_claim(uuid, uuid, text, text, boolean),
      public.stancer_stay(uuid, uuid, text, date), public.stancer_unpause(uuid, uuid, boolean), public.stancer_stop(uuid) to service_role';
  end if;
end $$;
