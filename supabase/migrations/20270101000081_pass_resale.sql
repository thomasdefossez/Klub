-- Pass commun : Klubo le vend en son nom, à 2,1 % de TVA, et chaque média lui facture sa part (choix de thomas, 1er janvier 2027).
-- Ce taux ne vaut que pour la presse reconnue par la CPPAP : seuls les médias réglés à 2,1 % peuvent entrer.
-- Toujours en préparation : rien n'est vendu, encaissé ni reversé.

create function public.pass_vat_bps() returns integer language sql immutable set search_path = '' as $$ select 210 $$;

-- Le prix entier porte la TVA du pass, pas celle de chaque média
create or replace function public.pass_month(p_pass uuid, p_month date)
returns table (tenant_id uuid, members integer, pass_readers integer, readers integer, days integer, gross_cents bigint, vat_cents bigint, commission_cents bigint, due_cents bigint)
language sql stable security definer set search_path = '' as $$
  with span as (select date_trunc('month', p_month)::date as s, (date_trunc('month', p_month) + interval '1 month')::date as e),
  p as (select * from public.media_passes where id = p_pass),
  m as (
    select x.tenant_id, count(*) over () as n from public.pass_members x, p, span
    where x.pass_id = p.id and x.state = 'accepted' and x.accepted_version = p.terms_version and x.joined_on < span.e and (x.ends_on is null or x.ends_on > span.s)),
  r as (select x.id, count(*) over () as n from public.pass_readers x, span where x.pass_id = p_pass and x.added_on < span.e),
  d as (
    select a.reader_id, a.tenant_id, count(*) as days from public.pass_access a join public.pass_reads v on v.access_id = a.id, span
    where a.pass_id = p_pass and v.day >= span.s and v.day < span.e group by 1, 2),
  w as (
    select r.id as reader, r.n as all_readers, m.tenant_id, m.n, coalesce(d.days, 0) as days, sum(coalesce(d.days, 0)) over (partition by r.id)::bigint as total
    from r cross join m left join d on d.reader_id = r.id and d.tenant_id = m.tenant_id),
  f as ( -- part = num / den ; den est le même pour tous les médias d'un lecteur
    select w.*, p.price_cents as price,
      case when w.total = 0 then p.price_cents::bigint else p.price_cents::bigint * (p.equal_percent * w.total + (100 - p.equal_percent) * w.days * w.n) end as num,
      case when w.total = 0 then w.n else 100 * w.n * w.total end as den
    from w, p),
  c as (
    select f.*, f.num / f.den + (row_number() over (partition by f.reader order by f.num % f.den desc, md5(f.reader::text || f.tenant_id::text || p_month::text))
      <= f.price - sum(f.num / f.den) over (partition by f.reader))::integer as cents from f),
  g as (select c.tenant_id, max(c.n) as n, max(c.all_readers) as all_readers, count(*) filter (where c.days > 0) as readers, sum(c.days) as days, sum(c.cents)::bigint as gross from c group by 1),
  h as (select g.*, round(g.gross * 10000.0 / (10000 + public.pass_vat_bps()))::bigint as net from g),
  k as (select h.*, round(h.net * p.commission_bps / 10000.0)::bigint as fee from h, p)
  select k.tenant_id, k.n::integer, k.all_readers::integer, k.readers::integer, k.days::integer, k.gross, k.gross - k.net, k.fee, k.net - k.fee from k;
$$;

create or replace function public.pass_answer(p_tenant uuid, p_pass uuid, p_version integer, p_accept boolean, p_site_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.media_passes; m public.pass_members;
begin
  if not coalesce(public.has_role(p_tenant, array['owner']::public.member_role[]), false) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.pass_members where pass_id = p_pass and tenant_id = p_tenant;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.pass_close(p_pass);
  select * into p from public.media_passes where id = p_pass;
  select * into strict m from public.pass_members where pass_id = p_pass and tenant_id = p_tenant for update;
  if not p_accept then
    if m.state = 'accepted' then raise exception 'use leave' using errcode = '22023'; end if;
    update public.pass_members set state = 'declined' where pass_id = p_pass and tenant_id = p_tenant;
    perform public.log_action(p_tenant, 'pass.declined', p.name);
    return;
  end if;
  if p.terms_version <> p_version then raise exception 'changed' using errcode = '22023'; end if;
  if (select vat_bps from public.tenants where id = p_tenant) is distinct from public.pass_vat_bps() then raise exception 'vat' using errcode = '22023'; end if;
  if m.ends_on is not null then raise exception 'left' using errcode = '22023'; end if; -- sur le départ ou parti : c'est à Klubo de le réinviter
  begin
    update public.pass_members set state = 'accepted', accepted_version = p_version, accepted_at = now(), site_url = btrim(p_site_url),
      joined_on = case when m.state = 'accepted' then joined_on else public.paris_today() end
      where pass_id = p_pass and tenant_id = p_tenant;
  exception when check_violation then raise exception 'site' using errcode = '22023';
  end;
  perform public.log_action(p_tenant, 'pass.accepted', format('%s v%s, %s c TTC, Klubo %s bps, égalité %s %%, vendu par Klubo, TVA %s bps', p.name, p.terms_version, p.price_cents, p.commission_bps, p.equal_percent, public.pass_vat_bps()));
end;
$$;

-- Un média qui change de taux ne remplit plus la condition : le pass se ferme chez lui, comme après un changement de règles.
create function public.pass_vat_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.pass_close(m.pass_id) from public.pass_members m where m.tenant_id = new.id and m.state = 'accepted';
  update public.pass_members set accepted_version = 0 where tenant_id = new.id and state = 'accepted';
  return null;
end;
$$;
create trigger pass_vat_changed after update of vat_bps on public.tenants for each row
  when (new.vat_bps is distinct from old.vat_bps and new.vat_bps is distinct from 210) execute function public.pass_vat_changed();

-- Accords donnés avant ce changement de règles : à redonner
update public.media_passes set terms_version = terms_version + 1;

revoke all on function public.pass_vat_bps(), public.pass_vat_changed() from public, anon, authenticated;
