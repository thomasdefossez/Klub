-- Relances de paiement : après un prélèvement refusé, 3 rappels espacés (J+3, J+7, J+12) tant que la facture Stripe reste ouverte.
-- Une ligne par facture refusée. Le calendrier est dans src/lib/payment-reminders.ts.
create table public.payment_reminders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid not null,
  invoice_id text not null unique check (char_length(invoice_id) <= 100),
  amount_cents integer not null check (amount_cents >= 0),
  status text not null default 'open' check (status in ('open', 'recovered', 'stopped')),
  step smallint not null default 0 check (step between 0 and 3), -- rappels déjà envoyés (hors premier e-mail)
  next_on date, -- jour du prochain rappel ; vide quand tous sont partis
  failed_at timestamptz not null,
  closed_at timestamptz,
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade
);
create index payment_reminders_due_idx on public.payment_reminders(next_on) where status = 'open';
create index payment_reminders_tenant_idx on public.payment_reminders(tenant_id, status);
create index payment_reminders_subscriber_idx on public.payment_reminders(subscriber_id);

-- Lecture par les membres du compte, écriture par le serveur uniquement.
alter table public.payment_reminders enable row level security;
revoke all on public.payment_reminders from anon, authenticated;
grant select on public.payment_reminders to authenticated;
create policy payment_reminders_read on public.payment_reminders for select to authenticated using (public.is_member(tenant_id));

-- Interrupteur par compte (la RLS de tenants réserve déjà la modification au propriétaire et aux admins).
alter table public.tenants add column reminders_enabled boolean not null default true;
grant update (reminders_enabled) on public.tenants to authenticated;

alter table public.subscriber_emails drop constraint subscriber_emails_kind_check;
alter table public.subscriber_emails add constraint subscriber_emails_kind_check
  check (kind in ('welcome', 'payment_failed', 'payment_reminder', 'ended'));
