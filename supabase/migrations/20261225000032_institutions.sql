-- Accès institutions (option « institutions ») : une licence pour une université, une bibliothèque ou une entreprise.
-- Le lecteur est reconnu par la fin de son e-mail, vérifiée par un code. Le média voit des nombres, jamais les lecteurs :
-- l'e-mail n'est gardé que sous forme d'empreinte, pour compter une personne une seule fois.

create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  seats integer check (seats between 1 and 1000000), -- null : sans limite
  ends_on date not null, -- dernier jour d'accès
  cut_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create index institutions_tenant on public.institutions(tenant_id, ends_on);

create table public.institution_domains (
  tenant_id uuid not null,
  domain text not null check (char_length(domain) <= 120 and domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$'),
  institution_id uuid not null,
  primary key (tenant_id, domain), -- un domaine ne mène qu'à une seule licence chez un média
  unique (institution_id, domain),
  foreign key (institution_id, tenant_id) references public.institutions(id, tenant_id) on delete cascade
);

create table public.institution_readers (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  domain text not null,
  email_hash text not null,
  last_login_at timestamptz not null default now(),
  unique (tenant_id, email_hash),
  -- Retirer un domaine retire ses lecteurs
  foreign key (institution_id, domain) references public.institution_domains(institution_id, domain) on delete cascade
);
create index institution_readers_place on public.institution_readers(institution_id, domain);
create index institution_readers_login on public.institution_readers(last_login_at);

create table public.institution_reads (
  institution_id uuid not null references public.institutions(id) on delete cascade,
  day date not null,
  n integer not null default 0,
  primary key (institution_id, day)
);

-- Aucun accès direct : tout passe par les fonctions ci-dessous
alter table public.institutions enable row level security;
alter table public.institution_domains enable row level security;
alter table public.institution_readers enable row level security;
alter table public.institution_reads enable row level security;
revoke all on public.institutions, public.institution_domains, public.institution_readers, public.institution_reads from anon, authenticated;

create function public.institution_email_hash(p_tenant uuid, p_email text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_tenant::text || ':' || lower(p_email), 'UTF8')), 'hex');
$$;

-- Messageries ouvertes à tous : les accepter donnerait accès à n'importe qui
create function public.is_public_mail(p_domain text)
returns boolean language sql immutable set search_path = '' as $$
  select p_domain ~ '^((gmail|googlemail|icloud|me|mac|aol|msn|proton|protonmail|pm|tutanota|tuta|zoho|yandex|mail|email|inbox|fastmail|hey|gmx|web|orange|wanadoo|free|sfr|neuf|laposte|bbox|numericable|aliceadsl|cegetel|club-internet|libero|virgilio|alice|tiscali|tin|t-online|freenet|telefonica|terra|skynet|telenet|bluewin|yopmail|mailinator)\.[a-z]{2,8}|(outlook|hotmail|live|yahoo|ymail|rocketmail)(\.[a-z]{2,3}){1,2})$';
$$;

-- Droit de lire (tout membre) ou de modifier (pas les lecteurs seuls), et option ouverte
create function public.institution_guard(p_tenant uuid, p_edit boolean)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(case when p_edit then public.has_role(p_tenant, array['owner', 'admin', 'manager']::public.member_role[]) else public.is_member(p_tenant) end, false)
    or not public.has_option(p_tenant, 'institutions') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

