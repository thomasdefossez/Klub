-- Don fait avec l'e-mail d'un abonné du même média : il se voit sur sa fiche. Sinon il reste anonyme.
-- Le lien seul est gardé, jamais l'e-mail saisi chez Stripe.
alter table public.donations add column subscriber_id uuid references public.subscribers(id) on delete set null;
create index donations_subscriber_idx on public.donations(subscriber_id, paid_at desc) where subscriber_id is not null;

-- Abonné d'un autre média, ou anonymisé entre-temps : le don est gardé, sans lien. Un don payé ne doit jamais être refusé pour ça.
create function public.donation_link() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.subscribers where id = new.subscriber_id and tenant_id = new.tenant_id and anonymized_at is null for key share;
  if not found then new.subscriber_id := null; end if;
  return new;
end $$;
create trigger donations_link before insert or update of subscriber_id, tenant_id on public.donations
  for each row when (new.subscriber_id is not null) execute function public.donation_link();

-- Anonymisation : le don reste dans les totaux du média, sans lien avec la personne.
create function public.donations_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.donations set subscriber_id = null where subscriber_id = new.id;
  return null;
end $$;
create trigger subscribers_donations_forget after update on public.subscribers
  for each row when (old.anonymized_at is null and new.anonymized_at is not null) execute function public.donations_forget();
revoke all on function public.donation_link(), public.donations_forget() from public, anon, authenticated;

-- Le fil de l'abonné montre aussi ses dons.
create or replace view public.subscriber_activity with (security_invoker = true) as
  select 'e' || e.id as id, e.tenant_id, e.subscriber_id, e.type, e.page, e.source, null::integer as amount_cents, e.at, e.device, e.browser, null::text as mail
  from public.subscriber_events e
  union all
  select 'p' || p.id, p.tenant_id, p.subscriber_id, 'payment_' || p.status, null, null, p.amount_cents, p.paid_at, null, null, null
  from public.payments p where p.status <> 'pending'
  union all
  select 'm' || m.id, m.tenant_id, m.subscriber_id, 'email_' || m.delivery, null, null, null, m.sent_at, null, null, m.kind
  from public.subscriber_emails m where m.subscriber_id is not null and not m.to_payer
  union all
  select 'd' || d.payment_ref, d.tenant_id, d.subscriber_id,
    case when d.refunded_cents = 0 then 'donation' when d.refunded_cents < d.amount_cents then 'donation_partial' else 'donation_refunded' end,
    null, null, d.amount_cents, d.paid_at, null, null, null
  from public.donations d where d.subscriber_id is not null;
