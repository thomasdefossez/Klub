-- Options payantes de Klubo : le catalogue de l'éditeur, les options de chaque média, et ce que Klubo lui facture.
-- Règles : seul le propriétaire du média active ou arrête une option ; un média ne peut rien écrire directement ;
-- rien n'est vendable tant que la fonctionnalité n'existe pas (available) et que l'éditeur n'a pas fixé un prix.

create function public.paris_today()
returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Europe/Paris')::date $$;

create function public.next_month_start()
returns date language sql stable set search_path = '' as $$ select (date_trunc('month', public.paris_today()) + interval '1 month')::date $$;

-- Catalogue. mode : incl = comprise pour tous, paid = payante, off = cachée. billing : par mois, ou en une fois (prestation).
-- Un nouveau prix attend le 1er du mois suivant dès qu'un média paie déjà l'option (next_price_cents, next_from).
create table public.klubo_options (
  key text primary key check (key ~ '^[a-z]{2,20}$'),
  position smallint not null,
  billing text not null default 'month' check (billing in ('month', 'once')),
  mode text not null default 'off' check (mode in ('incl', 'paid', 'off')),
  available boolean not null default false,
  price_cents integer check (price_cents between 100 and 1000000),
  next_price_cents integer check (next_price_cents between 100 and 1000000),
  next_from date,
  updated_at timestamptz not null default now(),
  check ((next_price_cents is null) = (next_from is null))
);
insert into public.klubo_options(key, position, billing, available) values
  ('institutions', 1, 'month', false),
  ('segments', 2, 'month', false),
  ('assistant', 3, 'month', false),
  ('onboarding', 4, 'once', true);

-- Options d'un média. on = payée, gift = offerte par l'éditeur. ends_on = premier jour sans l'option.
create table public.tenant_options (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  option_key text not null references public.klubo_options(key),
  state text not null check (state in ('on', 'gift')),
  activated_on date not null default public.paris_today(),
  ends_on date,
  primary key (tenant_id, option_key)
);

-- Moyen de paiement du média chez Klubo (compte Stripe de la plateforme). Écrit par le serveur seulement.
create table public.klubo_billing (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  customer_id text not null unique check (customer_id ~ '^cus_[A-Za-z0-9]+$'),
  method_label text check (char_length(method_label) <= 60),
  livemode boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Une facture par média et par mois : c'est la garantie de ne jamais prélever deux fois.
-- draft = calculée, pas encore chez Stripe ; no_method = moyen de paiement manquant.
create table public.klubo_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  active_count integer not null check (active_count >= 0),
  lines jsonb not null,
  total_cents integer not null check (total_cents > 0),
  status text not null default 'draft' check (status in ('draft', 'open', 'paid', 'no_method', 'void')),
  livemode boolean not null default false,
  stripe_invoice_id text unique,
  hosted_url text,
  claimed_at timestamptz, -- envoi en cours : deux passages simultanés n'envoient pas la même facture
  created_at timestamptz not null default now(),
  unique (tenant_id, month)
);

-- Montants figés au moment de l'activation (reste du mois, ou prestation), repris par la facture du mois suivant.
create table public.klubo_charges (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  option_key text not null references public.klubo_options(key),
  kind text not null check (kind in ('prorata', 'once')),
  month date not null check (extract(day from month) = 1),
  amount_cents integer not null check (amount_cents > 0),
  invoice_id uuid references public.klubo_invoices(id) on delete set null,
  created_at timestamptz not null default now()
);
create index klubo_charges_open_idx on public.klubo_charges(tenant_id) where invoice_id is null;

alter table public.klubo_options enable row level security;
alter table public.tenant_options enable row level security;
alter table public.klubo_billing enable row level security;
alter table public.klubo_invoices enable row level security;
alter table public.klubo_charges enable row level security;
revoke all on public.klubo_options, public.tenant_options, public.klubo_billing, public.klubo_invoices, public.klubo_charges from public, anon, authenticated;
grant select on public.tenant_options, public.klubo_charges to authenticated;
grant select (tenant_id, method_label, livemode) on public.klubo_billing to authenticated;
grant select (id, tenant_id, month, total_cents, status, livemode, hosted_url) on public.klubo_invoices to authenticated;
create policy tenant_options_select on public.tenant_options for select to authenticated using (public.is_member(tenant_id));
create policy klubo_charges_select on public.klubo_charges for select to authenticated using (public.is_member(tenant_id));
create policy klubo_billing_select on public.klubo_billing for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy klubo_invoices_select on public.klubo_invoices for select to authenticated using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

