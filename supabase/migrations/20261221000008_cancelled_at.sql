-- Date de résiliation, posée automatiquement quand un abonné passe à « résilié » (tableau de bord : résiliations du mois, courbe des actifs).
alter table public.subscribers add column cancelled_at timestamptz;

create or replace function public.set_cancelled_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'cancelled' and (tg_op = 'INSERT' or old.status is distinct from 'cancelled') then
    new.cancelled_at := coalesce(new.cancelled_at, now());
  elsif new.status <> 'cancelled' then
    new.cancelled_at := null;
  end if;
  return new;
end $$;
revoke all on function public.set_cancelled_at() from public, anon, authenticated;

create trigger subscribers_cancelled_at before insert or update of status on public.subscribers
  for each row execute function public.set_cancelled_at();

-- Reprise de l'historique depuis le journal
update public.subscribers s set cancelled_at = coalesce(
  (select max(a.at) from public.audit_log a where a.tenant_id = s.tenant_id and a.action = 'subscriber.cancelled' and a.target = s.id::text),
  s.created_at)
where s.status = 'cancelled' and s.cancelled_at is null;
