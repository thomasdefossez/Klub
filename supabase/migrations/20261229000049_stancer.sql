-- Stancer, pour encaisser les cartes des nouveaux abonnés à la place de Stripe, au choix du média. Stripe et PayPal ne changent pas.
-- Klubo tient lui-même le calendrier : le premier paiement enregistre la carte chez Stancer, puis Klubo demande chaque échéance
-- le jour venu (src/lib/stancer-billing.ts). Une échéance = une ligne de stancer_charges, payée une seule fois.

create table public.stancer_accounts (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  live boolean not null,
  enabled boolean not null default true, -- les nouveaux abonnés paient leur carte par Stancer
  broken boolean not null default false, -- clé refusée par Stancer : à coller de nouveau
  webhook_id text, -- vide si Stancer n'a pas pu créer l'adresse d'appel : le passage quotidien suffit
  secrets text not null, -- clé du média, chiffrée par l'application (src/lib/stancer.ts)
  connected_at timestamptz not null default now()
);
-- Lu et écrit par le serveur seul
alter table public.stancer_accounts enable row level security;
revoke all on public.stancer_accounts from anon, authenticated;

create table public.stancer_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid, -- vide tant que le premier paiement n'est pas passé
  offer_id uuid references public.offers(id) on delete set null,
  live boolean not null,
  status text not null default 'pending' check (status in ('pending', 'active', 'late', 'paused', 'ended')),
  customer_id text,
  card_id text,
  card_label text,
  last4 text,
  card_expires text, -- MM/AAAA
  locale text not null,
  period text not null check (period in ('month', 'quarter', 'year')),
  price_cents integer not null check (price_cents > 0),
  intro_cents integer check (intro_cents >= 0),
  intro_left integer not null default 0 check (intro_left >= 0),
  -- Changement de formule demandé, appliqué à la prochaine échéance
  next_offer_id uuid references public.offers(id) on delete set null,
  next_period text check (next_period in ('month', 'quarter', 'year')),
  next_cents integer check (next_cents > 0),
  -- Fin de la période payée = départ + nombre de mois payés : un abonnement pris le 31 revient au 31 après février
  anchor_on date,
  anchor_months integer not null default 0,
  paid_until date,
  next_charge_on date,
  cancel_at_end boolean not null default false,
  -- Saisie du formulaire, le temps du paiement
  email text check (char_length(email) <= 120),
  first_name text check (char_length(first_name) <= 60),
  last_name text check (char_length(last_name) <= 60),
  address jsonb,
  journey jsonb,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade,
  check ((status = 'pending') = (subscriber_id is null)),
  check ((next_cents is null) = (next_period is null))
);
create index stancer_subscriptions_due_idx on public.stancer_subscriptions(next_charge_on) where status in ('active', 'late');
create index stancer_subscriptions_subscriber_idx on public.stancer_subscriptions(subscriber_id);
create index stancer_subscriptions_tenant_idx on public.stancer_subscriptions(tenant_id, status);
create index stancer_subscriptions_pending_idx on public.stancer_subscriptions(created_at) where status = 'pending';