-- Prix en vigueur aujourd'hui
create function public.option_price(o public.klubo_options)
returns integer language sql stable set search_path = '' as $$
  select case when o.next_from <= public.paris_today() then o.next_price_cents else o.price_cents end;
$$;

-- Catalogue vu par un média connecté
create function public.option_catalog()
returns table (key text, billing text, mode text, available boolean, price_cents integer, next_price_cents integer)
language sql stable security definer set search_path = '' as $$
  select o.key, o.billing, o.mode, o.available, public.option_price(o),
    case when o.next_from > public.paris_today() then o.next_price_cents end
  from public.klubo_options o order by o.position;
$$;

-- L'option est-elle ouverte chez ce média ? Pour le serveur (clé de service), un membre du média ou l'éditeur.
create function public.has_option(p_tenant uuid, p_option text)
returns boolean language sql stable security definer set search_path = '' as $$
  select ((select auth.uid()) is null or public.is_member(p_tenant) or public.is_platform_admin()) and exists (
    select 1 from public.klubo_options o where o.key = p_option and o.available and (
      (o.mode = 'incl' and exists (select 1 from public.tenants t where t.id = p_tenant))
      or exists (select 1 from public.tenant_options x
        where x.tenant_id = p_tenant and x.option_key = o.key and (x.ends_on is null or x.ends_on > public.paris_today()))));
$$;

-- Fige ce qui est dû à l'activation : le reste du mois (jour compris), ou la prestation entière.
create function public.charge_activation(p_tenant uuid, o public.klubo_options)
returns void language plpgsql security definer set search_path = '' as $$
declare
  today date := public.paris_today();
  first_day date := date_trunc('month', today)::date;
  days integer := public.next_month_start() - first_day;
  amount integer := public.option_price(o);
begin
  if o.billing = 'month' then amount := round(amount::numeric * (public.next_month_start() - today) / days); end if;
  if amount > 0 then
    insert into public.klubo_charges(tenant_id, option_key, kind, month, amount_cents)
    values (p_tenant, o.key, case o.billing when 'month' then 'prorata' else 'once' end, first_day, amount);
  end if;
end;
$$;

