-- Assistant IA de l'espace abonné. Option payante « assistant » : voir public.has_option (20261223000022_klubo_options.sql).
-- L'assistant ne modifie rien : il répond et propose un bouton. Ces tables ne gardent que ses réglages, ses échanges et un compteur.

-- Conversations comprises par mois, réglées par l'éditeur pour chaque client. Colonne non modifiable par le client
-- (les droits UPDATE sur tenants sont accordés colonne par colonne).
alter table public.tenants add column assistant_quota integer not null default 200 check (assistant_quota between 0 and 100000);

-- Réglages du média. Allumer exige une adresse où envoyer les demandes que l'assistant ne sait pas traiter.
create table public.assistant_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  support_email text check (support_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(support_email) <= 120),
  knowledge text check (char_length(knowledge) <= 3000),
  updated_at timestamptz not null default now(),
  check (not enabled or support_email is not null)
);
alter table public.assistant_settings enable row level security;
revoke all on public.assistant_settings from public, anon, authenticated;
grant select, insert, update on public.assistant_settings to authenticated;
create policy assistant_settings_read on public.assistant_settings for select to authenticated using (public.is_member(tenant_id));
create policy assistant_settings_insert on public.assistant_settings for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy assistant_settings_update on public.assistant_settings for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- Compteur mensuel (heure de Paris). Séparé des échanges : il reste juste quand ceux-ci sont effacés.
create table public.assistant_usage (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  conversations integer not null default 0 check (conversations >= 0),
  primary key (tenant_id, month)
);
alter table public.assistant_usage enable row level security;
revoke all on public.assistant_usage from public, anon, authenticated;
grant select on public.assistant_usage to authenticated;
create policy assistant_usage_read on public.assistant_usage for select to authenticated using (public.is_member(tenant_id));

-- Échanges, lisibles par le serveur seulement. messages : [{"q": question, "a": réponse}, …]
create table public.assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  subscriber_id uuid not null,
  messages jsonb not null default '[]',
  asked smallint not null default 0, -- questions envoyées, même restées sans réponse
  handed_at timestamptz,             -- transmise à l'équipe du média
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade
);
create index assistant_conversations_subscriber_idx on public.assistant_conversations(subscriber_id, last_at desc);
create index assistant_conversations_last_idx on public.assistant_conversations(last_at);
alter table public.assistant_conversations enable row level security;
revoke all on public.assistant_conversations from public, anon, authenticated;
create trigger assistant_conversations_refuse_anonymized before insert or update on public.assistant_conversations
  for each row execute function public.refuse_anonymized();

create function public.assistant_month() returns date language sql stable set search_path = '' as $$
  select date_trunc('month', now() at time zone 'Europe/Paris')::date;
$$;

-- Réglages en vigueur, ou rien si l'assistant n'est pas ouvert : option prise, compte non suspendu, assistant allumé.
create function public.assistant_config(p_tenant uuid)
returns table (support_email text, knowledge text, room boolean) language sql stable security definer set search_path = '' as $$
  select s.support_email, s.knowledge,
    coalesce((select u.conversations from public.assistant_usage u where u.tenant_id = t.id and u.month = public.assistant_month()), 0) < t.assistant_quota
  from public.tenants t
  join public.assistant_settings s on s.tenant_id = t.id and s.enabled
  where t.id = p_tenant and t.suspended_at is null and public.has_option(p_tenant, 'assistant');
$$;

