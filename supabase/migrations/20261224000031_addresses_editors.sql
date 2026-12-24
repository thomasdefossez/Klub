-- Adresses postales : réservées au propriétaire, aux admins et aux gestionnaires.
-- Un membre en lecture seule ne lit plus ni les adresses des abonnés, ni les exemplaires d'un envoi, ni la liste des abonnés à servir.
-- Il garde les envois eux-mêmes et leurs comptes (mailings, mailing_counts), sans donnée personnelle.

drop policy subscriber_addresses_select on public.subscriber_addresses;
create policy subscriber_addresses_select on public.subscriber_addresses for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]));

drop policy mailing_lines_read on public.mailing_lines;
create policy mailing_lines_read on public.mailing_lines for select to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[])
    and mailing_id in (select m.id from public.mailings m));

-- Calcul interne, sans contrôle d'accès : jamais appelé directement depuis le navigateur.
create function public.mailing_pool(p_mailing uuid)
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
  where m.id = p_mailing;
$$;
revoke all on function public.mailing_pool(uuid) from public, anon, authenticated;

-- Noms, e-mails et adresses : gestionnaires seulement.
create or replace function public.mailing_candidates(p_mailing uuid)
returns table (subscriber_id uuid, email text, reason text, recipient text, line1 text, line2 text, postcode text, city text, country text)
language sql stable security definer set search_path = '' as $$
  select c.* from public.mailing_pool(p_mailing) c
  where exists (select 1 from public.mailings m where m.id = p_mailing
    and public.has_role(m.tenant_id, array['owner','admin','manager']::public.member_role[]) and public.has_option(m.tenant_id, 'print'));
$$;

-- Comptes seuls : tout membre.
create or replace function public.mailing_counts(p_mailing uuid)
returns table (reason text, n bigint) language sql stable security definer set search_path = '' as $$
  select c.reason, count(*) from public.mailing_pool(p_mailing) c
  where exists (select 1 from public.mailings m where m.id = p_mailing and public.is_member(m.tenant_id) and public.has_option(m.tenant_id, 'print'))
  group by c.reason;
$$;