create function public.institution_list(p_tenant uuid)
returns table (id uuid, name text, domains text[], seats integer, ends_on date, cut boolean, readers bigint, reads_30 bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.institution_guard(p_tenant, false);
  return query select i.id, i.name,
      array(select d.domain from public.institution_domains d where d.institution_id = i.id order by d.domain),
      i.seats, i.ends_on, i.cut_at is not null,
      (select count(*) from public.institution_readers r where r.institution_id = i.id),
      (select coalesce(sum(x.n), 0)::bigint from public.institution_reads x where x.institution_id = i.id and x.day > public.paris_today() - 30)
    from public.institutions i where i.tenant_id = p_tenant order by i.ends_on, i.name, i.id;
end;
$$;

-- Crée (p_id null) ou modifie une licence. Les messages d'erreur sont lus par l'application.
create function public.institution_save(p_tenant uuid, p_id uuid, p_name text, p_domains text[], p_seats integer, p_ends_on date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_domains text[] := array(select distinct lower(btrim(d)) from unnest(p_domains) d);
begin
  perform public.institution_guard(p_tenant, true);
  if cardinality(v_domains) not between 1 and 20 then raise exception 'domains' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_domains) d where public.is_public_mail(d)) then raise exception 'public domain' using errcode = '22023'; end if;
  if p_ends_on is null or p_ends_on > public.paris_today() + 3660 then raise exception 'date' using errcode = '22023'; end if;
  if p_id is null then
    if p_ends_on < public.paris_today() then raise exception 'date' using errcode = '22023'; end if;
    insert into public.institutions(tenant_id, name, seats, ends_on) values (p_tenant, btrim(p_name), p_seats, p_ends_on) returning id into v_id;
  else
    update public.institutions set name = btrim(p_name), seats = p_seats, ends_on = p_ends_on where id = p_id and tenant_id = p_tenant returning id into v_id;
    if v_id is null then raise exception 'not found' using errcode = 'P0002'; end if;
    delete from public.institution_domains where institution_id = v_id and domain <> all (v_domains);
  end if;
  begin
    insert into public.institution_domains(tenant_id, domain, institution_id) select p_tenant, d, v_id from unnest(v_domains) d
      where not exists (select 1 from public.institution_domains x where x.institution_id = v_id and x.domain = d);
  exception when unique_violation then raise exception 'domain taken' using errcode = '22023';
  end;
  perform public.log_action(p_tenant, case when p_id is null then 'institution.created' else 'institution.updated' end, v_id::text);
  return v_id;
end;
$$;

