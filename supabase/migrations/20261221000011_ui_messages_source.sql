-- Libellés : on garde aussi le texte d'origine (celui du code) pour savoir si une ligne a été retouchée à la main.
-- À chaque déploiement, sync_ui_messages ajoute les nouvelles clés et met à jour les textes NON retouchés ;
-- un texte modifié dans Supabase (value <> source) n'est jamais écrasé.
alter table public.ui_messages add column source text check (char_length(source) <= 2000);
update public.ui_messages set source = value where source is null;

create or replace function public.sync_ui_messages(rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into public.ui_messages as m (key, locale, value, source)
  select r->>'key', r->>'locale', r->>'value', r->>'value' from jsonb_array_elements(rows) r
  on conflict (key, locale) do update
    set value = case when m.value is not distinct from m.source then excluded.value else m.value end,
        source = excluded.source
    where m.source is distinct from excluded.source;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.sync_ui_messages(jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.sync_ui_messages(jsonb) to service_role';
  end if;
end $$;
