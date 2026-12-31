-- Pass commun : un lecteur, plusieurs médias indépendants. Chaque média donne son accord, Klubo calcule la part de chacun.
--
-- EN PRÉPARATION. Rien n'est vendu, encaissé ni reversé ici : les montants sont des calculs. Un pass n'a que deux états,
-- « draft » et « test », et ne s'ouvre qu'aux lecteurs d'essai ajoutés par l'éditeur. Le vendre demandera une autre
-- migration, après l'avis d'un juriste : aucun bouton ni réglage ne peut l'ouvrir par erreur.
--
-- Étanchéité : aucune table n'est lisible directement. Un média ne reçoit que ses propres chiffres, le nom des médias
-- d'accord, et l'e-mail des seuls lecteurs qui ont choisi de le lui donner. Le même lecteur porte un numéro différent
-- chez chaque média (pass_access.id) : deux médias ne peuvent pas rapprocher leurs lecteurs.

create table public.media_passes (
  id uuid primary key default gen_random_uuid(), -- sert de lien pour les lecteurs d'essai
  name text not null check (char_length(name) between 2 and 60),
  price_cents integer not null check (price_cents between 100 and 100000), -- TTC, par mois et par lecteur
  commission_bps integer not null check (commission_bps between 0 and 5000), -- part de Klubo, sur le hors taxes
  equal_percent integer not null check (equal_percent between 0 and 100), -- part du prix partagée à égalité ; le reste suit la lecture
  terms_version integer not null default 1, -- prix, commission ou partage changés : chaque média doit redonner son accord
  state text not null default 'draft' check (state in ('draft', 'test')),
  created_at timestamptz not null default now()
);

create table public.pass_members (
  pass_id uuid not null references public.media_passes(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  state text not null default 'invited' check (state in ('invited', 'accepted', 'declined')),
  accepted_version integer,
  accepted_at timestamptz,
  site_url text check (site_url ~ '^https://[^\s/?#@]+(/[^\s#]*)?$' and char_length(site_url) <= 300),
  joined_on date,
  ends_on date, -- premier jour sans lui, toujours un 1er du mois
  invited_at timestamptz not null default now(),
  primary key (pass_id, tenant_id),
  check (state <> 'accepted' or (accepted_version is not null and site_url is not null and joined_on is not null))
);
create index pass_members_tenant on public.pass_members(tenant_id);

create table public.pass_readers (
  id uuid primary key default gen_random_uuid(),
  pass_id uuid not null references public.media_passes(id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) <= 120 and email ~ '^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,24}$'),
  added_on date not null default public.paris_today(),
  unique (pass_id, email),
  unique (pass_id, id)
);

-- Un lecteur chez un média. L'identifiant est le seul que ce média voit.
create table public.pass_access (
  id uuid primary key default gen_random_uuid(),
  pass_id uuid not null,
  reader_id uuid not null,
  tenant_id uuid not null,
  shared_at timestamptz, -- le lecteur donne son e-mail à ce média ; vide : non
  ticket_hash text check (ticket_hash ~ '^[0-9a-f]{64}$'), -- passage de la page du pass au site du média, une seule fois
  ticket_until timestamptz,
  unique (reader_id, tenant_id),
  foreign key (pass_id, reader_id) references public.pass_readers(pass_id, id) on delete cascade,
  foreign key (pass_id, tenant_id) references public.pass_members(pass_id, tenant_id) on delete cascade
);
create index pass_access_member on public.pass_access(pass_id, tenant_id);
create unique index pass_access_ticket on public.pass_access(ticket_hash) where ticket_hash is not null;

-- Jours où un lecteur a ouvert au moins un article chez un média. Ni l'article, ni l'heure.
create table public.pass_reads (
  access_id uuid not null references public.pass_access(id) on delete cascade,
  day date not null,
  primary key (access_id, day)
);

