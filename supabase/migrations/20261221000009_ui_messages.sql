-- Libellés de l'interface dans les 5 langues, modifiables sans redéploiement (éditeur de tables Supabase).
-- L'application garde les fichiers messages/*.json comme repli : une clé absente ici, ou une base indisponible, n'empêche rien.
create table public.ui_messages (
  key text not null check (key ~ '^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$' and char_length(key) <= 120),
  locale text not null check (locale in ('en','fr','it','es','de')),
  value text not null check (char_length(value) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (key, locale)
);
alter table public.ui_messages enable row level security;
-- Les libellés sont publics (ils s'affichent à tout le monde) ; aucune écriture depuis l'application.
create policy ui_messages_read on public.ui_messages for select to anon, authenticated using (true);
revoke all on public.ui_messages from anon, authenticated;
grant select on public.ui_messages to anon, authenticated;

create or replace function public.touch_ui_message() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
revoke all on function public.touch_ui_message() from public, anon, authenticated;
create trigger ui_messages_touch before update on public.ui_messages for each row execute function public.touch_ui_message();
