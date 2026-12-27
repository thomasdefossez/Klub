-- Envois papier : option payante « print ». Le média prépare l'envoi d'un numéro, Klubo dresse la liste des abonnés à servir,
-- la fige et la donne à l'imprimeur ou au routeur. L'abonné tient son adresse à jour, suspend ses envois, signale un numéro non reçu.
-- Cachée au départ, comme les autres options : l'éditeur fixe un prix, ou l'offre à un média.
update public.klubo_options set position = 6 where key = 'onboarding';
insert into public.klubo_options(key, position, billing, available) values ('print', 5, 'month', true);

-- La formule comprend-elle le papier ?
alter table public.offers add column print boolean not null default false;
grant insert (print), update (print) on public.offers to authenticated;

-- Nom sur l'enveloppe ; « returned » : un exemplaire est revenu, l'adresse attend une correction.
alter table public.subscriber_addresses add column recipient text check (char_length(recipient) between 1 and 80);
alter table public.subscriber_addresses drop constraint subscriber_addresses_reason_check;
alter table public.subscriber_addresses add constraint subscriber_addresses_reason_check
  check (reason in ('number', 'postcode', 'city', 'street', 'foreign', 'unavailable', 'manual', 'returned'));

-- Vacances : pas d'envoi entre ces deux dates comprises. Écrit par le serveur, à la demande de l'abonné.
alter table public.subscribers add column print_pause_from date, add column print_pause_until date;
alter table public.subscribers add constraint subscribers_print_pause_check
  check ((print_pause_from is null) = (print_pause_until is null) and print_pause_until >= print_pause_from);

create table public.mailings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  ship_on date not null,
  status text not null default 'draft' check (status in ('draft', 'ready')),
  copies integer check (copies > 0),  -- figés à la validation : restent justes quand les adresses sont effacées
  aside integer check (aside >= 0),
  created_at timestamptz not null default now(),
  check ((status = 'ready') = (copies is not null) and (copies is null) = (aside is null)),
  unique (id, tenant_id)
);
create index mailings_list_idx on public.mailings(tenant_id, ship_on desc);

-- Un exemplaire par abonné servi, avec l'adresse telle qu'elle a été donnée à l'imprimeur. Effacés après 12 mois.
create table public.mailing_lines (
  id uuid primary key default gen_random_uuid(),
  mailing_id uuid not null,
  tenant_id uuid not null,
  subscriber_id uuid not null,
  recipient text not null,
  line1 text not null,
  line2 text,
  postcode text not null,
  city text not null,
  country text not null,
  returned_at timestamptz,                         -- revenu à l'expéditeur
  reported_at timestamptz,                         -- « non reçu », signalé par l'abonné
  report_closed_at timestamptz,
  resent boolean,                                  -- issue du signalement : exemplaire renvoyé, ou classé sans renvoi
  unique (mailing_id, subscriber_id),
  check ((report_closed_at is null) = (resent is null) and (report_closed_at is null or reported_at is not null)),
  foreign key (mailing_id, tenant_id) references public.mailings(id, tenant_id) on delete cascade,
  foreign key (subscriber_id, tenant_id) references public.subscribers(id, tenant_id) on delete cascade
);
create index mailing_lines_subscriber_idx on public.mailing_lines(subscriber_id);
create index mailing_lines_reports_idx on public.mailing_lines(tenant_id, reported_at) where reported_at is not null and report_closed_at is null;
create trigger mailing_lines_refuse_anonymized before insert or update on public.mailing_lines
  for each row execute function public.refuse_anonymized();

alter table public.mailings enable row level security;
alter table public.mailing_lines enable row level security;
revoke all on public.mailings, public.mailing_lines from public, anon, authenticated;
grant select, delete, insert (tenant_id, title, ship_on) on public.mailings to authenticated;
grant select on public.mailing_lines to authenticated;
create policy mailings_read on public.mailings for select to authenticated
  using (public.is_member(tenant_id) and public.has_option(tenant_id, 'print'));
