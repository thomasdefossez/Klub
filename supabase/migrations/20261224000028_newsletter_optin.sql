-- Infolettre : une adresse n'entre dans la liste qu'après un clic dans l'e-mail de confirmation (double opt-in).
-- Sans cela, n'importe qui pouvait inscrire l'adresse d'un autre, et remplir le plafond horaire pour bloquer les vrais lecteurs
-- (test d'intrusion du 24/12). L'article, lui, s'ouvre tout de suite : la confirmation ne bloque pas la lecture.
alter table public.newsletter_signups
  add column confirmed_at timestamptz,
  add column token_hash text,
  add column sent_at timestamptz;

-- Les adresses déjà enregistrées l'ont été avant cette règle : elles restent dans la liste.
update public.newsletter_signups set confirmed_at = consented_at where confirmed_at is null;

create unique index newsletter_signups_token on public.newsletter_signups(token_hash) where token_hash is not null;
create index newsletter_signups_sent on public.newsletter_signups(tenant_id, sent_at desc) where confirmed_at is null;

-- L'équipe du média voit ses adresses (en attente comprises, pour pouvoir effacer sur demande), jamais le jeton de confirmation.
revoke select on public.newsletter_signups from authenticated;
grant select (tenant_id, email, consent_text, consented_at, page, confirmed_at) on public.newsletter_signups to authenticated;
