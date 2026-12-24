-- « Demandes » (ticketing) devient une option payante. Sans elle, un média n'en voit rien et rien n'est enregistré :
-- la demande d'un abonné part seulement par e-mail à son service abonnés, comme avant.
-- Cachée au départ, comme les autres : l'éditeur fixe un prix, ou l'offre à un média.
update public.klubo_options set position = 5 where key = 'onboarding';
insert into public.klubo_options(key, position, billing, available) values ('tickets', 4, 'month', true);

-- La base refuse elle-même, pas seulement les pages
drop policy support_requests_read on public.support_requests;
create policy support_requests_read on public.support_requests for select to authenticated
  using (public.is_member(tenant_id) and public.has_option(tenant_id, 'tickets'));
drop policy support_requests_update on public.support_requests;
create policy support_requests_update on public.support_requests for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]) and public.has_option(tenant_id, 'tickets'))
  with check (public.has_role(tenant_id, array['owner','admin','manager']::public.member_role[]) and public.has_option(tenant_id, 'tickets'));
drop policy support_replies_read on public.support_replies;
create policy support_replies_read on public.support_replies for select to authenticated
  using (public.is_member(tenant_id) and public.has_option(tenant_id, 'tickets'));

-- Même fonction qu'avant ; sans l'option, request_id est vide et aucune demande n'est créée.
create or replace function public.assistant_hand_over(p_tenant uuid, p_subscriber uuid, p_locale text default null)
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
  if public.has_option(p_tenant, 'tickets') then
    insert into public.support_requests as q (tenant_id, subscriber_id, conversation_id, messages, locale)
      values (p_tenant, p_subscriber, c.id, c.messages, coalesce(p_locale, (select t.locale from public.tenants t where t.id = p_tenant), 'en'))
      on conflict (conversation_id) do update set messages = excluded.messages
      returning q.id into r;
  end if;
  return query select c.id, c.messages, r;
end;
$$;