create table public.stancer_charges (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscription_id uuid not null references public.stancer_subscriptions(id) on delete cascade,
  kind text not null check (kind in ('first', 'renewal', 'card')), -- card : enregistrer une autre carte, rien n'est débité
  amount_cents integer not null check (amount_cents >= 0),
  months integer not null check (months >= 0),
  status text not null default 'open' check (status in ('open', 'paid', 'failed', 'void', 'reversed')),
  payment_id text unique check (payment_id ~ '^(pi|paym)_[A-Za-z0-9]+$'), -- dernier essai chez Stancer (pi_ : page de paiement, paym_ : demandé par Klubo) ; seul lui peut changer cette ligne
  attempts integer not null default 1,
  attempted_at timestamptz not null default now(),
  checkout boolean not null default false, -- essai lancé par le lecteur sur la page de Stancer, pas par Klubo
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index stancer_charges_subscription_idx on public.stancer_charges(subscription_id, created_at desc);
create index stancer_charges_tenant_idx on public.stancer_charges(tenant_id);
create index stancer_charges_open_idx on public.stancer_charges(attempted_at) where status = 'open';
-- Une seule échéance en attente par abonnement : jamais deux prélèvements pour la même période
create unique index stancer_charges_one_due on public.stancer_charges(subscription_id) where kind = 'renewal' and status in ('open', 'failed');

alter table public.stancer_subscriptions enable row level security;
alter table public.stancer_charges enable row level security;
revoke all on public.stancer_subscriptions, public.stancer_charges from anon, authenticated;

-- L'abonnement Stancer en cours d'un abonné, comme stripe_subscription_id. Écrit par le serveur.
alter table public.subscribers add column stancer_subscription_id uuid;

create function public.stancer_months(p text) returns integer language sql immutable set search_path = '' as $$
  select case p when 'year' then 12 when 'quarter' then 3 else 1 end $$;

-- Recopie l'état de l'abonnement Stancer dans la fiche de l'abonné, que lisent le paywall et les listes.
create function public.stancer_sync(p_subscriber uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
begin
  select * into s from public.stancer_subscriptions where subscriber_id = p_subscriber
    order by status in ('active', 'late') desc, status = 'paused' desc, created_at desc limit 1;
  if not found then return; end if;
  update public.subscribers u set
    status = (case s.status when 'ended' then 'cancelled' when 'paused' then 'paused' else 'active' end)::public.subscriber_status,
    offer_id = s.offer_id, price_cents = s.price_cents, stancer_subscription_id = s.id,
    current_period_end = s.paid_until::timestamp at time zone 'Europe/Paris', cancel_at_period_end = s.cancel_at_end and s.status <> 'ended'
  where u.id = p_subscriber and u.anonymized_at is null
    and not (s.status = 'ended' and (u.stripe_subscription_id is not null or exists ( -- un abonnement Stripe ou PayPal continue : c'est lui qui décide
      select 1 from public.paypal_subscriptions p where p.id = u.paypal_subscription_id and p.status in ('active', 'late', 'ending'))));
end $$;

-- Même garde du côté de PayPal : la fin d'un ancien abonnement PayPal ne coupe pas l'accès de qui paie maintenant par Stancer.
create or replace function public.paypal_sync(p_subscriber uuid) returns void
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
    -- un abonnement Stripe ou Stancer continue : c'est lui qui décide
    and not (s.status in ('ended', 'unpaid', 'paused', 'ending') and (u.stripe_subscription_id is not null or exists (
      select 1 from public.stancer_subscriptions x where x.id = u.stancer_subscription_id and x.status in ('active', 'late'))));
end $$;

create function public.stancer_stop(p_sub uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
begin
  select * into s from public.stancer_subscriptions where id = p_sub for update;
  if not found or s.status in ('pending', 'ended') then return; end if;
  update public.stancer_subscriptions set status = 'ended', ended_at = now(), next_charge_on = null, cancel_at_end = false,
    next_offer_id = null, next_period = null, next_cents = null where id = p_sub;
  update public.stancer_charges set status = 'void', settled_at = now() where subscription_id = p_sub and status = 'failed';
  update public.payment_reminders set status = 'stopped', next_on = null, closed_at = now() where subscriber_id = s.subscriber_id and status = 'open'
    and invoice_id in (select 'stancer:' || c.id from public.stancer_charges c where c.subscription_id = p_sub);
  perform public.stancer_sync(s.subscriber_id);
end $$;

-- Décision du média ou du lecteur. Même règle que chez Stripe : la période payée va à son terme, sauf si rien n'est payé.
-- Renvoie l'état obtenu, ou null si l'abonnement est déjà fini.
create function public.stancer_set(p_tenant uuid, p_sub uuid, p_wanted text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
  today date := public.paris_today();
begin
  select * into s from public.stancer_subscriptions where id = p_sub and tenant_id = p_tenant for update;
  if not found or s.status in ('pending', 'ended') then return null; end if;
  if p_wanted = 'cancelled' then
    if s.status in ('late', 'paused') then
      perform public.stancer_stop(p_sub);
      return 'cancelled';
    end if;
    update public.stancer_subscriptions set cancel_at_end = true, next_offer_id = null, next_period = null, next_cents = null where id = p_sub;
  elsif p_wanted = 'paused' then
    -- L'échéance refusée est abandonnée : jamais réclamée après une suspension
    update public.stancer_charges set status = 'void', settled_at = now() where subscription_id = p_sub and status = 'failed';
    update public.payment_reminders set status = 'stopped', next_on = null, closed_at = now() where status = 'open'
      and invoice_id in (select 'stancer:' || c.id from public.stancer_charges c where c.subscription_id = p_sub);
    update public.stancer_subscriptions set status = 'paused', next_charge_on = null where id = p_sub;
  elsif p_wanted = 'active' then
    if s.status = 'paused' then
      -- Période finie pendant la suspension : une nouvelle commence aujourd'hui
      if s.paid_until < today then
        update public.stancer_subscriptions set anchor_on = today, anchor_months = 0, paid_until = today where id = p_sub returning * into s;
      end if;
      update public.stancer_subscriptions set status = 'active', next_charge_on = s.paid_until where id = p_sub;
    else
      update public.stancer_subscriptions set cancel_at_end = false where id = p_sub;
    end if;
  else
    raise exception 'wanted' using errcode = '22023';
  end if;
  perform public.stancer_sync(s.subscriber_id);
  return case when p_wanted = 'paused' then 'paused' else 'active' end;
end $$;

-- Échéance à demander maintenant, réservée avant l'appel à Stancer. Rien si une demande est déjà en route.
create function public.stancer_due(p_sub uuid) returns setof public.stancer_charges
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
  c public.stancer_charges;
  today date := public.paris_today();
  p text;
  cents integer;
begin
  loop
    select * into s from public.stancer_subscriptions where id = p_sub for update;
    if not found or s.status not in ('active', 'late') or s.cancel_at_end or s.next_charge_on is null or s.next_charge_on > today then return; end if;
    select * into c from public.stancer_charges where subscription_id = p_sub and kind = 'renewal' and status in ('open', 'failed') for update;
    if found then
      if c.status = 'open' then return; end if;
      return query update public.stancer_charges set status = 'open', attempts = attempts + 1, payment_id = null, checkout = false, attempted_at = now()
        where id = c.id returning *;
      return;
    end if;
    p := coalesce(s.next_period, s.period);
    cents := case when s.next_cents is not null then s.next_cents when s.intro_left > 0 then s.intro_cents else s.price_cents end;
    if cents > 0 then
      return query insert into public.stancer_charges(tenant_id, subscription_id, kind, amount_cents, months)
        values (s.tenant_id, s.id, 'renewal', cents, public.stancer_months(p)) returning *;
      return;
    end if;
    -- Période de bienvenue gratuite : elle passe sans prélèvement
    update public.stancer_subscriptions set anchor_months = anchor_months + public.stancer_months(p), intro_left = intro_left - 1,
      paid_until = (anchor_on + make_interval(months => anchor_months + public.stancer_months(p)))::date,
      next_charge_on = (anchor_on + make_interval(months => anchor_months + public.stancer_months(p)))::date
      where id = p_sub;
    perform public.stancer_sync(s.subscriber_id);
  end loop;
end $$;

-- Résultat d'un paiement, relu chez Stancer par le serveur. Rejouable : seule la première fois change quelque chose.
-- result : paid, failed, dropped (page de paiement abandonnée), early (paiement pas encore rattaché), stale (sans objet).
create function public.stancer_settle(p_tenant uuid, p_charge uuid, p_payment text, p_paid boolean, p_at timestamptz, p_details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
  c public.stancer_charges;
  v_subscriber uuid;
  v_sub uuid;
  v_until date;
  v_ended boolean := false;
begin
  -- Toujours l'abonnement d'abord, puis l'échéance : même ordre partout, pas de blocage croisé
  select subscription_id into v_sub from public.stancer_charges where id = p_charge and tenant_id = p_tenant;
  if not found then return jsonb_build_object('result', 'stale'); end if;
  select * into s from public.stancer_subscriptions where id = v_sub for update;
  select * into c from public.stancer_charges where id = p_charge for update;
  if c.id is null or s.id is null then return jsonb_build_object('result', 'stale'); end if;
  if c.status = 'open' and c.payment_id is null then return jsonb_build_object('result', 'early'); end if;
  if c.payment_id is distinct from p_payment then return jsonb_build_object('result', 'stale'); end if;

  if not p_paid then
    if c.status = 'open' then
      if c.kind = 'first' then
        delete from public.stancer_subscriptions where id = s.id; -- rien n'a été payé : rien n'est gardé
        return jsonb_build_object('result', 'dropped');
      elsif c.kind = 'card' then
        delete from public.stancer_charges where id = c.id;
        return jsonb_build_object('result', 'dropped');
      elsif c.checkout then
        update public.stancer_charges set status = case when s.status in ('ended', 'paused') then 'void' else 'failed' end, checkout = false where id = c.id;
        return jsonb_build_object('result', 'dropped');
      end if;
      update public.stancer_charges set status = case when s.status in ('ended', 'paused') then 'void' else 'failed' end where id = c.id returning * into c;
      insert into public.payments(tenant_id, subscriber_id, amount_cents, currency, status, provider, provider_ref, paid_at)
        values (p_tenant, s.subscriber_id, c.amount_cents, 'EUR', 'failed', 'stancer', c.id::text, p_at)
        on conflict (provider, provider_ref) do update set status = 'failed', paid_at = excluded.paid_at;
      if s.status in ('active', 'late') then
        if c.attempts >= 4 or s.cancel_at_end then
          perform public.stancer_stop(s.id);
        else
          -- Nouveaux essais à J+3, J+7 et J+12, les jours des rappels par e-mail
          update public.stancer_subscriptions set status = 'late', next_charge_on = public.paris_today() + (array[3, 4, 5])[c.attempts] where id = s.id;
        end if;
      end if;
    elsif c.status not in ('failed', 'void') then
      return jsonb_build_object('result', 'stale');
    end if;
    select status = 'ended' into v_ended from public.stancer_subscriptions where id = s.id;
    return jsonb_build_object('result', 'failed', 'subscriber', s.subscriber_id, 'subscription', s.id, 'locale', s.locale, 'cents', c.amount_cents,
      'attempts', c.attempts, 'ended', v_ended);
  end if;

  if c.status = 'reversed' then return jsonb_build_object('result', 'stale'); end if;
  if c.status <> 'paid' then
    update public.stancer_charges set status = 'paid', settled_at = p_at, checkout = false where id = c.id;
    if c.kind = 'first' then
      insert into public.subscribers as u (tenant_id, email, kind, first_name, last_name, offer_id, status, started_at, source, stancer_subscription_id)
        values (p_tenant, s.email, 'individual', s.first_name, s.last_name, s.offer_id, 'active', p_at, 'checkout', s.id)
        on conflict (tenant_id, email, kind) do update set
          first_name = coalesce(u.first_name, excluded.first_name), last_name = coalesce(u.last_name, excluded.last_name), started_at = excluded.started_at,
          stripe_subscription_id = case when u.status = 'cancelled' then null else u.stripe_subscription_id end
        returning id into v_subscriber;
      s.subscriber_id := v_subscriber;
      s.anchor_on := (p_at at time zone 'Europe/Paris')::date;
      s.status := 'active';
    end if;
    if c.kind <> 'renewal' or (p_details ->> 'first') = 'true' then
      s.card_id := coalesce(p_details ->> 'card', s.card_id);
      s.card_label := p_details ->> 'label';
      s.last4 := p_details ->> 'last4';
      s.card_expires := p_details ->> 'expires';
    end if;
    if c.kind = 'renewal' then
      -- Seulement si c'est bien la nouvelle formule qui vient d'être payée
      if s.next_cents = c.amount_cents and public.stancer_months(s.next_period) = c.months then
        s.offer_id := s.next_offer_id; s.period := s.next_period; s.price_cents := s.next_cents; s.intro_left := 0;
        s.next_offer_id := null; s.next_period := null; s.next_cents := null;
      elsif s.intro_left > 0 then
        s.intro_left := s.intro_left - 1;
      end if;
    end if;
    s.anchor_months := s.anchor_months + c.months;
    v_until := (s.anchor_on + make_interval(months => s.anchor_months))::date;
    if s.status = 'late' and c.kind = 'renewal' then s.status := 'active'; end if;
    update public.stancer_subscriptions set subscriber_id = s.subscriber_id, status = s.status, card_id = s.card_id,
      card_label = s.card_label, last4 = s.last4, card_expires = s.card_expires, offer_id = s.offer_id, period = s.period, price_cents = s.price_cents,
      intro_left = s.intro_left, next_offer_id = s.next_offer_id, next_period = s.next_period, next_cents = s.next_cents,
      anchor_on = s.anchor_on, anchor_months = s.anchor_months, paid_until = v_until,
      next_charge_on = case when c.months = 0 then next_charge_on when s.status = 'active' then v_until end
      where id = s.id;
    if c.amount_cents > 0 then
      insert into public.payments(tenant_id, subscriber_id, amount_cents, currency, status, provider, provider_ref, paid_at)
        values (p_tenant, s.subscriber_id, c.amount_cents, 'EUR', 'paid', 'stancer', c.id::text, p_at)
        on conflict (provider, provider_ref) do update set status = 'paid', paid_at = excluded.paid_at;
    end if;
    update public.payment_reminders set status = 'recovered', next_on = null, closed_at = now() where tenant_id = p_tenant and invoice_id = 'stancer:' || c.id;
    perform public.stancer_sync(s.subscriber_id);
  end if;
  return jsonb_build_object('result', 'paid', 'kind', c.kind, 'subscriber', s.subscriber_id, 'subscription', s.id, 'locale', s.locale,
    'address', s.address, 'journey', s.journey, 'name', concat_ws(' ', s.first_name, s.last_name));
end $$;

-- Paiement rendu après coup. Contesté auprès de la banque : l'argent est reparti, l'abonnement s'arrête et rien n'est redemandé.
-- Remboursé par le média : seul l'historique change. Renvoie l'abonné dont l'abonnement vient de s'arrêter.
create function public.stancer_reverse(p_tenant uuid, p_charge uuid, p_payment text, p_disputed boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.stancer_subscriptions;
  c public.stancer_charges;
begin
  select x.* into s from public.stancer_subscriptions x join public.stancer_charges y on y.subscription_id = x.id
    where y.id = p_charge and y.tenant_id = p_tenant for update of x;
  if not found then return null; end if;
  select * into c from public.stancer_charges where id = p_charge for update;
  if c.payment_id is distinct from p_payment or c.status <> 'paid' then return null; end if;
  update public.stancer_charges set status = 'reversed' where id = c.id;
  update public.payments set status = (case when p_disputed then 'failed' else 'refunded' end)::public.payment_status where provider = 'stancer' and provider_ref = c.id::text;
  if not p_disputed or s.status = 'ended' then return null; end if;
  perform public.stancer_stop(s.id);
  return jsonb_build_object('subscriber', s.subscriber_id, 'subscription', s.id, 'locale', s.locale);
end $$;

-- Résiliés dont la période payée est finie. Une échéance encore en route est attendue.
create function public.stancer_finish(p_live boolean) returns table (id uuid, tenant_id uuid, subscriber_id uuid, locale text)
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select x.id, x.tenant_id, x.subscriber_id, x.locale from public.stancer_subscriptions x
    where x.live = p_live and x.cancel_at_end and x.status in ('active', 'late') and x.paid_until <= public.paris_today()
      and not exists (select 1 from public.stancer_charges c where c.subscription_id = x.id and c.kind = 'renewal' and c.status = 'open') limit 500 loop
    perform public.stancer_stop(r.id);
    id := r.id; tenant_id := r.tenant_id; subscriber_id := r.subscriber_id; locale := r.locale;
    return next;
  end loop;
end $$;

-- Enregistre la clé. Du test au réel : tout ce qu'a laissé le test est fictif et disparaît, d'un seul bloc.
-- Renvoie faux sans rien changer pour un retour du réel au test.
create function public.stancer_connect(p_tenant uuid, p_webhook text, p_live boolean, p_secrets text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.stancer_accounts;
  r record;
begin
  perform 1 from public.tenants where id = p_tenant for update;
  select * into a from public.stancer_accounts where tenant_id = p_tenant for update;
  if found and a.live and not p_live then return false; end if;
  if found and p_live and not a.live then
    for r in select id from public.stancer_subscriptions where tenant_id = p_tenant and not live and status <> 'pending' loop
      perform public.stancer_stop(r.id);
    end loop;
    delete from public.payment_reminders where tenant_id = p_tenant and invoice_id in (select 'stancer:' || c.id from public.stancer_charges c where c.tenant_id = p_tenant);
    delete from public.payments where tenant_id = p_tenant and provider = 'stancer';
    delete from public.stancer_subscriptions where tenant_id = p_tenant and not live;
    update public.subscribers set stancer_subscription_id = null, current_period_end = case when stripe_subscription_id is null and paypal_subscription_id is null then null else current_period_end end
      where tenant_id = p_tenant and stancer_subscription_id is not null;
  end if;
  insert into public.stancer_accounts(tenant_id, webhook_id, live, secrets) values (p_tenant, p_webhook, p_live, p_secrets)
    on conflict (tenant_id) do update set webhook_id = excluded.webhook_id, live = excluded.live, secrets = excluded.secrets, broken = false, connected_at = now();
  update public.tenants set onboarding_step = greatest(onboarding_step, 4) where id = p_tenant;
  return true;
end $$;

-- Anonymisation : la fonction existante efface les colonnes de la fiche ; ceci suit pour les tables Stancer.
create function public.stancer_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.stancer_charges set status = 'void' where status = 'failed' and subscription_id in (select id from public.stancer_subscriptions where subscriber_id = new.id);
  update public.stancer_subscriptions set status = 'ended', ended_at = coalesce(ended_at, now()), next_charge_on = null, cancel_at_end = false,
    customer_id = null, card_id = null, card_label = null, last4 = null, card_expires = null,
    email = null, first_name = null, last_name = null, address = null, journey = null where subscriber_id = new.id;
  delete from public.stancer_subscriptions where tenant_id = new.tenant_id and status = 'pending' and lower(email) = lower(old.email);
  return null;
end $$;
create trigger subscribers_stancer_forget after update on public.subscribers
  for each row when (old.anonymized_at is null and new.anonymized_at is not null) execute function public.stancer_forget();

-- « Abonné » ou « réactivé » : un nouvel abonnement Stancer compte comme un nouvel abonnement Stripe.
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
      or new.stancer_subscription_id is distinct from old.stancer_subscription_id
      or not exists (select 1 from public.subscriber_events e where e.subscriber_id = new.id and e.type = 'subscribed')) then 'subscribed'
    else 'reactivated' end;
  insert into public.subscriber_events(tenant_id, subscriber_id, type) values (new.tenant_id, new.id, t);
  return null;
end $$;

-- « Paiements connectés » : par carte (Stripe ou Stancer) ou par PayPal
create or replace function public.admin_clients()
returns table (id uuid, name text, created_at timestamptz, stripe_ok boolean, offers_ok boolean, brand_ok boolean, active_count bigint, suspended_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select t.id, t.name, t.created_at,
      exists (select 1 from public.stripe_accounts a where a.tenant_id = t.id and a.charges_enabled)
        or exists (select 1 from public.paypal_accounts p where p.tenant_id = t.id and p.enabled and not p.broken)
        or exists (select 1 from public.stancer_accounts x where x.tenant_id = t.id and x.enabled and not x.broken),
      exists (select 1 from public.offers o where o.tenant_id = t.id and o.active and not o.link_only and o.price_cents > 0 and o.kind not in ('trial', 'duo')),
      exists (select 1 from public.brand_settings b where b.tenant_id = t.id),
      (select count(*) from public.subscribers s where s.tenant_id = t.id and s.status = 'active'),
      t.suspended_at
    from public.tenants t
    order by t.created_at;
end;
$$;

revoke all on function public.stancer_months(text), public.stancer_sync(uuid), public.stancer_stop(uuid), public.stancer_set(uuid, uuid, text), public.stancer_due(uuid),
  public.stancer_settle(uuid, uuid, text, boolean, timestamptz, jsonb), public.stancer_reverse(uuid, uuid, text, boolean), public.stancer_finish(boolean),
  public.stancer_connect(uuid, text, boolean, text), public.stancer_forget() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.stancer_accounts, public.stancer_subscriptions, public.stancer_charges to service_role';
    execute 'grant execute on function public.stancer_set(uuid, uuid, text), public.stancer_due(uuid), public.stancer_settle(uuid, uuid, text, boolean, timestamptz, jsonb),
      public.stancer_reverse(uuid, uuid, text, boolean), public.stancer_finish(boolean), public.stancer_connect(uuid, text, boolean, text) to service_role';
  end if;
end $$;