-- Mois arrêtés : les chiffres ne bougent plus, même si le prix, les médias ou les lecteurs changent ensuite.
create table public.pass_closings (
  pass_id uuid not null references public.media_passes(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  members integer not null, pass_readers integer not null, readers integer not null, days integer not null,
  gross_cents bigint not null, vat_cents bigint not null, commission_cents bigint not null, due_cents bigint not null,
  primary key (pass_id, month, tenant_id)
);
create index pass_closings_tenant on public.pass_closings(tenant_id);

create table public.pass_codes (
  id bigint generated always as identity primary key,
  pass_id uuid not null references public.media_passes(id) on delete cascade,
  email_hash text not null,
  code_hash text, -- vide : adresse inconnue, gardée pour la limite d'envois
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);
create index pass_codes_recent on public.pass_codes(pass_id, email_hash, created_at desc);

do $$ declare t text; begin
  foreach t in array array['media_passes', 'pass_members', 'pass_readers', 'pass_access', 'pass_reads', 'pass_closings', 'pass_codes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ===== Calcul des parts =====
-- Lecteur par lecteur : son prix va aux médias qu'IL a lus, pas aux plus gros. Une part fixe est d'abord partagée à égalité ;
-- le reste suit ses jours de lecture (un jour compte une fois, quel que soit le nombre d'articles). S'il n'a rien lu : à égalité.
-- Nombres entiers seulement : la somme des parts d'un lecteur est toujours exactement son prix. Les centimes restants vont aux
-- plus grands restes ; à égalité, un tirage fixe par lecteur et par mois évite que le même média les gagne toujours.
create function public.pass_month(p_pass uuid, p_month date)
returns table (tenant_id uuid, members integer, pass_readers integer, readers integer, days integer, gross_cents bigint, vat_cents bigint, commission_cents bigint, due_cents bigint)
language sql stable security definer set search_path = '' as $$
  with span as (select date_trunc('month', p_month)::date as s, (date_trunc('month', p_month) + interval '1 month')::date as e),
  p as (select * from public.media_passes where id = p_pass),
  m as (
    select x.tenant_id, count(*) over () as n from public.pass_members x, p, span
    where x.pass_id = p.id and x.state = 'accepted' and x.accepted_version = p.terms_version and x.joined_on < span.e and (x.ends_on is null or x.ends_on > span.s)),
  r as (select x.id, count(*) over () as n from public.pass_readers x, span where x.pass_id = p_pass and x.added_on < span.e),
  d as (
    select a.reader_id, a.tenant_id, count(*) as days from public.pass_access a join public.pass_reads v on v.access_id = a.id, span
    where a.pass_id = p_pass and v.day >= span.s and v.day < span.e group by 1, 2),
  w as (
    select r.id as reader, r.n as all_readers, m.tenant_id, m.n, coalesce(d.days, 0) as days, sum(coalesce(d.days, 0)) over (partition by r.id)::bigint as total
    from r cross join m left join d on d.reader_id = r.id and d.tenant_id = m.tenant_id),
  f as ( -- part = num / den ; den est le même pour tous les médias d'un lecteur
    select w.*, p.price_cents as price,
      case when w.total = 0 then p.price_cents::bigint else p.price_cents::bigint * (p.equal_percent * w.total + (100 - p.equal_percent) * w.days * w.n) end as num,
      case when w.total = 0 then w.n else 100 * w.n * w.total end as den
    from w, p),
  c as (
    select f.*, f.num / f.den + (row_number() over (partition by f.reader order by f.num % f.den desc, md5(f.reader::text || f.tenant_id::text || p_month::text))
      <= f.price - sum(f.num / f.den) over (partition by f.reader))::integer as cents from f),
  g as (select c.tenant_id, max(c.n) as n, max(c.all_readers) as all_readers, count(*) filter (where c.days > 0) as readers, sum(c.days) as days, sum(c.cents)::bigint as gross from c group by 1),
  h as (select g.*, round(g.gross * 10000.0 / (10000 + coalesce(t.vat_bps, 2000)))::bigint as net from g join public.tenants t on t.id = g.tenant_id),
  k as (select h.*, round(h.net * p.commission_bps / 10000.0)::bigint as fee from h, p)
  select k.tenant_id, k.n::integer, k.all_readers::integer, k.readers::integer, k.days::integer, k.gross, k.gross - k.net, k.fee, k.net - k.fee from k;
$$;

-- Arrête les mois finis. Appelée chaque jour, et avant tout changement qui modifierait un mois passé.
create function public.pass_close(p_pass uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_month date; v_now date := date_trunc('month', public.paris_today())::date;
begin
  perform 1 from public.media_passes where id = p_pass for update; -- un seul à la fois
  for v_month in
    select generate_series(date_trunc('month', min(joined_on)), v_now - interval '1 month', interval '1 month')::date from public.pass_members where pass_id = p_pass
  loop
    if v_month >= v_now - interval '2 months' and not exists (select 1 from public.pass_closings where pass_id = p_pass and month = v_month) then
      insert into public.pass_closings select p_pass, v_month, x.* from public.pass_month(p_pass, v_month) x;
    end if;
  end loop;
end;
$$;

-- Chaque jour : mois finis arrêtés, puis jours de lecture effacés trois mois après leur mois, et vieux codes
create function public.pass_daily()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.pass_close(id) from public.media_passes;
  delete from public.pass_reads where day < date_trunc('month', public.paris_today()) - interval '3 months';
  delete from public.pass_codes where created_at < now() - interval '1 day';
  update public.pass_access set ticket_hash = null, ticket_until = null where ticket_until < now();
end;
$$;

-- Médias dont le pass ouvre les articles aujourd'hui : d'accord avec les règles en cours, et pas partis
create function public.pass_live(p_pass uuid)
returns setof public.pass_members language sql stable security definer set search_path = '' as $$
  select m.* from public.pass_members m join public.media_passes p on p.id = m.pass_id
  where p.id = p_pass and p.state = 'test' and m.state = 'accepted' and m.accepted_version = p.terms_version and (m.ends_on is null or m.ends_on > public.paris_today());
$$;

-- ===== Côté média =====
-- Pass proposés à ce média. Les autres médias n'apparaissent qu'une fois d'accord, par leur nom seulement.
create function public.pass_media(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_member(p_tenant), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'price_cents', p.price_cents, 'commission_bps', p.commission_bps, 'equal_percent', p.equal_percent, 'version', p.terms_version, 'testing', p.state = 'test',
      'state', case when m.state = 'accepted' and m.ends_on <= public.paris_today() then 'left' when m.state = 'accepted' and m.accepted_version <> p.terms_version then 'changed' else m.state end,
      'site_url', m.site_url, 'accepted_at', m.accepted_at, 'ends_on', m.ends_on,
      'others', (select coalesce(jsonb_agg(t.name order by lower(t.name)), '[]') from public.pass_members o join public.tenants t on t.id = o.tenant_id
        where o.pass_id = p.id and o.tenant_id <> p_tenant and o.state = 'accepted' and (o.ends_on is null or o.ends_on > public.paris_today()))
    ) order by p.created_at), '[]')
    from public.pass_members m join public.media_passes p on p.id = m.pass_id where m.tenant_id = p_tenant);
end;
$$;

-- Ses propres parts, mois par mois. Jamais celles des autres.
create function public.pass_media_shares(p_tenant uuid, p_pass uuid)
returns table (month date, closed boolean, members integer, pass_readers integer, readers integer, days integer, gross_cents bigint, vat_cents bigint, commission_cents bigint, due_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v_now date := date_trunc('month', public.paris_today())::date;
begin
  if not coalesce(public.is_member(p_tenant), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
    select v_now, false, x.members, x.pass_readers, x.readers, x.days, x.gross_cents, x.vat_cents, x.commission_cents, x.due_cents from public.pass_month(p_pass, v_now) x where x.tenant_id = p_tenant
    union all
    (select c.month, true, c.members, c.pass_readers, c.readers, c.days, c.gross_cents, c.vat_cents, c.commission_cents, c.due_cents from public.pass_closings c
      where c.pass_id = p_pass and c.tenant_id = p_tenant order by c.month desc limit 12);
end;
$$;

-- Lecteurs qui ont choisi de donner leur e-mail à CE média. Comme les adresses : réservé à ceux qui gèrent les abonnés.
create function public.pass_media_readers(p_tenant uuid, p_pass uuid)
returns table (email text, shared_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select r.email, a.shared_at from public.pass_access a join public.pass_readers r on r.id = a.reader_id
    where a.pass_id = p_pass and a.tenant_id = p_tenant and a.shared_at is not null and exists (select 1 from public.pass_live(p_pass) l where l.tenant_id = p_tenant)
    order by a.shared_at desc limit 500;
end;
$$;

-- L'accord engage le média : le propriétaire seulement, sur les règles qu'il a vues (p_version). Le journal garde lesquelles.
create function public.pass_answer(p_tenant uuid, p_pass uuid, p_version integer, p_accept boolean, p_site_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.media_passes; m public.pass_members;
begin
  if not coalesce(public.has_role(p_tenant, array['owner']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.pass_members where pass_id = p_pass and tenant_id = p_tenant;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.pass_close(p_pass);
  select * into p from public.media_passes where id = p_pass;
  select * into strict m from public.pass_members where pass_id = p_pass and tenant_id = p_tenant for update;
  if not p_accept then
    if m.state = 'accepted' then raise exception 'use leave' using errcode = '22023'; end if;
    update public.pass_members set state = 'declined' where pass_id = p_pass and tenant_id = p_tenant;
    perform public.log_action(p_tenant, 'pass.declined', p.name);
    return;
  end if;
  if p.terms_version <> p_version then raise exception 'changed' using errcode = '22023'; end if;
  if (select vat_bps from public.tenants where id = p_tenant) is null then raise exception 'vat' using errcode = '22023'; end if;
  if m.ends_on is not null then raise exception 'left' using errcode = '22023'; end if; -- sur le départ ou parti : c'est à Klubo de le réinviter
  begin
    update public.pass_members set state = 'accepted', accepted_version = p_version, accepted_at = now(), site_url = btrim(p_site_url),
      joined_on = case when m.state = 'accepted' then joined_on else public.paris_today() end
      where pass_id = p_pass and tenant_id = p_tenant;
  exception when check_violation then raise exception 'site' using errcode = '22023';
  end;
  perform public.log_action(p_tenant, 'pass.accepted', format('%s v%s, %s c TTC, Klubo %s bps, égalité %s %%', p.name, p.terms_version, p.price_cents, p.commission_bps, p.equal_percent));
end;
$$;

-- Départ à la fin du mois : le mois commencé est compté en entier
create function public.pass_leave(p_tenant uuid, p_pass uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.has_role(p_tenant, array['owner']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.pass_members set ends_on = public.next_month_start() where pass_id = p_pass and tenant_id = p_tenant and state = 'accepted' and ends_on is null;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.log_action(p_tenant, 'pass.left', p_pass::text);
end;
$$;

-- ===== Espace éditeur =====
create function public.admin_passes()
returns table (id uuid, name text, price_cents integer, commission_bps integer, equal_percent integer, state text, created_at timestamptz, accepted bigint, invited bigint, readers bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query select p.id, p.name, p.price_cents, p.commission_bps, p.equal_percent, p.state, p.created_at,
      (select count(*) from public.pass_members m where m.pass_id = p.id and m.state = 'accepted' and m.accepted_version = p.terms_version and (m.ends_on is null or m.ends_on > public.paris_today())),
      (select count(*) from public.pass_members m where m.pass_id = p.id and (m.state = 'invited' or (m.state = 'accepted' and m.accepted_version <> p.terms_version))),
      (select count(*) from public.pass_readers r where r.pass_id = p.id)
    from public.media_passes p order by p.created_at;
end;
$$;

create function public.admin_pass_members(p_pass uuid)
returns table (tenant_id uuid, name text, state text, site_url text, accepted_at timestamptz, ends_on date)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query select m.tenant_id, t.name,
      case when m.state = 'accepted' and m.ends_on <= public.paris_today() then 'left' when m.state = 'accepted' and m.accepted_version <> p.terms_version then 'changed' else m.state end,
      m.site_url, m.accepted_at, m.ends_on
    from public.pass_members m join public.media_passes p on p.id = m.pass_id join public.tenants t on t.id = m.tenant_id where m.pass_id = p_pass order by lower(t.name);
end;
$$;

create function public.admin_pass_readers(p_pass uuid)
returns table (id uuid, email text, added_on date) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query select r.id, r.email, r.added_on from public.pass_readers r where r.pass_id = p_pass order by r.email;
end;
$$;

create function public.admin_pass_month(p_pass uuid, p_month date)
returns table (name text, closed boolean, pass_readers integer, readers integer, days integer, gross_cents bigint, vat_cents bigint, commission_cents bigint, due_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date;
begin
  perform public.assert_platform_admin();
  if v_month < date_trunc('month', public.paris_today()) then
    return query select t.name, true, c.pass_readers, c.readers, c.days, c.gross_cents, c.vat_cents, c.commission_cents, c.due_cents
      from public.pass_closings c join public.tenants t on t.id = c.tenant_id where c.pass_id = p_pass and c.month = v_month order by lower(t.name);
  else
    return query select t.name, false, x.pass_readers, x.readers, x.days, x.gross_cents, x.vat_cents, x.commission_cents, x.due_cents
      from public.pass_month(p_pass, v_month) x join public.tenants t on t.id = x.tenant_id order by lower(t.name);
  end if;
end;
$$;

-- Crée (p_id vide) ou modifie. Un nouveau prix, une nouvelle commission ou un nouveau partage suspend le pass chez chaque média jusqu'à son accord.
create function public.admin_pass_save(p_id uuid, p_name text, p_price integer, p_commission integer, p_equal integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.assert_platform_admin();
  if p_id is null then
    insert into public.media_passes(name, price_cents, commission_bps, equal_percent) values (btrim(p_name), p_price, p_commission, p_equal) returning id into v_id;
  else
    perform public.pass_close(p_id);
    update public.media_passes set name = btrim(p_name), price_cents = p_price, commission_bps = p_commission, equal_percent = p_equal,
      terms_version = terms_version + ((price_cents, commission_bps, equal_percent) is distinct from (p_price, p_commission, p_equal))::integer
      where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  perform public.log_editor(null, 'editor.pass', format('%s : %s c, %s bps, %s %%', btrim(p_name), p_price, p_commission, p_equal));
  return v_id;
end;
$$;

create function public.admin_pass_state(p_pass uuid, p_state text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  update public.media_passes set state = p_state where id = p_pass;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.log_editor(null, 'editor.pass_' || p_state, p_pass::text);
end;
$$;

create function public.admin_pass_delete(p_pass uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  delete from public.media_passes where id = p_pass and state = 'draft';
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.log_editor(null, 'editor.pass_delete', p_pass::text);
end;
$$;

-- Invite un média, ou le réinvite s'il a refusé ou s'il est parti
create function public.admin_pass_invite(p_pass uuid, p_tenant uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  perform public.pass_close(p_pass);
  insert into public.pass_members as m (pass_id, tenant_id) values (p_pass, p_tenant)
    on conflict (pass_id, tenant_id) do update set state = 'invited', invited_at = now(), accepted_version = null, accepted_at = null, joined_on = null, ends_on = null
      where m.state = 'declined' or m.ends_on <= public.paris_today();
  if found then perform public.log_editor(p_tenant, 'editor.pass_invite', p_pass::text); end if;
end;
$$;

-- Un média d'accord garde le mois commencé ; une invitation sans réponse disparaît
create function public.admin_pass_remove_member(p_pass uuid, p_tenant uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  delete from public.pass_members where pass_id = p_pass and tenant_id = p_tenant and state <> 'accepted';
  update public.pass_members set ends_on = public.next_month_start() where pass_id = p_pass and tenant_id = p_tenant and ends_on is null;
  perform public.log_editor(p_tenant, 'editor.pass_remove', p_pass::text);
end;
$$;

create function public.admin_pass_reader(p_pass uuid, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  perform 1 from public.media_passes where id = p_pass for update;
  if (select count(*) from public.pass_readers where pass_id = p_pass) >= 50 then raise exception 'too many' using errcode = 'P0001'; end if;
  insert into public.pass_readers(pass_id, email) values (p_pass, lower(btrim(p_email))) on conflict do nothing;
  perform public.log_editor(null, 'editor.pass_reader', p_pass::text);
end;
$$;

create function public.admin_pass_remove_reader(p_reader uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  perform public.pass_close(pass_id) from public.pass_readers where id = p_reader;
  delete from public.pass_readers where id = p_reader;
end;
$$;

-- ===== Côté lecteur : appelé par le serveur seulement =====
create function public.pass_email_hash(p_pass uuid, p_email text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_pass::text || ':' || lower(p_email), 'UTF8')), 'hex');
$$;

-- « yes » : code à envoyer ; « no » : adresse inconnue, à ne pas dire ; « busy » : cinq codes demandés depuis une heure ; vide : pass fermé
create function public.pass_code_new(p_pass uuid, p_email text, p_code_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_hash text := public.pass_email_hash(p_pass, p_email); v_known boolean;
begin
  if not exists (select 1 from public.media_passes where id = p_pass and state = 'test') then return null; end if;
  if (select count(*) from public.pass_codes where pass_id = p_pass and email_hash = v_hash and created_at > now() - interval '1 hour') >= 5 then return 'busy'; end if;
  v_known := exists (select 1 from public.pass_readers where pass_id = p_pass and email = lower(p_email));
  insert into public.pass_codes(pass_id, email_hash, code_hash) values (p_pass, v_hash, case when v_known then p_code_hash end);
  return case when v_known then 'yes' else 'no' end;
end;
$$;

-- Dernier code seulement, dix minutes, cinq essais, une seule fois. La ligne est verrouillée : des essais simultanés comptent tous.
create function public.pass_code_spend(p_pass uuid, p_email text, p_code_hash text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.pass_codes;
begin
  select * into c from public.pass_codes where pass_id = p_pass and email_hash = public.pass_email_hash(p_pass, p_email) order by id desc limit 1 for update;
  if c.id is null or c.attempts >= 5 or c.created_at < now() - interval '10 minutes' then return null; end if;
  if c.code_hash is distinct from p_code_hash or p_code_hash is null then
    update public.pass_codes set attempts = attempts + 1 where id = c.id;
    return null;
  end if;
  update public.pass_codes set attempts = 5, code_hash = null where id = c.id;
  return (select r.id from public.pass_readers r join public.media_passes p on p.id = r.pass_id where p.id = p_pass and p.state = 'test' and r.email = lower(p_email));
end;
$$;

create function public.pass_reader_view(p_pass uuid, p_reader uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email', r.email, 'media', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'shared', a.shared_at is not null) order by lower(t.name)), '[]')
      from public.pass_live(p_pass) m join public.tenants t on t.id = m.tenant_id left join public.pass_access a on a.reader_id = r.id and a.tenant_id = m.tenant_id))
    from public.pass_readers r join public.media_passes p on p.id = r.pass_id where r.id = p_reader and p.id = p_pass and p.state = 'test';
$$;

-- Billet pour passer sur le site d'un média sans y taper son e-mail. Renvoie l'adresse du site.
create function public.pass_ticket(p_pass uuid, p_reader uuid, p_tenant uuid, p_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_url text;
begin
  select site_url into v_url from public.pass_live(p_pass) where tenant_id = p_tenant;
  if v_url is null or not exists (select 1 from public.pass_readers where id = p_reader and pass_id = p_pass) then return null; end if;
  insert into public.pass_access(pass_id, reader_id, tenant_id, ticket_hash, ticket_until) values (p_pass, p_reader, p_tenant, p_hash, now() + interval '2 minutes')
    on conflict (reader_id, tenant_id) do update set ticket_hash = excluded.ticket_hash, ticket_until = excluded.ticket_until;
  return v_url;
end;
$$;

-- Échangé par le site du média qui l'a reçu, une seule fois
create function public.pass_ticket_use(p_tenant uuid, p_hash text)
returns uuid language sql security definer set search_path = '' as $$
  update public.pass_access a set ticket_hash = null, ticket_until = null
    where a.ticket_hash = p_hash and a.tenant_id = p_tenant and a.ticket_until > now() and exists (select 1 from public.pass_live(a.pass_id) l where l.tenant_id = p_tenant)
    returning a.id;
$$;

-- Relu à chaque appel : média parti, règles changées ou lecteur retiré ferment l'accès tout de suite. Vide : inconnu chez ce média.
create function public.pass_check(p_tenant uuid, p_access uuid, p_read boolean default false)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_open boolean;
begin
  select exists (select 1 from public.pass_live(a.pass_id) l where l.tenant_id = p_tenant) into v_open from public.pass_access a where a.id = p_access and a.tenant_id = p_tenant;
  if v_open and p_read then insert into public.pass_reads(access_id, day) values (p_access, public.paris_today()) on conflict do nothing; end if;
  return v_open;
end;
$$;

create function public.pass_share(p_pass uuid, p_reader uuid, p_tenant uuid, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_on then
    insert into public.pass_access(pass_id, reader_id, tenant_id, shared_at)
      select p_pass, r.id, l.tenant_id, now() from public.pass_live(p_pass) l, public.pass_readers r where l.tenant_id = p_tenant and r.id = p_reader and r.pass_id = p_pass
      on conflict (reader_id, tenant_id) do update set shared_at = coalesce(public.pass_access.shared_at, now());
  else
    update public.pass_access set shared_at = null where reader_id = p_reader and tenant_id = p_tenant;
  end if;
end;
$$;

-- ===== Droits =====
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'pass\_%' or p.proname like 'admin\_pass%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.name like 'admin\_%' or f.name in ('pass_media', 'pass_media_shares', 'pass_media_readers', 'pass_answer', 'pass_leave') then
      execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.name in ('pass_code_new', 'pass_code_spend', 'pass_reader_view', 'pass_ticket', 'pass_ticket_use', 'pass_check', 'pass_share', 'pass_daily') and exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
do $$ begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then execute 'grant select on public.media_passes to service_role'; end if;
end $$;
