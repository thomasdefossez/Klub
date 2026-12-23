-- Anonymiser un abonné (droit à l'effacement, RGPD) : son identité disparaît, les chiffres du média restent justes.
-- Définitif : aucune copie n'est gardée, et une ligne anonymisée ne peut plus être modifiée.
alter table public.subscribers add column anonymized_at timestamptz;

-- Une fois anonymisée, la ligne est figée : ni un membre, ni un événement Stripe en retard ne peut y remettre une donnée.
-- Seule la formule peut encore être détachée (suppression d'une formule).
create function public.keep_anonymized() returns trigger
language plpgsql set search_path = '' as $$
begin
  old.offer_id := new.offer_id;
  return old;
end $$;
revoke all on function public.keep_anonymized() from public, anon, authenticated;
-- « zz » : passe après les autres triggers BEFORE (ordre alphabétique), pour avoir le dernier mot.
create trigger subscribers_zz_keep_anonymized before update on public.subscribers
  for each row when (old.anonymized_at is not null) execute function public.keep_anonymized();

-- Même gel pour l'activité et l'adresse. Le verrou fait attendre la fin d'une anonymisation en cours avant de décider.
create function public.refuse_anonymized() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  gone timestamptz;
begin
  select anonymized_at into gone from public.subscribers where id = new.subscriber_id for key share;
  if gone is null then return new; end if;
  if tg_table_name = 'subscriber_events' then return null; end if; -- visite ignorée, sans erreur
  raise exception 'subscriber anonymized' using errcode = 'P0001';
end $$;
revoke all on function public.refuse_anonymized() from public, anon, authenticated;
create trigger subscriber_events_refuse_anonymized before insert on public.subscriber_events
  for each row execute function public.refuse_anonymized();
create trigger subscriber_addresses_refuse_anonymized before insert or update on public.subscriber_addresses
  for each row execute function public.refuse_anonymized();

-- Appelée par le serveur de Klubo uniquement (clé de service), qui a vérifié le rôle et s'est occupé de Stripe avant.
-- Renvoie false si l'abonné n'existe pas dans ce compte ou s'il est déjà anonymisé.
create function public.anonymize_subscriber(p_tenant uuid, p_subscriber uuid, p_actor uuid)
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

  insert into public.audit_log(tenant_id, actor, action, target) values (p_tenant, p_actor, 'subscriber.anonymized', p_subscriber::text);
  return true;
end;
$$;
revoke all on function public.anonymize_subscriber(uuid, uuid, uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.anonymize_subscriber(uuid, uuid, uuid) to service_role';
  end if;
end $$;