-- p_price : le prix affiché au moment de confirmer. S'il a changé entre-temps, on refuse au lieu de facturer autre chose.
create function public.option_activate(p_tenant uuid, p_option text, p_price integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.klubo_options;
  cur public.tenant_options;
begin
  if not public.has_role(p_tenant, array['owner']::public.member_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Verrou sur le média : deux clics simultanés ne créent qu'une activation
  perform 1 from public.tenants where id = p_tenant and suspended_at is null for update;
  if not found then raise exception 'suspended' using errcode = 'P0001'; end if;
  select * into o from public.klubo_options where key = p_option for share;
  if o.key is null or o.mode <> 'paid' or not o.available or public.option_price(o) is null then
    raise exception 'not for sale' using errcode = 'P0001';
  end if;
  if public.option_price(o) is distinct from p_price then raise exception 'price changed' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.klubo_billing b where b.tenant_id = p_tenant and b.method_label is not null) then
    raise exception 'no payment method' using errcode = 'P0001';
  end if;
  select * into cur from public.tenant_options where tenant_id = p_tenant and option_key = p_option;
  if cur.tenant_id is not null and (cur.ends_on is null or cur.ends_on > public.paris_today()) then return; end if;
  insert into public.tenant_options(tenant_id, option_key, state) values (p_tenant, p_option, 'on')
  on conflict (tenant_id, option_key) do update set state = 'on', activated_on = public.paris_today(), ends_on = null;
  perform public.charge_activation(p_tenant, o);
  perform public.log_action(p_tenant, 'option.activate', p_option);
end;
$$;

-- Arrêt à la fin du mois déjà dû, annulable jusque-là. Une option offerte ou une prestation ne s'arrête pas ici.
create function public.option_set_ending(p_tenant uuid, p_option text, p_ending boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(p_tenant, array['owner']::public.member_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.tenant_options x set ends_on = case when p_ending then public.next_month_start() end
  from public.klubo_options o
  where x.tenant_id = p_tenant and x.option_key = p_option and x.state = 'on' and o.key = x.option_key and o.billing = 'month'
    and (x.ends_on is null) = p_ending and (x.ends_on is null or x.ends_on > public.paris_today());
  if found then perform public.log_action(p_tenant, case when p_ending then 'option.stop' else 'option.keep' end, p_option); end if;
end;
$$;

-- ---------- Éditeur ----------
create function public.admin_options()
returns table (key text, billing text, mode text, available boolean, price_cents integer, next_price_cents integer, sold bigint, ending bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select c.key, c.billing, c.mode, c.available, c.price_cents, c.next_price_cents,
      count(x.tenant_id) filter (where x.ends_on is null), count(x.tenant_id) filter (where x.ends_on > public.paris_today())
    from public.option_catalog() with ordinality c(key, billing, mode, available, price_cents, next_price_cents, n)
    left join public.tenant_options x on x.option_key = c.key and x.state = 'on'
    group by c.key, c.billing, c.mode, c.available, c.price_cents, c.next_price_cents, c.n order by c.n;
end;
$$;

create function public.admin_save_option(p_option text, p_mode text, p_price integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.klubo_options;
  cur integer;
  waits boolean;
begin
  perform public.assert_platform_admin();
  select * into o from public.klubo_options where key = p_option for update;
  if o.key is null then raise exception 'unknown option' using errcode = 'P0002'; end if;
  if p_mode = 'paid' and p_price is null then raise exception 'price required' using errcode = 'P0001'; end if;
  cur := public.option_price(o);
  -- Un média paie déjà ? Le nouveau prix attend le mois prochain.
  waits := o.billing = 'month' and cur is not null and p_price is distinct from cur and exists (
    select 1 from public.tenant_options x where x.option_key = p_option and x.state = 'on' and (x.ends_on is null or x.ends_on > public.paris_today()));
  update public.klubo_options set mode = p_mode,
    price_cents = case when waits then cur else coalesce(p_price, cur) end,
    next_price_cents = case when waits and p_price is not null then p_price end,
    next_from = case when waits and p_price is not null then public.next_month_start() end,
    updated_at = now()
  where key = p_option;
  -- Une option comprise qui devient payante reste offerte aux médias qui l'avaient déjà
  if o.mode = 'incl' and p_mode = 'paid' and o.available then
    insert into public.tenant_options(tenant_id, option_key, state) select t.id, p_option, 'gift' from public.tenants t
    on conflict (tenant_id, option_key) do update set state = 'gift', ends_on = null;
  end if;
  perform public.log_editor(null, 'editor.option', concat_ws(' / ', p_option, p_mode, p_price));
end;
$$;

create function public.admin_client_options(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return jsonb_build_object(
    'method', (select b.method_label from public.klubo_billing b where b.tenant_id = p_tenant),
    'options', coalesce((select jsonb_object_agg(x.option_key, case when x.ends_on is not null then 'stop' else x.state end)
      from public.tenant_options x where x.tenant_id = p_tenant and (x.ends_on is null or x.ends_on > public.paris_today())), '{}'::jsonb),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('key', c.option_key, 'kind', c.kind, 'cents', c.amount_cents) order by c.created_at)
      from public.klubo_charges c where c.tenant_id = p_tenant and c.invoice_id is null), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'month', i.month, 'cents', i.total_cents, 'status', i.status, 'test', not i.livemode) order by i.month desc)
      from public.klubo_invoices i where i.tenant_id = p_tenant), '[]'::jsonb));
end;
$$;

