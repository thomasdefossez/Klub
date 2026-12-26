-- Accès des assistants IA (serveur MCP) : un membre relie Claude ou ChatGPT à son média, en lecture seule.
-- Tout le contrôle est ici : le média vient du jeton, jamais d'un paramètre, et le rôle est relu à chaque appel.

-- Coupé par défaut. Allumé ou coupé par le propriétaire ou un admin (RLS de tenants).
alter table public.tenants add column mcp_enabled boolean not null default false;
grant update (mcp_enabled) on public.tenants to authenticated;

create table public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  client text not null check (client in ('claude', 'chatgpt')),
  people boolean not null, -- accord donné pour les noms et e-mails des abonnés, en plus des chiffres
  created_at timestamptz not null default now(),
  activated_at timestamptz, -- vide tant que l'assistant n'a pas échangé son code
  last_used_at timestamptz,
  -- Un membre retiré de l'équipe perd ses assistants avec son accès
  foreign key (tenant_id, user_id) references public.memberships(tenant_id, user_id) on delete cascade
);
create index mcp_connections_member on public.mcp_connections(tenant_id, user_id);
alter table public.mcp_connections enable row level security;
revoke all on public.mcp_connections from public, anon, authenticated;
grant select, delete on public.mcp_connections to authenticated;
-- Chacun voit et coupe les siens ; le propriétaire et les admins, tous.
create policy mcp_connections_select on public.mcp_connections for select to authenticated
  using ((user_id = (select auth.uid()) and public.is_member(tenant_id)) or public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy mcp_connections_delete on public.mcp_connections for delete to authenticated
  using ((user_id = (select auth.uid()) and public.is_member(tenant_id)) or public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- Codes et jetons : seule leur empreinte SHA-256 est gardée.
create table public.mcp_tokens (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  kind text not null check (kind in ('code', 'access', 'refresh')),
  challenge text, -- PKCE, pour un code
  expires_at timestamptz not null,
  used_at timestamptz,
  check ((kind = 'code') = (challenge is not null))
);
create index mcp_tokens_connection on public.mcp_tokens(connection_id);
alter table public.mcp_tokens enable row level security;
revoke all on public.mcp_tokens from public, anon, authenticated;

-- Journal des lectures : qui, quand, quel outil. Ni la question posée, ni ce qui a été lu.
create table public.mcp_calls (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  connection_id uuid not null, -- sans clé étrangère : le journal survit à la connexion
  user_id uuid references public.profiles(id) on delete set null,
  client text not null,
  tool text not null,
  at timestamptz not null default now()
);
create index mcp_calls_tenant on public.mcp_calls(tenant_id, at desc);
create index mcp_calls_connection on public.mcp_calls(connection_id, at desc);
create index mcp_calls_user on public.mcp_calls(user_id);
alter table public.mcp_calls enable row level security;
revoke all on public.mcp_calls from public, anon, authenticated;
grant select on public.mcp_calls to authenticated;
create policy mcp_calls_select on public.mcp_calls for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- Couper l'accès efface toutes les connexions : le rallumer ne rend rien à personne.
create function public.mcp_cut() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mcp_connections where tenant_id = new.id;
  return null;
end;
$$;
create trigger tenants_mcp_cut after update of mcp_enabled on public.tenants
  for each row when (old.mcp_enabled and not new.mcp_enabled) execute function public.mcp_cut();

-- ---------- Connexion (OAuth) ----------

-- Accord donné par la personne connectée, pour elle-même. Le code vaut 2 minutes et une seule fois.
create function public.mcp_approve(p_tenant uuid, p_client text, p_people boolean, p_code text, p_challenge text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c uuid;
begin
  if not public.is_member(p_tenant) or not exists (select 1 from public.tenants t where t.id = p_tenant and t.mcp_enabled) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Ménage : connexions sans jeton encore valable (accord jamais suivi, assistant abandonné)
  delete from public.mcp_connections x where not exists (select 1 from public.mcp_tokens k where k.connection_id = x.id and k.expires_at > now());
  insert into public.mcp_connections(tenant_id, user_id, client, people) values (p_tenant, (select auth.uid()), p_client, p_people) returning id into c;
  insert into public.mcp_tokens(hash, connection_id, kind, challenge, expires_at) values (p_code, c, 'code', p_challenge, now() + interval '2 minutes');
end;
$$;

-- Nouvelle paire : une heure pour lire, trente jours pour se renouveler. Interne.
create function public.mcp_issue(p_connection uuid, p_access text, p_refresh text) returns void
language sql security definer set search_path = '' as $$
  delete from public.mcp_tokens where connection_id = p_connection and expires_at < now();
  insert into public.mcp_tokens(hash, connection_id, kind, expires_at) values
    (p_access, p_connection, 'access', now() + interval '1 hour'), (p_refresh, p_connection, 'refresh', now() + interval '30 days');
$$;

-- Code contre jetons. Renvoie l'étendue de l'accord (people), ou rien si le code est refusé.
create function public.mcp_redeem(p_code text, p_client text, p_challenge text, p_access text, p_refresh text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  k public.mcp_tokens;
  c public.mcp_connections;
begin
  select * into k from public.mcp_tokens where hash = p_code and kind = 'code' for update;
  if not found then return null; end if;
  select * into c from public.mcp_connections where id = k.connection_id;
  -- Code rejoué, périmé, ou présenté par quelqu'un d'autre : la connexion entière tombe
  if k.used_at is not null or k.expires_at <= now() or c.client <> p_client or k.challenge <> p_challenge then
    delete from public.mcp_connections where id = c.id;
    return null;
  end if;
  update public.mcp_tokens set used_at = now(), expires_at = now() + interval '30 days' where hash = p_code;
  update public.mcp_connections set activated_at = now() where id = c.id;
  -- Relier de nouveau le même assistant remplace l'accord d'avant
  delete from public.mcp_connections where tenant_id = c.tenant_id and user_id = c.user_id and client = c.client and id <> c.id and activated_at is not null;
  perform public.mcp_issue(c.id, p_access, p_refresh);
  return c.people;
end;
$$;

-- Renouvellement : le jeton change à chaque fois. Un jeton déjà utilisé qui revient plus d'une minute après a été volé : tout tombe.
create function public.mcp_refresh(p_token text, p_client text, p_access text, p_refresh text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  k public.mcp_tokens;
  c public.mcp_connections;
begin
  select * into k from public.mcp_tokens where hash = p_token and kind = 'refresh' for update;
  if not found then return null; end if;
  select * into c from public.mcp_connections where id = k.connection_id;
  if c.client <> p_client or k.used_at < now() - interval '1 minute' then
    delete from public.mcp_connections where id = c.id;
    return null;
  end if;
  if k.expires_at <= now() then return null; end if;
  update public.mcp_tokens set used_at = coalesce(used_at, now()) where hash = p_token;
  perform public.mcp_issue(c.id, p_access, p_refresh);
  return c.people;
end;
$$;

-- ---------- Lecture ----------

-- Ce qu'une connexion peut lire, à cet instant. Aucune ligne : jeton refusé. Seul endroit où les droits sont décidés.
create function public.mcp_session(p_token text)
returns table (connection_id uuid, tenant_id uuid, user_id uuid, client text, brand text, tools text[])
language sql stable security definer set search_path = '' as $$
  select c.id, c.tenant_id, c.user_id, c.client, t.name,
    array['overview']
    || case when c.people then array['search_subscribers', 'get_subscriber'] else '{}' end
    || case when c.people and public.has_option(t.id, 'tickets') then array['list_requests'] else '{}' end
    || case when c.people and m.role in ('owner', 'admin', 'manager') then array['list_invoices'] else '{}' end
  from public.mcp_tokens k
  join public.mcp_connections c on c.id = k.connection_id and c.activated_at is not null
  join public.memberships m on m.tenant_id = c.tenant_id and m.user_id = c.user_id
  join public.tenants t on t.id = c.tenant_id and t.mcp_enabled
  where k.hash = p_token and k.kind = 'access' and k.expires_at > now();
$$;

-- Mêmes définitions que le tableau de bord (src/lib/dashboard.ts), mois en temps universel compris.
create function public.mcp_overview(p_tenant uuid, p_months integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with b as (
    select now() as today, date_trunc('month', now(), 'UTC') as this_month, date_trunc('month', now(), 'UTC') - interval '1 month' as last_month
  ), p as (
    select b.*, least(b.last_month + (b.today - b.this_month), b.this_month) as last_same from b
  ), s as (
    select x.started_at, x.cancelled_at, x.status, x.offer_id from public.subscribers x where x.tenant_id = p_tenant
  ), m as (
    select g.i, date_trunc('month', now(), 'UTC') - make_interval(months => g.i) as a, least(date_trunc('month', now(), 'UTC') - make_interval(months => g.i - 1), now()) as z
    from generate_series(0, p_months - 1) as g(i)
  )
  select jsonb_build_object(
    'currency', 'EUR',
    'active_subscribers', (select count(*) from s where status = 'active'),
    'paused_subscribers', (select count(*) from s where status = 'paused'),
    'active_by_plan', (select coalesce(jsonb_object_agg(q.plan, q.n), '{}') from (
      select coalesce(o.kind::text, 'none') as plan, count(*) as n from s left join public.offers o on o.id = s.offer_id where s.status = 'active' group by 1) q),
    'this_month_so_far', jsonb_build_object(
      'new', (select count(*) from s, p where started_at >= p.this_month and started_at < p.today),
      'cancelled', (select count(*) from s, p where cancelled_at >= p.this_month and cancelled_at < p.today),
      'revenue', (select coalesce(sum(y.amount_cents), 0) / 100.0 from public.payments y, p where y.tenant_id = p_tenant and y.status = 'paid' and y.paid_at >= p.this_month and y.paid_at < p.today)),
    'same_days_last_month', jsonb_build_object(
      'new', (select count(*) from s, p where started_at >= p.last_month and started_at < p.last_same),
      'cancelled', (select count(*) from s, p where cancelled_at >= p.last_month and cancelled_at < p.last_same),
      'revenue', (select coalesce(sum(y.amount_cents), 0) / 100.0 from public.payments y, p where y.tenant_id = p_tenant and y.status = 'paid' and y.paid_at >= p.last_month and y.paid_at < p.last_same)),
    'failed_payments_last_30_days', (select count(*) from public.payments y where y.tenant_id = p_tenant and y.status = 'failed' and y.paid_at >= now() - interval '30 days'),
    'by_month', (select jsonb_agg(jsonb_build_object(
      'month', to_char(m.a at time zone 'UTC', 'YYYY-MM'),
      'new', (select count(*) from s where started_at >= m.a and started_at < m.z),
      'cancelled', (select count(*) from s where cancelled_at >= m.a and cancelled_at < m.z),
      -- En cours à cette date : les abonnements suspendus comptent, comme sur la courbe du tableau de bord
      'subscribers_at_end', (select count(*) from s where started_at <= m.z and (cancelled_at is null or cancelled_at > m.z)),
      'revenue', (select coalesce(sum(y.amount_cents), 0) / 100.0 from public.payments y where y.tenant_id = p_tenant and y.status = 'paid' and y.paid_at >= m.a and y.paid_at < m.z)
    ) order by m.i desc) from m));
$$;

-- Une fiche telle qu'un assistant la reçoit. Jamais : adresse postale, payeur, note interne, SIREN, identifiants Stripe, navigation.
create function public.mcp_person(s public.subscribers) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id,
    'name', case when s.anonymized_at is null then coalesce(s.org_name, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '')) end,
    'email', case when s.anonymized_at is null then s.email end,
    'anonymized', s.anonymized_at is not null,
    'type', s.kind,
    'status', s.status,
    'plan', (select o.kind from public.offers o where o.id = s.offer_id),
    'started_on', (s.started_at at time zone 'Europe/Paris')::date,
    'cancelled_on', (s.cancelled_at at time zone 'Europe/Paris')::date,
    'current_period_ends_on', (s.current_period_end at time zone 'Europe/Paris')::date,
    'will_end_at_period_end', s.cancel_at_period_end,
    'last_payment', (select jsonb_build_object('status', y.status, 'amount', y.amount_cents / 100.0, 'on', (y.paid_at at time zone 'Europe/Paris')::date)
      from public.payments y where y.subscriber_id = s.id and y.tenant_id = s.tenant_id order by y.paid_at desc limit 1));
$$;

create function public.mcp_subscribers(p_tenant uuid, a jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  with q as (select '%' || regexp_replace(a->>'query', '([\\%_])', '\\\1', 'g') || '%' as term),
  hits as (
    select s as person, s.started_at, s.id from public.subscribers s cross join q
    where s.tenant_id = p_tenant
      and (q.term is null or (s.anonymized_at is null and (s.email ilike q.term or s.org_name ilike q.term or concat_ws(' ', s.first_name, s.last_name) ilike q.term)))
      and (a->>'status' is null or s.status::text = a->>'status')
      and (a->>'type' is null or s.kind = a->>'type')
      and (a->>'plan' is null or exists (select 1 from public.offers o where o.id = s.offer_id and o.kind::text = a->>'plan'))
      and (a->>'started_from' is null or (s.started_at at time zone 'Europe/Paris')::date >= (a->>'started_from')::date)
      and (a->>'started_to' is null or (s.started_at at time zone 'Europe/Paris')::date <= (a->>'started_to')::date)
      and (a->>'last_payment' is null or (select y.status::text from public.payments y where y.subscriber_id = s.id order by y.paid_at desc limit 1) = a->>'last_payment')
  ), page as (
    select h.* from hits h order by h.started_at desc, h.id
    limit least(greatest(coalesce((a->>'limit')::int, 10), 1), 25) offset greatest(coalesce((a->>'offset')::int, 0), 0)
  )
  select jsonb_build_object('total', (select count(*) from hits),
    'subscribers', (select coalesce(jsonb_agg(public.mcp_person(p.person) order by p.started_at desc, p.id), '[]') from page p));
$$;

create function public.mcp_subscriber(p_tenant uuid, p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.mcp_person(s) || jsonb_build_object('payments', (select coalesce(jsonb_agg(x.j order by x.paid_at desc), '[]') from (
    select y.paid_at, jsonb_build_object('status', y.status, 'amount', y.amount_cents / 100.0, 'on', (y.paid_at at time zone 'Europe/Paris')::date) as j
    from public.payments y where y.subscriber_id = s.id and y.tenant_id = p_tenant order by y.paid_at desc limit 12) x))
  from public.subscribers s where s.id = p_id and s.tenant_id = p_tenant;
$$;

create function public.mcp_requests(p_tenant uuid, a jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  with hits as (select r.* from public.support_requests r where r.tenant_id = p_tenant and (a->>'status' is null or r.status = a->>'status')),
  page as (select h.* from hits h order by h.created_at desc, h.id limit least(greatest(coalesce((a->>'limit')::int, 5), 1), 10) offset greatest(coalesce((a->>'offset')::int, 0), 0))
  select jsonb_build_object('total', (select count(*) from hits), 'requests', (select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'status', p.status, 'on', (p.created_at at time zone 'Europe/Paris')::date, 'language', p.locale,
    'subscriber_id', p.subscriber_id,
    'subscriber', (select coalesce(s.org_name, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), ''), s.email) from public.subscribers s where s.id = p.subscriber_id and s.anonymized_at is null),
    'conversation', (select jsonb_agg(jsonb_build_object('subscriber', e->>'q', 'klubo_assistant', e->>'a')) from jsonb_array_elements(p.messages) e),
    'team_replies', (select coalesce(jsonb_agg(jsonb_build_object('text', y.body, 'on', (y.sent_at at time zone 'Europe/Paris')::date) order by y.sent_at), '[]') from public.support_replies y where y.request_id = p.id)
  ) order by p.created_at desc, p.id), '[]') from page p));
$$;

create function public.mcp_invoices(p_tenant uuid, a jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  with hits as (select i.* from public.einvoices i where i.tenant_id = p_tenant and (a->>'status' is null or i.status = a->>'status')),
  page as (select h.* from hits h order by h.created_at desc, h.id limit least(greatest(coalesce((a->>'limit')::int, 10), 1), 25) offset greatest(coalesce((a->>'offset')::int, 0), 0))
  select jsonb_build_object('total', (select count(*) from hits), 'currency', 'EUR', 'invoices', (select coalesce(jsonb_agg(jsonb_build_object(
    'number', p.number, 'customer', p.buyer_name, 'total_incl_vat', p.total_cents / 100.0, 'status', p.status,
    'issued_on', p.issued_on, 'due_on', p.due_on, 'overdue', p.due_on < public.paris_today() and p.status in ('sent', 'received', 'accepted', 'disputed'),
    'test', p.sandbox, 'subscriber_id', p.subscriber_id) order by p.created_at desc, p.id), '[]') from page p));
$$;

-- Seule porte d'entrée : vérifie le jeton et le droit, limite, note, puis lit.
create function public.mcp_call(p_token text, p_tool text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  select * into c from public.mcp_session(p_token);
  if not found then raise exception 'unauthorized' using errcode = '28000'; end if;
  if not p_tool = any(c.tools) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Verrouille la connexion : des appels simultanés sont comptés l'un après l'autre
  update public.mcp_connections set last_used_at = now() where id = c.connection_id;
  if (select count(*) from public.mcp_calls x where x.connection_id = c.connection_id and x.at > now() - interval '1 minute') >= 30
    or (select count(*) from public.mcp_calls x where x.tenant_id = c.tenant_id and x.at > now() - interval '1 day') >= 1000 then
    raise exception 'rate' using errcode = '54000';
  end if;
  delete from public.mcp_calls where tenant_id = c.tenant_id and at < now() - interval '12 months';
  insert into public.mcp_calls(tenant_id, connection_id, user_id, client, tool) values (c.tenant_id, c.connection_id, c.user_id, c.client, p_tool);
  return case p_tool
    when 'overview' then public.mcp_overview(c.tenant_id, least(greatest(coalesce((p_args->>'months')::int, 6), 1), 24))
    when 'search_subscribers' then public.mcp_subscribers(c.tenant_id, p_args)
    when 'get_subscriber' then public.mcp_subscriber(c.tenant_id, (p_args->>'id')::uuid)
    when 'list_requests' then public.mcp_requests(c.tenant_id, p_args)
    when 'list_invoices' then public.mcp_invoices(c.tenant_id, p_args)
  end;
end;
$$;

revoke all on function
  public.mcp_cut(), public.mcp_approve(uuid, text, boolean, text, text), public.mcp_issue(uuid, text, text),
  public.mcp_redeem(text, text, text, text, text), public.mcp_refresh(text, text, text, text), public.mcp_session(text),
  public.mcp_overview(uuid, integer), public.mcp_person(public.subscribers), public.mcp_subscribers(uuid, jsonb), public.mcp_subscriber(uuid, uuid),
  public.mcp_requests(uuid, jsonb), public.mcp_invoices(uuid, jsonb), public.mcp_call(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.mcp_approve(uuid, text, boolean, text, text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on public.mcp_tokens from service_role';
    execute 'revoke all on function public.mcp_issue(uuid, text, text), public.mcp_overview(uuid, integer), public.mcp_person(public.subscribers), public.mcp_subscribers(uuid, jsonb), public.mcp_subscriber(uuid, uuid), public.mcp_requests(uuid, jsonb), public.mcp_invoices(uuid, jsonb) from service_role';
    execute 'grant execute on function public.mcp_redeem(text, text, text, text, text), public.mcp_refresh(text, text, text, text), public.mcp_session(text), public.mcp_call(text, text, jsonb) to service_role';
  end if;
end $$;
