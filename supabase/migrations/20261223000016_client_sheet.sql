-- Fiche client de l'espace éditeur : appels API, options activées et équipe du client.

-- Un compteur par client, par jour et par type d'appel. Ni adresse IP, ni e-mail, ni lecteur : seulement un nombre.
create table public.api_usage (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  endpoint text not null check (endpoint in ('access', 'config', 'me', 'code', 'verify')),
  calls integer not null default 0 check (calls >= 0),
  last_at timestamptz not null default now(),
  primary key (tenant_id, day, endpoint)
);
alter table public.api_usage enable row level security;
revoke all on public.api_usage from public, anon, authenticated;

-- Appelée par le serveur de Klubo uniquement (clé de service), après la réponse à l'appel.
create function public.count_api_call(p_tenant uuid, p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  insert into public.api_usage(tenant_id, endpoint, calls) values (p_tenant, p_endpoint, 1)
  on conflict (tenant_id, day, endpoint) do update set calls = public.api_usage.calls + 1, last_at = now();
$$;
revoke all on function public.count_api_call(uuid, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.count_api_call(uuid, text) to service_role';
  end if;
end $$;

-- Détail d'un client pour l'éditeur. L'équipe = les personnes qui ont un compte Klubo chez ce client, jamais ses abonnés.
create function public.admin_client_detail(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return jsonb_build_object(
    'domain', (select case when d.verified and d.dns_ok then 'on' else 'pending' end from public.custom_domains d where d.tenant_id = p_tenant),
    'paywall', exists (select 1 from public.paywall_keys k where k.tenant_id = p_tenant and k.secret_hash is not null),
    'reminders', coalesce((select t.reminders_enabled from public.tenants t where t.id = p_tenant), false),
    'logo', exists (select 1 from public.brand_settings b where b.tenant_id = p_tenant and b.logo_path is not null),
    'offers', coalesce((select jsonb_agg(o.kind) from public.offers o where o.tenant_id = p_tenant and o.active), '[]'::jsonb),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.first_name, 'email', p.email, 'role', m.role) order by m.role, m.created_at)
      from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = p_tenant), '[]'::jsonb),
    'api', coalesce((
      select jsonb_object_agg(u.endpoint, u.calls) from (
        select a.endpoint, sum(a.calls) as calls from public.api_usage a
        where a.tenant_id = p_tenant and a.day > (now() at time zone 'utc')::date - 30 group by a.endpoint) u), '{}'::jsonb),
    'api_last', (select max(a.last_at) from public.api_usage a where a.tenant_id = p_tenant)
  );
end;
$$;
revoke all on function public.admin_client_detail(uuid) from public, anon, authenticated;
grant execute on function public.admin_client_detail(uuid) to authenticated;
