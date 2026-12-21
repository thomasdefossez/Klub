-- Marque blanche : l'apparence de la page d'abonnement publique, réglée par le client lui-même.
-- Lecture : membres du compte. Écriture : propriétaire et admins, colonnes limitées.
-- La page publique lit ces réglages côté serveur (clé secrète), jamais depuis le navigateur.
create table public.brand_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  primary_color text not null default '#1B1238' check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text not null default '#FF5CA8' check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  bg_color text not null default '#FFFFFF' check (bg_color ~ '^#[0-9A-Fa-f]{6}$'),
  font text not null default 'modern' check (font in ('modern','editorial','classic','pop')),
  corners text not null default 'round' check (corners in ('round','soft','square')),
  headline text check (char_length(headline) <= 80),
  tagline text check (char_length(tagline) <= 200),
  logo_path text check (logo_path ~ '^[0-9a-f-]{36}/logo-[0-9a-f]{16}\.(png|jpg|webp)$'),
  updated_at timestamptz not null default now()
);

alter table public.brand_settings enable row level security;

create policy brand_select on public.brand_settings for select to authenticated using (public.is_member(tenant_id));
create policy brand_insert on public.brand_settings for insert to authenticated
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));
create policy brand_update on public.brand_settings for update to authenticated
  using (public.has_role(tenant_id, array['owner','admin']::public.member_role[]))
  with check (public.has_role(tenant_id, array['owner','admin']::public.member_role[]));

revoke all on public.brand_settings from anon, authenticated;
grant select on public.brand_settings to authenticated;
-- logo_path est écrit uniquement par le serveur après contrôle du fichier
grant insert (tenant_id, primary_color, accent_color, bg_color, font, corners, headline, tagline, updated_at) on public.brand_settings to authenticated;
grant update (tenant_id, primary_color, accent_color, bg_color, font, corners, headline, tagline, updated_at) on public.brand_settings to authenticated;

-- Stockage des logos : lecture publique (ils s'affichent sur la page publique), aucune écriture depuis le navigateur.
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('brand', 'brand', true, 512000, array['image/png','image/jpeg','image/webp'])
    on conflict (id) do update set public = true, file_size_limit = 512000, allowed_mime_types = array['image/png','image/jpeg','image/webp'];
  end if;
end $$;
