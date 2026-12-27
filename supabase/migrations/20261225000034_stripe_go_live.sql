-- Passage de Stripe du test au réel, média par média, au moment où son propriétaire connecte son vrai compte.
-- Tout ce que l'ancien compte de test a laissé est fictif : abonnements payés avec une carte de test, paiements, relances, prix.
-- D'un seul bloc : le vrai compte n'est enregistré que si le ménage a réussi. Serveur seulement.
-- Renvoie faux sans rien changer si le média n'a pas de compte de test (déjà en réel, ou jamais connecté).
create function public.stripe_go_live(p_tenant uuid, p_account text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_accounts where tenant_id = p_tenant and not livemode for update;
  if not found then return false; end if;

  -- Un accès ouvert avec une carte de test ne doit pas survivre en réel. La fiche reste, résiliée.
  delete from public.payment_reminders where tenant_id = p_tenant;
  delete from public.payments where tenant_id = p_tenant and provider = 'stripe';
  update public.subscribers
    set status = 'cancelled', stripe_customer_id = null, stripe_subscription_id = null, current_period_end = null, cancel_at_period_end = false
    where tenant_id = p_tenant and stripe_subscription_id is not null;
  update public.subscribers set stripe_customer_id = null where tenant_id = p_tenant and stripe_customer_id is not null;
  update public.offers set stripe_price_id = null, stripe_price_cents = null where tenant_id = p_tenant;

  update public.stripe_accounts
    set account_id = p_account, livemode = true, charges_enabled = false, details_submitted = false, updated_at = now()
    where tenant_id = p_tenant;
  return true;
end;
$$;
revoke all on function public.stripe_go_live(uuid, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.stripe_go_live(uuid, text) to service_role';
  end if;
end $$;