create policy mailings_insert on public.mailings for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]) and public.has_option(tenant_id, 'print'));
-- Un envoi validé est déjà chez l'imprimeur : seul un brouillon se supprime
create policy mailings_delete on public.mailings for delete to authenticated
  using (status = 'draft' and public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]) and public.has_option(tenant_id, 'print'));
-- Les droits sont vérifiés une fois par envoi, pas une fois par exemplaire
create policy mailing_lines_read on public.mailing_lines for select to authenticated
  using (mailing_id in (select m.id from public.mailings m));

-- Abonnés actifs dont la formule comprend le papier, avec la raison de ne pas les servir (vide = à servir).
create function public.mailing_candidates(p_mailing uuid)
returns table (subscriber_id uuid, email text, reason text, recipient text, line1 text, line2 text, postcode text, city text, country text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.email,
    case
      when s.cancel_at_period_end and (s.current_period_end at time zone 'Europe/Paris')::date < m.ship_on then 'ended'
      when p.status = 'failed' or exists (select 1 from public.payment_reminders r where r.subscriber_id = s.id and r.status = 'open') then 'unpaid'
      when m.ship_on between s.print_pause_from and s.print_pause_until then 'holiday'
      when a.subscriber_id is null or n.name is null then 'missing'
      when a.status in ('review', 'not_found') then 'address'
    end,
    n.name,
    case when a.status = 'ok' then coalesce(a.std_line1, a.line1) else a.line1 end,
    a.line2,
    case when a.status = 'ok' then coalesce(a.std_postcode, a.postcode) else a.postcode end,
    case when a.status = 'ok' then coalesce(a.std_city, a.city) else a.city end,
    a.country
  from public.mailings m
  join public.subscribers s on s.tenant_id = m.tenant_id and s.status = 'active' and s.anonymized_at is null
  join public.offers o on o.id = s.offer_id and o.print
  left join public.subscriber_addresses a on a.subscriber_id = s.id
  left join lateral (select x.status from public.payments x where x.subscriber_id = s.id order by x.paid_at desc limit 1) p on true
  cross join lateral (select coalesce(a.recipient, nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '')) as name) n
  where m.id = p_mailing and public.is_member(m.tenant_id) and public.has_option(m.tenant_id, 'print');
$$;

create function public.mailing_counts(p_mailing uuid)
returns table (reason text, n bigint) language sql stable security definer set search_path = '' as $$
  select c.reason, count(*) from public.mailing_candidates(p_mailing) c group by c.reason;
$$;

