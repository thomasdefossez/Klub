-- Choisir qui est bloqué : tout le monde, après quelques articles offerts, ou après avoir laissé son e-mail.
-- Le compteur n'est pas ici : il voyage dans un cookie signé du site du média, sans identité et sans rien garder chez Klubo.
alter table public.paywall_settings
  add column mode text not null default 'strict' check (mode in ('strict','metered','newsletter')),
  add column free_articles smallint not null default 3 check (free_articles between 1 and 20),
  add column open_social boolean not null default false,
  add column open_search boolean not null default false,
  add column nl_headline text check (char_length(nl_headline) <= 80),
  add column nl_message text check (char_length(nl_message) <= 200);

-- E-mails laissés pour l'infolettre du média, avec la phrase exacte acceptée (preuve du consentement).
create table public.newsletter_signups (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email text not null check (char_length(email) <= 120 and email = lower(email)),
  consent_text text not null check (char_length(consent_text) <= 500),
  consented_at timestamptz not null default now(),
  page text check (char_length(page) <= 200),
  primary key (tenant_id, email)
);
create index newsletter_signups_recent on public.newsletter_signups(tenant_id, consented_at desc);
alter table public.newsletter_signups enable row level security;
-- Écriture par le serveur seulement. Adresses visibles et effaçables par ceux qui gèrent les abonnés, pas en lecture seule.
create policy newsletter_select on public.newsletter_signups for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
create policy newsletter_delete on public.newsletter_signups for delete to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
revoke all on public.newsletter_signups from anon, authenticated;
grant select, delete on public.newsletter_signups to authenticated;

-- Anonymiser un abonné efface aussi son inscription à l'infolettre.
create or replace function public.anonymize_subscriber(p_tenant uuid, p_subscriber uuid, p_actor uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  mail text;
  erased text;
begin
  select email into mail from public.subscribers
    where id = p_subscriber and tenant_id = p_tenant and anonymized_at is null for update;
  if not found then return false; end if;

  -- Tout est effacé sauf cette liste : une colonne ajoutée plus tard (adresse, téléphone…) est donc effacée d'office.
  select string_agg(format('%I = default', a.attname), ', ') into erased from pg_catalog.pg_attribute a
    where a.attrelid = 'public.subscribers'::regclass and a.attnum > 0 and not a.attisdropped
      and a.attname not in ('id', 'tenant_id', 'email', 'offer_id', 'status', 'started_at', 'created_at', 'cancelled_at', 'source', 'anonymized_at');
  execute 'update public.subscribers set ' || erased || ', email = $2, status = ''cancelled'', anonymized_at = now() where id = $1'
    using p_subscriber, 'anonyme-' || p_subscriber || '@anonyme.invalid';

  delete from public.reader_codes where tenant_id = p_tenant and lower(email) = lower(mail);
  delete from public.newsletter_signups where tenant_id = p_tenant and email = lower(mail);
  update public.payment_reminders set status = 'stopped', next_on = null, closed_at = now()
    where tenant_id = p_tenant and subscriber_id = p_subscriber and status = 'open';
  delete from public.subscriber_events where subscriber_id = p_subscriber;
  delete from public.subscriber_addresses where subscriber_id = p_subscriber;
  delete from public.assistant_conversations where subscriber_id = p_subscriber;
  delete from public.support_requests where subscriber_id = p_subscriber;

  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, p_actor, 'subscriber.anonymized', p_subscriber::text);
  return true;
end;
$$;
