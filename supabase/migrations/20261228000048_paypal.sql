-- PayPal, bouton en plus du paiement par carte. Stripe ne change pas.
-- PayPal tient l'abonnement (échéances, nouveaux essais) ; Klubo en garde l'état, relu chez PayPal (src/lib/paypal-billing.ts).

create table public.paypal_accounts (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  client_id text not null check (char_length(client_id) between 20 and 200),
  live boolean not null,
  enabled boolean not null default true, -- bouton proposé aux nouveaux abonnés
  broken boolean not null default false, -- clés refusées par PayPal : à coller de nouveau
  product_id text not null, -- « produit » PayPal auquel toutes les formules sont rattachées
  webhook_id text not null,
  secrets text not null, -- clé secrète chiffrée par l'application (src/lib/paypal.ts)
  connected_at timestamptz not null default now()
);

-- Formules créées chez PayPal. Une formule ne se modifie pas : l'empreinte dit tout ce qu'elle contient.
create table public.paypal_plans (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  fingerprint text not null,
  plan_id text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, fingerprint)
);

create table public.paypal_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid, -- vide tant que PayPal n'a pas confirmé
  offer_id uuid references public.offers(id) on delete set null,
  live boolean not null,
  paypal_id text unique,
  plan_id text not null,
  -- late : prélèvement refusé, PayPal réessaie, l'accès reste. unpaid : PayPal a abandonné, l'accès est coupé.
  -- ending : résilié chez PayPal, l'accès reste jusqu'à paid_until.
  status text not null default 'pending' check (status in ('pending', 'active', 'late', 'unpaid', 'paused', 'ending', 'ended')),
  held boolean not null default false, -- suspendu par le média depuis Klubo
  locale text not null,
  period text not null check (period in ('month', 'quarter', 'year')),
  price_cents integer not null check (price_cents > 0),
  paid_until timestamptz,
  late_since timestamptz,
  -- Changement de formule : next_ok quand le lecteur l'a accepté chez PayPal, appliqué à l'échéance qui suit switch_on
  next_offer_id uuid references public.offers(id) on delete set null,
  next_plan_id text,
  next_period text check (next_period in ('month', 'quarter', 'year')),
  next_cents integer check (next_cents > 0),
  next_ok boolean not null default false,
  switch_on timestamptz,
  next_told boolean not null default false, -- confirmation envoyée au lecteur
  journey jsonb,
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade,
  check (status <> 'pending' or subscriber_id is null),
  check (status = 'pending' or subscriber_id is not null)
);
create index paypal_subscriptions_subscriber_idx on public.paypal_subscriptions(subscriber_id);
create index paypal_subscriptions_tenant_idx on public.paypal_subscriptions(tenant_id, status);
create index paypal_subscriptions_check_idx on public.paypal_subscriptions(checked_at) where status <> 'ended';

-- Lus et écrits par le serveur seul
alter table public.paypal_accounts enable row level security;
alter table public.paypal_plans enable row level security;
alter table public.paypal_subscriptions enable row level security;
revoke all on public.paypal_accounts, public.paypal_plans, public.paypal_subscriptions from anon, authenticated;

-- L'abonnement PayPal en cours d'un abonné, comme stripe_subscription_id. Écrit par le serveur.
alter table public.subscribers add column paypal_subscription_id uuid;