-- Fige la liste. Le verrou fait qu'un double clic ne la fige qu'une fois. Renvoie le nombre d'exemplaires.
create function public.mailing_lock(p_mailing uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m public.mailings;
  n integer;
  total integer;
begin
  select * into m from public.mailings where id = p_mailing for update;
  if m.id is null or not public.has_role(m.tenant_id, array['owner','admin','manager']::public.member_role[]) or not public.has_option(m.tenant_id, 'print') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m.status = 'ready' then return m.copies; end if;
  -- Une seule lecture de la liste : ce qui est compté est exactement ce qui est figé
  with c as materialized (select * from public.mailing_candidates(p_mailing)),
  added as (
    insert into public.mailing_lines(mailing_id, tenant_id, subscriber_id, recipient, line1, line2, postcode, city, country)
    select p_mailing, m.tenant_id, c.subscriber_id, c.recipient, c.line1, c.line2, c.postcode, c.city, c.country from c where c.reason is null
    returning 1)
  select (select count(*) from added), (select count(*) from c) into n, total;
  if n = 0 then raise exception 'empty' using errcode = 'P0001'; end if;
  update public.mailings set status = 'ready', copies = n, aside = total - n where id = p_mailing;
  perform public.log_action(m.tenant_id, 'mailing.lock', p_mailing::text);
  return n;
end;
$$;

-- Exemplaire revenu : l'adresse passe « à confirmer », donc l'abonné n'est plus servi avant correction. Annulable.
create function public.mailing_return(p_line uuid, p_returned boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.mailing_lines;
begin
  select * into l from public.mailing_lines where id = p_line for update;
  if l.id is null or not public.has_role(l.tenant_id, array['owner','admin','manager']::public.member_role[]) or not public.has_option(l.tenant_id, 'print') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (l.returned_at is not null) = p_returned then return; end if;
  update public.mailing_lines set returned_at = case when p_returned then now() end where id = p_line;
  if p_returned then
    -- Une adresse changée depuis l'envoi n'est pas en cause
    update public.subscriber_addresses a set status = 'review', reason = 'returned' where a.subscriber_id = l.subscriber_id
      and l.line1 in (a.line1, a.std_line1) and l.postcode in (a.postcode, a.std_postcode);
  else
    update public.subscriber_addresses set status = 'ok', reason = 'manual' where subscriber_id = l.subscriber_id and reason = 'returned';
  end if;
  perform public.log_action(l.tenant_id, case when p_returned then 'mailing.return' else 'mailing.return_undo' end, l.subscriber_id::text);
end;
$$;

-- Numéro non reçu : l'équipe a renvoyé un exemplaire, ou classe le signalement.
create function public.mailing_report_close(p_line uuid, p_resent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.mailing_lines;
begin
  select * into l from public.mailing_lines where id = p_line for update;
  if l.id is null or not public.has_role(l.tenant_id, array['owner','admin','manager']::public.member_role[]) or not public.has_option(l.tenant_id, 'print') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if l.reported_at is null or l.report_closed_at is not null then return; end if;
  update public.mailing_lines set report_closed_at = now(), resent = p_resent where id = p_line;
  perform public.log_action(l.tenant_id, case when p_resent then 'mailing.resend' else 'mailing.report_close' end, l.subscriber_id::text);
end;
$$;

-- Appelée par le serveur pour un abonné connecté. Une seule fois par numéro, entre 7 et 60 jours après l'envoi.
create function public.mailing_report(p_tenant uuid, p_subscriber uuid, p_line uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.mailing_lines l set reported_at = now() from public.mailings m
  where l.id = p_line and l.tenant_id = p_tenant and l.subscriber_id = p_subscriber and m.id = l.mailing_id
    and l.reported_at is null and l.returned_at is null and public.has_option(p_tenant, 'print')
    and public.paris_today() between m.ship_on + 7 and m.ship_on + 60;
  return found;
end;
$$;

-- Passage quotidien : noms et adresses des envois de plus de 12 mois, et vacances terminées
create function public.purge_mailings() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  update public.subscribers set print_pause_from = null, print_pause_until = null where print_pause_until < public.paris_today() - 31;
  delete from public.mailing_lines l using public.mailings m where m.id = l.mailing_id and m.ship_on < public.paris_today() - interval '12 months';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Anonymiser un abonné efface aussi ses exemplaires (même fonction qu'avant, une ligne en plus)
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
  delete from public.mailing_lines where subscriber_id = p_subscriber;

  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, p_actor, 'subscriber.anonymized', p_subscriber::text);
  return true;
end;
$$;

revoke all on function public.mailing_candidates(uuid), public.mailing_counts(uuid), public.mailing_lock(uuid), public.mailing_return(uuid, boolean),
  public.mailing_report_close(uuid, boolean), public.mailing_report(uuid, uuid, uuid), public.purge_mailings() from public, anon, authenticated;
grant execute on function public.mailing_candidates(uuid), public.mailing_counts(uuid), public.mailing_lock(uuid), public.mailing_return(uuid, boolean),
  public.mailing_report_close(uuid, boolean) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.mailing_report(uuid, uuid, uuid), public.purge_mailings() to service_role';
  end if;
end $$;
