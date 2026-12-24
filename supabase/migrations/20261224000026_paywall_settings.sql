-- Personnaliser le paywall : textes, début d'article visible, bloc dans l'article ou fenêtre.
-- Sans ligne (ou sans cette table), Klubo garde les réglages d'origine. Mêmes droits que « Ma page ».
create table public.paywall_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  headline text check (char_length(headline) <= 80),
  message text check (char_length(message) <= 200),
  button text check (char_length(button) <= 30),
  keep_paragraphs smallint not null default 3 check (keep_paragraphs between 1 and 10),
  layout text not null default 'inline' check (layout in ('inline','modal')),
  updated_at timestamptz not null default now()
);
alter table public.paywall_settings enable row level security;
create policy paywall_settings_select on public.paywall_settings for select to authenticated using (public.is_member(tenant_id));
create policy paywall_settings_insert on public.paywall_settings for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy paywall_settings_update on public.paywall_settings for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
revoke all on public.paywall_settings from anon, authenticated;
grant select, insert, update on public.paywall_settings to authenticated;
