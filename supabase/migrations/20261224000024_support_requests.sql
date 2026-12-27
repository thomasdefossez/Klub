-- Demandes : ce que les abonnés envoient à l'équipe du média depuis l'assistant, avec les réponses et un statut.
-- Copie de la conversation au moment de l'envoi : la demande vit 12 mois, la conversation d'origine 30 jours.
create table public.support_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  subscriber_id uuid not null,
  conversation_id uuid unique, -- sans clé étrangère : la conversation est effacée bien avant la demande
  messages jsonb not null,     -- [{"q": question, "a": réponse de l'assistant}, …]
  locale text not null default 'en' check (locale in ('en','fr','it','es','de')), -- langue de l'abonné, pour l'e-mail de réponse
  status text not null default 'open' check (status in ('open','done')),
  created_at timestamptz not null default now(),
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade
);
create index support_requests_list_idx on public.support_requests(tenant_id, status, created_at desc);
create index support_requests_subscriber_idx on public.support_requests(subscriber_id);
create index support_requests_created_idx on public.support_requests(created_at);
alter table public.support_requests enable row level security;
revoke all on public.support_requests from public, anon, authenticated;
-- L'équipe lit et change le statut ; créer et répondre passent par le serveur, qui envoie l'e-mail.
grant select, update (status) on public.support_requests to authenticated;
create policy support_requests_read on public.support_requests for select to authenticated using (public.is_member(tenant_id));
create policy support_requests_update on public.support_requests for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));
create trigger support_requests_refuse_anonymized before insert or update on public.support_requests
  for each row execute function public.refuse_anonymized();

create table public.support_replies (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.support_requests(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  author uuid references auth.users(id) on delete set null,
  body text not null check (char_length(body) between 1 and 4000),
  sent_at timestamptz not null default now()
);
create index support_replies_request_idx on public.support_replies(request_id, sent_at);
create index support_replies_tenant_idx on public.support_replies(tenant_id);
create index support_replies_author_idx on public.support_replies(author);
alter table public.support_replies enable row level security;
revoke all on public.support_replies from public, anon, authenticated;
grant select on public.support_replies to authenticated;
create policy support_replies_read on public.support_replies for select to authenticated using (public.is_member(tenant_id));

-- Transmission à l'équipe : marque la conversation et crée la demande, ensemble. Une seule fois par conversation.
-- p_locale est facultatif et « id » reste la conversation : le code déjà en ligne continue de marcher pendant le déploiement.
drop function public.assistant_hand_over(uuid, uuid);
create function public.assistant_hand_over(p_tenant uuid, p_subscriber uuid, p_locale text default null)
returns table (id uuid, messages jsonb, request_id uuid) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  c public.assistant_conversations;
  r uuid;
begin
  update public.assistant_conversations a set handed_at = now()
  where a.handed_at is null and a.messages <> '[]'::jsonb and a.id = (
    select b.id from public.assistant_conversations b
    where b.tenant_id = p_tenant and b.subscriber_id = p_subscriber and b.last_at > now() - interval '24 hours'
    order by b.last_at desc limit 1)
  returning a.* into c;
  if c.id is null then return; end if;
  insert into public.support_requests as q (tenant_id, subscriber_id, conversation_id, messages, locale)
    values (p_tenant, p_subscriber, c.id, c.messages, coalesce(p_locale, (select t.locale from public.tenants t where t.id = p_tenant), 'en'))
    on conflict (conversation_id) do update set messages = excluded.messages
    returning q.id into r;
  return query select c.id, c.messages, r;
end;
$$;

-- Demandes déjà envoyées par e-mail et encore conservées : elles apparaissent aussi dans la page
insert into public.support_requests(tenant_id, subscriber_id, conversation_id, messages, locale, created_at)
  select c.tenant_id, c.subscriber_id, c.id, c.messages, t.locale, c.handed_at
  from public.assistant_conversations c join public.tenants t on t.id = c.tenant_id
  where c.handed_at is not null and c.messages <> '[]'::jsonb;

-- Passage quotidien : conversations effacées après 30 jours, demandes et réponses après 12 mois
create or replace function public.purge_assistant() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  delete from public.support_requests where created_at < now() - interval '12 months';
  delete from public.assistant_conversations where last_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- Anonymiser un abonné efface aussi ses demandes, et leurs réponses avec (même fonction qu'avant, une ligne en plus)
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

revoke all on function public.assistant_hand_over(uuid, uuid, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.assistant_hand_over(uuid, uuid, text) to service_role';
  end if;
end $$;