-- Avant d'appeler l'IA : l'option est-elle ouverte, reste-t-il des conversations, ce lecteur n'abuse-t-il pas ?
-- Une conversation = les questions d'un même lecteur espacées de moins de 30 minutes. Au plus 20 questions par lecteur en 24 h.
create function public.assistant_ask(p_tenant uuid, p_subscriber uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room boolean;
  c public.assistant_conversations;
begin
  select f.room into room from public.assistant_config(p_tenant) f;
  if room is null then return jsonb_build_object('status', 'off'); end if;

  -- Deux questions simultanées du même lecteur passent l'une après l'autre
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assistant:' || p_subscriber::text, 0));
  if (select coalesce(sum(a.asked), 0) from public.assistant_conversations a
      where a.tenant_id = p_tenant and a.subscriber_id = p_subscriber and a.last_at > now() - interval '24 hours') >= 20 then
    return jsonb_build_object('status', 'too_many');
  end if;

  select * into c from public.assistant_conversations a
    where a.tenant_id = p_tenant and a.subscriber_id = p_subscriber and a.last_at > now() - interval '30 minutes'
    order by a.last_at desc limit 1;
  -- Une conversation commencée va à son terme, même si le forfait vient d'être atteint
  if not room and (c.id is null or c.messages = '[]'::jsonb) then return jsonb_build_object('status', 'quota'); end if;
  if c.id is null then
    insert into public.assistant_conversations(tenant_id, subscriber_id, asked) values (p_tenant, p_subscriber, 1) returning * into c;
  else
    update public.assistant_conversations set asked = asked + 1, last_at = now() where id = c.id;
  end if;
  return jsonb_build_object('status', 'ok', 'id', c.id, 'messages', c.messages);
end;
$$;

-- Après la réponse : l'échange est gardé. La conversation n'est comptée qu'à sa première réponse : une panne ne coûte rien au média.
create function public.assistant_answer(p_id uuid, p_question text, p_answer text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.assistant_conversations;
begin
  update public.assistant_conversations
    set messages = messages || jsonb_build_array(jsonb_build_object('q', left(p_question, 500), 'a', left(p_answer, 1500))), last_at = now()
    where id = p_id returning * into c;
  if c.id is null then return null; end if;
  if jsonb_array_length(c.messages) = 1 then
    insert into public.assistant_usage(tenant_id, month, conversations) values (c.tenant_id, public.assistant_month(), 1)
    on conflict (tenant_id, month) do update set conversations = public.assistant_usage.conversations + 1;
  end if;
  return c.messages;
end;
$$;

-- Transmission à l'équipe : une seule fois par conversation, sur la dernière du lecteur.
create function public.assistant_hand_over(p_tenant uuid, p_subscriber uuid)
returns table (id uuid, messages jsonb) language sql security definer set search_path = '' as $$
  update public.assistant_conversations c set handed_at = now()
  where c.handed_at is null and c.messages <> '[]'::jsonb and c.id = (
    select a.id from public.assistant_conversations a
    where a.tenant_id = p_tenant and a.subscriber_id = p_subscriber and a.last_at > now() - interval '24 hours'
    order by a.last_at desc limit 1)
  returning c.id, c.messages;
$$;

-- Échanges effacés après 30 jours (passage quotidien)
create function public.purge_assistant() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  delete from public.assistant_conversations where last_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- Espace éditeur : conversations comprises par mois pour un client, et consommation
create function public.admin_set_assistant(p_tenant uuid, p_quota integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  update public.tenants set assistant_quota = p_quota where id = p_tenant;
  if not found then raise exception 'unknown client' using errcode = 'P0002'; end if;
  perform public.log_editor(p_tenant, 'tenant.assistant', p_quota::text);
end;
$$;
create function public.admin_assistant(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return jsonb_build_object(
    'quota', coalesce((select t.assistant_quota from public.tenants t where t.id = p_tenant), 0),
    'open', public.has_option(p_tenant, 'assistant'),
    'enabled', coalesce((select s.enabled from public.assistant_settings s where s.tenant_id = p_tenant), false),
    'used', coalesce((select u.conversations from public.assistant_usage u where u.tenant_id = p_tenant and u.month = public.assistant_month()), 0)
  );
end;
$$;

-- Anonymiser un abonné efface aussi ses échanges (même fonction qu'avant, une ligne en plus)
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

  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, p_actor, 'subscriber.anonymized', p_subscriber::text);
  return true;
end;
$$;

revoke all on function public.assistant_month(), public.assistant_config(uuid), public.assistant_ask(uuid, uuid), public.assistant_answer(uuid, text, text), public.assistant_hand_over(uuid, uuid), public.purge_assistant(),
  public.admin_set_assistant(uuid, integer), public.admin_assistant(uuid) from public, anon, authenticated;
grant execute on function public.admin_set_assistant(uuid, integer), public.admin_assistant(uuid) to authenticated;
grant execute on function public.assistant_month() to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.assistant_config(uuid), public.assistant_ask(uuid, uuid), public.assistant_answer(uuid, text, text), public.assistant_hand_over(uuid, uuid), public.purge_assistant() to service_role';
  end if;
end $$;

-- La fonctionnalité existe : les médias peuvent prendre l'option
update public.klubo_options set available = true where key = 'assistant';