-- L'éditeur règle l'option d'un média : no = retirée tout de suite, on = payée, gift = offerte, stop = jusqu'à la fin du mois.
create function public.admin_set_option(p_tenant uuid, p_option text, p_state text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.klubo_options;
  cur public.tenant_options;
begin
  perform public.assert_platform_admin();
  perform 1 from public.tenants where id = p_tenant for update;
  if not found then raise exception 'unknown client' using errcode = 'P0002'; end if;
  select * into o from public.klubo_options where key = p_option for share;
  if o.key is null or not o.available or o.mode <> 'paid' then raise exception 'not for sale' using errcode = 'P0001'; end if;
  select * into cur from public.tenant_options where tenant_id = p_tenant and option_key = p_option
    and (ends_on is null or ends_on > public.paris_today());
  if p_state = 'on' then
    insert into public.tenant_options(tenant_id, option_key, state) values (p_tenant, p_option, 'on')
    on conflict (tenant_id, option_key) do update set state = 'on', ends_on = null,
      activated_on = case when cur.state = 'on' then public.tenant_options.activated_on else public.paris_today() end;
    if cur.state is distinct from 'on' then perform public.charge_activation(p_tenant, o); end if;
  elsif p_state in ('gift', 'no') then
    if p_state = 'gift' then
      insert into public.tenant_options(tenant_id, option_key, state) values (p_tenant, p_option, 'gift')
      on conflict (tenant_id, option_key) do update set state = 'gift', ends_on = null;
    else
      delete from public.tenant_options where tenant_id = p_tenant and option_key = p_option;
    end if;
    -- Offerte ou retirée : ce qui n'est pas encore facturé est abandonné
    delete from public.klubo_charges where tenant_id = p_tenant and option_key = p_option and invoice_id is null;
  elsif p_state = 'stop' and cur.state = 'on' and o.billing = 'month' then
    update public.tenant_options set ends_on = public.next_month_start() where tenant_id = p_tenant and option_key = p_option;
  else
    raise exception 'invalid state' using errcode = 'P0001';
  end if;
  perform public.log_editor(p_tenant, 'option.' || p_state, p_option);
end;
$$;

-- ---------- Facturation (serveur seulement) ----------
-- Prépare la facture d'un mois : enregistre les lignes et rattache les montants figés, d'un seul bloc.
create function public.billing_prepare(p_tenant uuid, p_month date, p_active integer, p_lines jsonb, p_total integer, p_charges uuid[], p_livemode boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare inv uuid;
begin
  insert into public.klubo_invoices(tenant_id, month, active_count, lines, total_cents, livemode)
  values (p_tenant, p_month, p_active, p_lines, p_total, p_livemode)
  on conflict (tenant_id, month) do nothing returning id into inv;
  if inv is null then return null; end if;
  update public.klubo_charges set invoice_id = inv where tenant_id = p_tenant and id = any(p_charges) and invoice_id is null;
  if (select count(*) from public.klubo_charges where invoice_id = inv) <> cardinality(p_charges) then
    raise exception 'charges changed' using errcode = '40001';
  end if;
  return inv;
end;
$$;

revoke all on function
  public.paris_today(), public.next_month_start(), public.option_price(public.klubo_options), public.option_catalog(), public.has_option(uuid, text),
  public.charge_activation(uuid, public.klubo_options), public.option_activate(uuid, text, integer), public.option_set_ending(uuid, text, boolean),
  public.admin_options(), public.admin_save_option(text, text, integer), public.admin_client_options(uuid), public.admin_set_option(uuid, text, text),
  public.billing_prepare(uuid, date, integer, jsonb, integer, uuid[], boolean)
  from public, anon, authenticated;
grant execute on function
  public.option_catalog(), public.has_option(uuid, text), public.option_activate(uuid, text, integer), public.option_set_ending(uuid, text, boolean),
  public.admin_options(), public.admin_save_option(text, text, integer), public.admin_client_options(uuid), public.admin_set_option(uuid, text, text)
  to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on public.klubo_options, public.tenant_options, public.klubo_billing, public.klubo_invoices, public.klubo_charges to service_role';
    execute 'grant execute on function public.current_pricing(), public.paris_today(), public.option_catalog(), public.has_option(uuid, text), public.billing_prepare(uuid, date, integer, jsonb, integer, uuid[], boolean) to service_role';
  end if;
end $$;