create function public.institution_set(p_tenant uuid, p_id uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.institution_guard(p_tenant, true);
  case p_action
    when 'cut' then update public.institutions set cut_at = coalesce(cut_at, now()) where id = p_id and tenant_id = p_tenant;
    when 'restore' then update public.institutions set cut_at = null where id = p_id and tenant_id = p_tenant;
    -- Une licence déjà finie repart d'aujourd'hui. Seulement dans les 60 derniers jours : un double clic n'offre pas deux ans.
    when 'extend' then update public.institutions set ends_on = (greatest(ends_on, public.paris_today()) + interval '1 year')::date
      where id = p_id and tenant_id = p_tenant and ends_on <= public.paris_today() + 60;
    -- Supprimer efface aussi les chiffres : il faut d'abord avoir coupé l'accès
    when 'delete' then delete from public.institutions where id = p_id and tenant_id = p_tenant and cut_at is not null;
    else raise exception 'invalid action' using errcode = '22023';
  end case;
  if found then perform public.log_action(p_tenant, 'institution.' || p_action, p_id::text); end if;
end;
$$;

-- ===== Côté lecteur : fonctions du serveur seulement =====

-- Licences qui ouvrent l'accès aujourd'hui
create function public.institution_live(p_tenant uuid)
returns setof public.institutions language sql stable security definer set search_path = '' as $$
  select i.* from public.institutions i
  where i.tenant_id = p_tenant and i.cut_at is null and i.ends_on >= public.paris_today() and public.has_option(p_tenant, 'institutions');
$$;

-- Le paywall propose-t-il « Lire avec mon établissement » ?
create function public.institution_offered(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.institution_live(p_tenant)); $$;

-- Faut-il envoyer un code à cet e-mail ? 'busy' : trop de codes demandés pour ce domaine depuis une heure.
-- Sans cette limite, n'importe qui pourrait faire écrire Klubo à toutes les adresses d'une université.
create function public.institution_code(p_tenant uuid, p_email text)
returns text language sql stable security definer set search_path = '' as $$
  select case when (select count(*) from public.reader_codes c where c.tenant_id = p_tenant and c.created_at > now() - interval '1 hour'
      and split_part(c.email, '@', 2) = d.domain) >= 500 then 'busy' else 'yes' end
  from public.institution_live(p_tenant) i join public.institution_domains d on d.institution_id = i.id
  where d.domain = split_part(lower(p_email), '@', 2);
$$;

-- E-mail vérifié : retrouve le lecteur ou lui donne une place. Aucune ligne : pas d'établissement. reader_id nul : complet.
create function public.institution_join(p_tenant uuid, p_email text)
returns table (reader_id uuid) language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := public.institution_email_hash(p_tenant, p_email);
  v_domain text := split_part(lower(p_email), '@', 2);
  v_inst public.institutions;
  v_reader uuid;
begin
  select i.* into v_inst from public.institution_live(p_tenant) i join public.institution_domains d on d.institution_id = i.id where d.domain = v_domain;
  if not found then return; end if;
  -- Une seule entrée à la fois par licence : deux lecteurs ne prennent pas la dernière place
  select * into v_inst from public.institutions where id = v_inst.id for update;
  if not found then return; end if;
  update public.institution_readers set last_login_at = now() where institution_id = v_inst.id and email_hash = v_hash returning id into v_reader;
  if v_reader is null and (v_inst.seats is null or (select count(*) from public.institution_readers r where r.institution_id = v_inst.id) < v_inst.seats) then
    insert into public.institution_readers(institution_id, tenant_id, domain, email_hash) values (v_inst.id, p_tenant, v_domain, v_hash) returning id into v_reader;
  end if;
  return query select v_reader;
end;
$$;

-- Relu à chaque article : couper, laisser finir ou arrêter l'option ferme l'accès tout de suite. p_read compte un article lu.
create function public.institution_access(p_tenant uuid, p_reader uuid, p_read boolean default false)
returns table (name text, open boolean) language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select i.id, i.name, exists (select 1 from public.institution_live(p_tenant) l where l.id = i.id) into v_id, name, open
    from public.institution_readers r join public.institutions i on i.id = r.institution_id where r.id = p_reader and r.tenant_id = p_tenant;
  if not found then return; end if;
  if open and p_read then
    insert into public.institution_reads as x (institution_id, day, n) values (v_id, public.paris_today(), 1) on conflict (institution_id, day) do update set n = x.n + 1;
  end if;
  return next;
end;
$$;

-- Chaque jour : libère la place des lecteurs sans connexion depuis 90 jours (une connexion en dure 30, aucun lecteur
-- actif n'est touché) et efface les chiffres de plus de 13 mois.
create function public.purge_institutions()
returns void language sql security definer set search_path = '' as $$
  delete from public.institution_readers where last_login_at < now() - interval '90 days';
  delete from public.institution_reads where day < public.paris_today() - 400;
$$;

-- Anonymiser un abonné efface aussi sa place dans une institution (même fonction qu'avant, une ligne en plus)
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
  delete from public.institution_readers where tenant_id = p_tenant and email_hash = public.institution_email_hash(p_tenant, mail);
  update public.payment_reminders set status = 'stopped', next_on = null, closed_at = now()
    where tenant_id = p_tenant and subscriber_id = p_subscriber and status = 'open';
  delete from public.subscriber_events where subscriber_id = p_subscriber;
  delete from public.subscriber_addresses where subscriber_id = p_subscriber;
  delete from public.assistant_conversations where subscriber_id = p_subscriber;
  delete from public.support_requests where subscriber_id = p_subscriber;
  delete from public.mailing_lines where subscriber_id = p_subscriber;
  delete from public.delivery_stops where subscriber_id = p_subscriber;

  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, p_actor, 'subscriber.anonymized', p_subscriber::text);
  return true;
end;
$$;

revoke all on function public.institution_email_hash(uuid, text), public.is_public_mail(text), public.institution_guard(uuid, boolean), public.institution_list(uuid),
  public.institution_save(uuid, uuid, text, text[], integer, date), public.institution_set(uuid, uuid, text), public.institution_live(uuid),
  public.institution_offered(uuid), public.institution_code(uuid, text), public.institution_join(uuid, text), public.institution_access(uuid, uuid, boolean),
  public.purge_institutions() from public, anon, authenticated;
grant execute on function public.institution_list(uuid), public.institution_save(uuid, uuid, text, text[], integer, date), public.institution_set(uuid, uuid, text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.institution_offered(uuid), public.institution_code(uuid, text), public.institution_join(uuid, text),
      public.institution_access(uuid, uuid, boolean), public.purge_institutions() to service_role';
  end if;
end $$;

-- L'option est construite : elle devient vendable dès que l'éditeur fixe son prix dans /fr/admin/options
update public.klubo_options set available = true where key = 'institutions';
