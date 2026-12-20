-- Profils (e-mail, prénom) pour afficher l'équipe, et acceptation sécurisée des invitations.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  first_name text check (char_length(first_name) <= 40),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
revoke insert, delete on public.profiles from authenticated;
revoke update on public.profiles from authenticated;
grant update (first_name) on public.profiles to authenticated;

-- On voit son propre profil et ceux des personnes avec qui on partage un compte client
create policy profiles_select on public.profiles for select to authenticated using (
  id = (select auth.uid()) or exists (
    select 1 from public.memberships a join public.memberships b on a.tenant_id = b.tenant_id
    where a.user_id = (select auth.uid()) and b.user_id = profiles.id)
);
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, email, first_name)
  values (new.id, new.email, left(coalesce(new.raw_user_meta_data->>'first_name', ''), 40));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Acceptation d'une invitation : jeton haché, non expiré, à usage unique, e-mail identique (AUTH-09, ACC-04)
create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  mail text;
  inv public.invitations;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select email into mail from auth.users where id = uid;
  select * into inv from public.invitations
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and accepted_at is null and expires_at > now()
    for update;
  if inv.id is null or lower(inv.email) <> lower(mail) then
    raise exception 'invalid invitation' using errcode = 'P0001';
  end if;
  insert into public.memberships(tenant_id, user_id, role) values (inv.tenant_id, uid, inv.role)
    on conflict (tenant_id, user_id) do nothing;
  update public.invitations set accepted_at = now() where id = inv.id;
  perform public.log_action(inv.tenant_id, 'member.join', mail);
  return inv.tenant_id;
end;
$$;
revoke all on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

-- Lien membres -> profils pour afficher l'équipe (le profil est créé par le trigger à l'inscription)
alter table public.memberships add constraint memberships_profile_fk foreign key (user_id) references public.profiles(id) on delete cascade;
