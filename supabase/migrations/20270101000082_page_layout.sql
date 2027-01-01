-- Mise en page de la page d'abonnement : simple (celle d'origine), cartes avec bascule de durée, ou onglets avec détail.
alter table public.brand_settings add column layout text not null default 'simple' check (layout in ('simple','toggle','tabs'));
grant insert (layout), update (layout) on public.brand_settings to authenticated;
