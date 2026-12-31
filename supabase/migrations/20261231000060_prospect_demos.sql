-- Démos pour les prospects : l'éditeur de Klubo prépare une copie d'un article du prospect, avec un paywall à ses couleurs,
-- et lui envoie un lien. La copie est lue une seule fois, à la création : ouvrir le lien n'appelle jamais le site du prospect.
-- L'identifiant (uuid tiré au hasard) sert de lien. Aucune donnée sur la personne qui l'ouvre : un compteur et une date.
create table public.prospect_demos (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  page_url text not null check (page_url ~ '^https?://' and char_length(page_url) <= 2000),
  locale text not null check (locale in ('en', 'fr', 'it', 'es', 'de')),
  primary_color text not null check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  accent_color text not null check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  logo_url text check (logo_url ~ '^https://' and char_length(logo_url) <= 2000),
  show_logo boolean not null default true,
  html text not null check (char_length(html) <= 2500000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  opens integer not null default 0,
  last_open_at timestamptz
);
alter table public.prospect_demos enable row level security;
revoke all on public.prospect_demos from public, anon, authenticated;

create function public.admin_demos()
returns table (id uuid, name text, page_url text, locale text, primary_color text, accent_color text, logo_url text, show_logo boolean,
  created_at timestamptz, expires_at timestamptz, opens integer, last_open_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  return query
    select d.id, d.name, d.page_url, d.locale, d.primary_color, d.accent_color, d.logo_url, d.show_logo, d.created_at, d.expires_at, d.opens, d.last_open_at
    from public.prospect_demos d where d.expires_at > now() order by d.created_at desc;
end;
$$;

-- 100 démos à la fois au plus : chacune garde la copie d'une page.
create function public.admin_create_demo(p_name text, p_page_url text, p_locale text, p_primary text, p_accent text, p_logo text, p_html text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.assert_platform_admin();
  delete from public.prospect_demos where expires_at <= now();
  if (select count(*) from public.prospect_demos) >= 100 then raise exception 'too many demos' using errcode = 'P0001'; end if;
  insert into public.prospect_demos(name, page_url, locale, primary_color, accent_color, logo_url, html)
  values (p_name, p_page_url, p_locale, p_primary, p_accent, p_logo, p_html) returning id into v_id;
  perform public.log_editor(null, 'editor.demo', p_name);
  return v_id;
end;
$$;

create function public.admin_update_demo(p_id uuid, p_name text, p_primary text, p_accent text, p_show_logo boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  update public.prospect_demos set name = p_name, primary_color = p_primary, accent_color = p_accent, show_logo = p_show_logo
    where id = p_id and expires_at > now();
  if not found then raise exception 'unknown demo' using errcode = 'P0002'; end if;
end;
$$;

create function public.admin_remove_demo(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_platform_admin();
  delete from public.prospect_demos where id = p_id;
  if found then perform public.log_editor(null, 'editor.demo_remove', p_id::text); end if;
end;
$$;

-- Ouverture par un prospect : une visite compte une fois par demi-heure, même si la page est rechargée. Appelée par le serveur seulement.
create function public.demo_opened(p_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.prospect_demos set opens = opens + 1, last_open_at = now()
  where id = p_id and expires_at > now() and (last_open_at is null or last_open_at < now() - interval '30 minutes');
$$;

revoke all on function public.admin_demos(), public.admin_create_demo(text, text, text, text, text, text, text),
  public.admin_update_demo(uuid, text, text, text, boolean), public.admin_remove_demo(uuid), public.demo_opened(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_demos(), public.admin_create_demo(text, text, text, text, text, text, text),
  public.admin_update_demo(uuid, text, text, text, boolean), public.admin_remove_demo(uuid)
  to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, delete on public.prospect_demos to service_role';
    execute 'grant execute on function public.demo_opened(uuid) to service_role';
  end if;
end $$;
