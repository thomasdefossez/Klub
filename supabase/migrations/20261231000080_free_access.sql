-- Accès offert : un média ouvre ses articles à une personne sans la faire payer (journaliste, partenaire, équipe).
-- C'est un abonné comme les autres (même fiche, mêmes statuts, il compte dans les abonnés actifs), sans formule ni paiement.
alter table public.subscribers
  add column free boolean not null default false,
  add column free_until date, -- dernier jour compris ; vide : sans date de fin
  add constraint subscribers_free_until check (free or free_until is null),
  add constraint subscribers_free_kind check (not free or kind = 'individual');
create index subscribers_free on public.subscribers(tenant_id) where free;

-- Une personne à qui l'accès était offert s'abonne pour de bon, par Stripe, PayPal ou Stancer : elle devient un abonné payant ordinaire.
-- Tout autre événement (ancien abonnement qui se termine, essai non payé) laisse l'accès offert tel quel.
create function public.end_free_on_payment() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'active' then
    new.free := false;
    new.free_until := null;
  else
    new.status := old.status;
    new.offer_id := old.offer_id;
    new.price_cents := old.price_cents;
    new.current_period_end := old.current_period_end;
    new.cancel_at_period_end := old.cancel_at_period_end;
    new.stripe_subscription_id := old.stripe_subscription_id;
    new.paypal_subscription_id := old.paypal_subscription_id;
    new.stancer_subscription_id := old.stancer_subscription_id;
  end if;
  return new;
end;
$$;
-- « a_f » : passe avant les autres triggers BEFORE, qui lisent le statut (cancelled_at, pause)
create trigger subscribers_a_free before update on public.subscribers
  for each row when (old.free and new.free and coalesce(new.stripe_subscription_id, new.paypal_subscription_id::text, new.stancer_subscription_id::text) is not null)
  execute function public.end_free_on_payment();

create function public.check_free_until(p_until date) returns void language plpgsql stable set search_path = '' as $$
begin
  if p_until not between public.paris_today() and public.paris_today() + 3660 then raise exception 'date' using errcode = '22023'; end if;
end;
$$;

-- Offre un accès. Un ancien abonné (résilié) est repris ; un abonné en cours ou suspendu est refusé.
-- Les messages d'erreur sont lus par l'application.
create function public.free_access_offer(p_tenant uuid, p_email text, p_first text, p_last text, p_until date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_mail text := lower(btrim(p_email));
  v_id uuid;
  v_payer uuid;
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_mail is null or v_mail !~ '^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,24}$' then raise exception 'email' using errcode = '22023'; end if;
  perform public.check_free_until(p_until);
  -- Chaque accès offert envoie un e-mail : 100 par jour et par média au plus, comptés l'un après l'autre
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text, 42));
  if (select count(*) from public.audit_log a where a.tenant_id = p_tenant and a.action = 'subscriber.offered' and a.at > now() - interval '1 day') >= 100 then
    raise exception 'too many' using errcode = '22023';
  end if;

  select id, payer_id into v_id, v_payer from public.subscribers
    where tenant_id = p_tenant and email = v_mail and kind = 'individual' and status = 'cancelled' for update;
  if found then
    -- L'ancien abonnement (Stripe, PayPal, Stancer ou repris d'un autre outil) est détaché : un événement tardif ne doit pas refermer l'accès, ni une relance repartir
    update public.subscribers set status = 'active', free = true, free_until = p_until, started_at = now(), offer_id = null, price_cents = null, payer_id = null,
        first_name = coalesce(nullif(btrim(p_first), ''), first_name), last_name = coalesce(nullif(btrim(p_last), ''), last_name),
        stripe_subscription_id = null, paypal_subscription_id = null, stancer_subscription_id = null, import_id = null,
        cancel_at_period_end = false, current_period_end = null
      where id = v_id;
    update public.payment_reminders set status = 'stopped', next_on = null, closed_at = now() where subscriber_id = v_id and status = 'open';
    perform public.payer_sweep(v_payer);
  else
    begin
      insert into public.subscribers(tenant_id, email, first_name, last_name, free, free_until)
        values (p_tenant, v_mail, nullif(btrim(p_first), ''), nullif(btrim(p_last), ''), true, p_until) returning id into v_id;
    exception when unique_violation then raise exception 'taken' using errcode = '22023';
    end;
  end if;
  perform public.log_action(p_tenant, 'subscriber.offered', v_id::text);
  return v_id;
