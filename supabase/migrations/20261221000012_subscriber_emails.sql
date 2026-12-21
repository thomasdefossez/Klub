-- E-mails automatiques aux abonnés (bienvenue, paiement échoué, fin d'abonnement).
-- Une ligne par envoi, avec une clé unique (type + référence Stripe) : un événement rejoué n'envoie jamais deux fois.
create table public.subscriber_emails (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subscriber_id uuid references public.subscribers(id) on delete set null,
  kind text not null check (kind in ('welcome', 'payment_failed', 'ended')),
  ref text not null check (char_length(ref) <= 120),
  sent_at timestamptz not null default now(),
  unique (kind, ref)
);
create index subscriber_emails_tenant_idx on public.subscriber_emails(tenant_id, sent_at desc);
alter table public.subscriber_emails enable row level security;
-- Lecture par les membres (historique), écriture par le serveur uniquement.
create policy subscriber_emails_read on public.subscriber_emails for select to authenticated using (public.is_member(tenant_id));
revoke all on public.subscriber_emails from anon, authenticated;
grant select on public.subscriber_emails to authenticated;