-- Recopie l'état de l'abonnement PayPal dans la fiche de l'abonné, que lisent le paywall et les listes.
create function public.paypal_sync(p_subscriber uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.paypal_subscriptions;
begin
  select * into s from public.paypal_subscriptions where subscriber_id = p_subscriber
    order by status in ('active', 'late') desc, status = 'ending' desc, status = 'paused' desc, status = 'unpaid' desc, created_at desc limit 1;
  if not found then return; end if;
  update public.subscribers u set
    status = (case when s.status in ('ended', 'unpaid') then 'cancelled' when s.status = 'paused' then 'paused' else 'active' end)::public.subscriber_status,
    offer_id = s.offer_id, price_cents = s.price_cents, paypal_subscription_id = s.id,
    current_period_end = s.paid_until, cancel_at_period_end = s.status = 'ending'
  where u.id = p_subscriber and u.anonymized_at is null
    -- un abonnement Stripe continue : c'est lui qui décide
    and not (s.status in ('ended', 'unpaid', 'paused', 'ending') and u.stripe_subscription_id is not null);
end $$;

-- Inscrit l'état relu chez PayPal. Rejouable : c'est l'état d'avant qui dit ce qui vient de changer.
-- result : applied, waiting (pas encore confirmé), dropped (abandonné avant tout paiement), none (sans objet).
create function public.paypal_apply(p_tenant uuid, p_sub uuid, p_state text, p_until timestamptz, p_plan text, p_email text, p_first text, p_last text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.paypal_subscriptions;
  was text;
  since timestamptz;
begin
  if p_state not in ('pending', 'active', 'late', 'unpaid', 'paused', 'cancelled') then raise exception 'state' using errcode = '22023'; end if;
  select * into s from public.paypal_subscriptions where id = p_sub and tenant_id = p_tenant for update;
  if not found or s.status = 'ended' then return jsonb_build_object('result', 'none'); end if;
  was := s.status;
  since := s.late_since;

  if was = 'pending' then
    if p_state = 'cancelled' then
      delete from public.paypal_subscriptions where id = s.id;
      return jsonb_build_object('result', 'dropped');
    end if;
    -- Premier paiement refusé : pas d'accès tant que rien n'est payé
    if p_state <> 'active' or p_email is null then
      update public.paypal_subscriptions set checked_at = now() where id = s.id;
      return jsonb_build_object('result', 'waiting');
    end if;
    insert into public.subscribers as u (tenant_id, email, kind, first_name, last_name, offer_id, status, started_at, source, paypal_subscription_id)
      values (p_tenant, p_email, 'individual', p_first, p_last, s.offer_id, 'active', now(), 'checkout', s.id)
      on conflict (tenant_id, email, kind) do update set
        first_name = coalesce(u.first_name, excluded.first_name), last_name = coalesce(u.last_name, excluded.last_name), started_at = excluded.started_at,
        stripe_subscription_id = case when u.status = 'cancelled' then null else u.stripe_subscription_id end
      returning id into s.subscriber_id;
    s.status := 'active';
    s.paid_until := p_until;
  elsif p_state = 'cancelled' then
    -- PayPal arrête tout de suite ; la période déjà payée, elle, va à son terme
    s.status := case when was in ('active', 'ending') and s.paid_until > now() then 'ending' else 'ended' end;
  elsif was = 'ending' then
    null; -- une résiliation ne s'annule pas chez PayPal : lecture en retard
  elsif p_state <> 'pending' then
    s.status := p_state;
    if s.next_plan_id is not null and p_plan = s.next_plan_id and not s.next_ok then
      s.next_ok := true;
      s.switch_on := s.paid_until;
    end if;
    if p_state = 'active' and p_until is not null then
      if s.next_ok and p_until > s.switch_on + interval '1 day' then
        s.offer_id := s.next_offer_id; s.plan_id := s.next_plan_id; s.period := s.next_period; s.price_cents := s.next_cents;
        s.next_offer_id := null; s.next_plan_id := null; s.next_period := null; s.next_cents := null; s.next_ok := false; s.switch_on := null;
      end if;
      s.paid_until := p_until;
    end if;
  end if;

  if s.status in ('late', 'unpaid') then s.late_since := coalesce(s.late_since, now()); else s.late_since := null; end if;
  if s.status in ('ending', 'ended') then
    s.next_offer_id := null; s.next_plan_id := null; s.next_period := null; s.next_cents := null; s.next_ok := false; s.switch_on := null;
  end if;
  update public.paypal_subscriptions set subscriber_id = s.subscriber_id, status = s.status, offer_id = s.offer_id, plan_id = s.plan_id, period = s.period,
    price_cents = s.price_cents, paid_until = s.paid_until, late_since = s.late_since, next_offer_id = s.next_offer_id, next_plan_id = s.next_plan_id,
    next_period = s.next_period, next_cents = s.next_cents, next_ok = s.next_ok, next_told = next_told and s.next_ok, switch_on = s.switch_on, journey = null, checked_at = now(),
    held = s.held and s.status = 'paused',
    ended_at = case when s.status = 'ended' then now() end where id = s.id;
  perform public.paypal_sync(s.subscriber_id);
  return jsonb_build_object('result', 'applied', 'was', was, 'now', s.status, 'subscriber', s.subscriber_id, 'locale', s.locale, 'cents', s.price_cents,
    'journey', s.journey, 'late', s.id || ':' || to_char(coalesce(s.late_since, since) at time zone 'UTC', 'YYYYMMDDHH24MISS'));
end $$;

-- Enregistre les clés. Du test au réel : tout ce qu'a laissé le test est fictif et disparaît, d'un seul bloc.
-- Renvoie faux sans rien changer pour un retour du réel au test.
create function public.paypal_connect(p_tenant uuid, p_client text, p_product text, p_webhook text, p_live boolean, p_secrets text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.paypal_accounts;
begin
  perform 1 from public.tenants where id = p_tenant for update;
  select * into a from public.paypal_accounts where tenant_id = p_tenant for update;
  if found and a.live and not p_live then return false; end if;
  if found and p_live and not a.live then
    update public.subscribers u set status = 'cancelled', current_period_end = null, cancel_at_period_end = false
      where u.tenant_id = p_tenant and u.stripe_subscription_id is null and exists (select 1 from public.paypal_subscriptions x where x.id = u.paypal_subscription_id and x.status <> 'ended');
    update public.subscribers set paypal_subscription_id = null where tenant_id = p_tenant and paypal_subscription_id is not null;
    delete from public.payment_reminders where tenant_id = p_tenant
      and split_part(invoice_id, ':', 1) in (select x.id::text from public.paypal_subscriptions x where x.tenant_id = p_tenant);
    delete from public.payments where tenant_id = p_tenant and provider = 'paypal';
    delete from public.paypal_subscriptions where tenant_id = p_tenant;
    delete from public.paypal_plans where tenant_id = p_tenant;
  end if;
  insert into public.paypal_accounts(tenant_id, client_id, live, product_id, webhook_id, secrets)
    values (p_tenant, p_client, p_live, p_product, p_webhook, p_secrets)
    on conflict (tenant_id) do update set client_id = excluded.client_id, live = excluded.live, product_id = excluded.product_id, webhook_id = excluded.webhook_id,
      secrets = excluded.secrets, broken = false, connected_at = now();
  update public.tenants set onboarding_step = greatest(onboarding_step, 4) where id = p_tenant;
  return true;
end $$;

-- Anonymisation : la fonction existante efface la fiche ; ceci coupe le lien avec PayPal.
create function public.paypal_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.paypal_subscriptions set status = 'ended', ended_at = coalesce(ended_at, now()), paypal_id = null, journey = null where subscriber_id = new.id;
  return null;
end $$;
create trigger subscribers_paypal_forget after update on public.subscribers
  for each row when (old.anonymized_at is null and new.anonymized_at is not null) execute function public.paypal_forget();

-- « Abonné » ou « réactivé » : un nouvel abonnement PayPal compte comme un nouvel abonnement Stripe.
create or replace function public.log_subscriber_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t text;
begin
  if tg_op = 'INSERT' then
    -- « résilié » dès l'arrivée = paiement Stripe pas encore abouti : l'abonnement sera noté quand il deviendra actif.
    if new.status = 'cancelled' then return null; end if;
    insert into public.subscriber_events(tenant_id, subscriber_id, type, at) values (new.tenant_id, new.id, 'subscribed', new.started_at);
    return null;
  end if;
  if new.status is not distinct from old.status then return null; end if;
  t := case
    when new.status <> 'active' then new.status::text
    when old.status = 'cancelled' and (
      new.stripe_subscription_id is distinct from old.stripe_subscription_id
      or new.paypal_subscription_id is distinct from old.paypal_subscription_id
      or not exists (select 1 from public.subscriber_events e where e.subscriber_id = new.id and e.type = 'subscribed')) then 'subscribed'
    else 'reactivated' end;
  insert into public.subscriber_events(tenant_id, subscriber_id, type) values (new.tenant_id, new.id, t);
  return null;
end $$;

-- « Paiements connectés » : par carte ou par PayPal
create or replace function public.admin_clients()
returns table (id uuid, name text, created_at timestamptz, stripe_ok boolean, offers_ok boolean, brand_ok boolean, active_count bigint, suspended_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select t.id, t.name, t.created_at,
      exists (select 1 from public.stripe_accounts a where a.tenant_id = t.id and a.charges_enabled)
        or exists (select 1 from public.paypal_accounts p where p.tenant_id = t.id and p.enabled and not p.broken),
      exists (select 1 from public.offers o where o.tenant_id = t.id and o.active and not o.link_only and o.price_cents > 0 and o.kind not in ('trial', 'duo')),
      exists (select 1 from public.brand_settings b where b.tenant_id = t.id),
      (select count(*) from public.subscribers s where s.tenant_id = t.id and s.status = 'active'),
      t.suspended_at
    from public.tenants t
    order by t.created_at;
end;
$$;

revoke all on function public.paypal_sync(uuid), public.paypal_apply(uuid, uuid, text, timestamptz, text, text, text, text),
  public.paypal_connect(uuid, text, text, text, boolean, text), public.paypal_forget() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.paypal_accounts, public.paypal_plans, public.paypal_subscriptions to service_role';
    execute 'grant execute on function public.paypal_apply(uuid, uuid, text, timestamptz, text, text, text, text), public.paypal_connect(uuid, text, text, text, boolean, text) to service_role';
  end if;
end $$;