end;
$$;

-- Change la date de fin. Un accès arrivé à son terme se rouvre ; un accès résilié à la main reste résilié.
create function public.free_access_until(p_tenant uuid, p_subscriber uuid, p_until date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public.check_free_until(p_until);
  update public.subscribers set free_until = p_until,
      status = case when status = 'cancelled' and free_until < public.paris_today() then 'active' else status end
    where id = p_subscriber and tenant_id = p_tenant and free;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.log_action(p_tenant, 'subscriber.free_until', p_subscriber::text);
end;
$$;

-- Chaque matin : un accès dont le dernier jour est passé se ferme
create function public.end_free_access()
returns void language sql security definer set search_path = '' as $$
  update public.subscribers set status = 'cancelled' where free and status <> 'cancelled' and free_until < public.paris_today();
$$;

revoke all on function public.end_free_on_payment(), public.check_free_until(date), public.free_access_offer(uuid, text, text, text, date),
  public.free_access_until(uuid, uuid, date), public.end_free_access() from public, anon, authenticated;
grant execute on function public.free_access_offer(uuid, text, text, text, date), public.free_access_until(uuid, uuid, date) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.end_free_access() to service_role';
  end if;
end $$;

-- Listes de l'onglet Abonnés (même calcul que la migration 73) : un accès offert a « free » pour formule, et n'est jamais « à risque »
create or replace function public.subscriber_lists_raw(p_tenant uuid, p_month timestamptz)
returns table (
  id uuid, kind text, org_name text, email text, first_name text, last_name text, status public.subscriber_status, started_at timestamptz, anonymized_at timestamptz,
  offer_kind text, last_visit timestamptz, quiet_since timestamptz, failed_at timestamptz, next_on date,
  at_risk boolean, failed boolean, fresh boolean
)
language sql stable security definer set search_path = '' as $$
  with tracking as (
    select min(e.at) as since from public.subscriber_events e
    where e.tenant_id = p_tenant and e.type in ('article_view', 'paywall_view', 'login')
  ), unpaid as (
    select r.subscriber_id, min(r.failed_at) as failed_at, min(r.next_on) as next_on
    from public.payment_reminders r where r.tenant_id = p_tenant and r.status = 'open' group by r.subscriber_id
  ), seen as (
    select e.subscriber_id,
      max(e.at) filter (where e.type in ('article_view', 'paywall_view', 'login')) as last_visit,
      max(e.at) as last_sign
    from public.subscriber_events e
    where e.tenant_id = p_tenant and e.type in ('article_view', 'paywall_view', 'login', 'subscribed', 'reactivated')
    group by e.subscriber_id
  )
  select s.id, s.kind, s.org_name, s.email, s.first_name, s.last_name, s.status, s.started_at, s.anonymized_at,
    case when s.free then 'free' else o.kind::text end, v.last_visit, q.since, u.failed_at, u.next_on,
    coalesce(s.tracking and s.status = 'active' and s.kind = 'individual' and not s.free and o.print is not true and q.since < now() - interval '30 days', false),
    u.subscriber_id is not null and s.status <> 'cancelled',
    s.status <> 'cancelled' and s.started_at >= p_month
  from public.subscribers s
  cross join tracking t
  left join seen v on v.subscriber_id = s.id
  left join unpaid u on u.subscriber_id = s.id
  left join public.offers o on o.id = s.offer_id
  cross join lateral (select case when t.since is not null then greatest(t.since, s.started_at, v.last_sign) end as since) q
  where s.tenant_id = p_tenant;
$$;
