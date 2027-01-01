# Klubo

SaaS d'abonnements clé en main : un client (média, salle de sport, association…) crée son compte, configure ses formules et gère ses abonnés. Interface en 5 langues (EN par défaut, FR, IT, ES, DE).

## Pile technique

| Rôle | Service |
| --- | --- |
| Application | Next.js 16 (App Router, Server Actions), TypeScript |
| Authentification | Supabase Auth (email + mot de passe, lien magique, Google, 2FA) |
| Base de données | Supabase Postgres, région UE, isolation par client via Row Level Security |
| Hébergement | Vercel, région Paris (`cdg1`) |
| Langues | next-intl, textes dans `scripts/messages.py` → `messages/*.json` |

## Démarrer

1. Créer un projet Supabase dans une région UE (Paris ou Francfort).
2. Appliquer les migrations de `supabase/migrations/` (SQL Editor ou `supabase db push`).
3. Dans Supabase > Authentication :
   - Site URL = l'URL de l'app ; Redirect URLs = `https://<app>/auth/callback` (et `http://localhost:3000/auth/callback` en dev).
   - Activer « Leaked password protection », la confirmation d'e-mail et la MFA TOTP.
   - Fournisseur Google : renseigner l'ID client OAuth.
   - Configurer un SMTP (les e-mails par défaut de Supabase sont limités).
4. `cp .env.example .env.local` puis renseigner l'URL et la clé publiable Supabase.
5. `npm install && npm run dev`.

## Vérifications

- `npm run lint`, `npm run typecheck`, `npm run build`
- `npm test` : règles de validation des adresses.
- `npm run test:db` : tests d'isolation entre clients sur un Postgres local (voir `supabase/tests/`).
- La CI GitHub lance tout cela, plus `npm audit` et gitleaks (secrets dans l'historique git).

## Offres

Onglet Offres (`/app/offers`) : le média crée autant d'offres qu'il veut, à partir d'un modèle ou d'une copie. Règles partagées dans `src/lib/offers.ts`.

- **Une offre** : un nom, un prix, un rythme de paiement (mois, trimestre, année ; figé après la création), jusqu'à trois avantages, et le papier si l'option est ouverte. Sans nom, elle s'appelle « Mensuel », « Annuel »… dans la langue du lecteur.
- **Prix de bienvenue** : un prix plus bas pour les premiers paiements, puis le prix normal. C'est une remise Stripe (`ensureIntroCoupon`). Klubo n'empêche pas un ancien abonné d'en profiter à nouveau.
- **Réservée au lien** : absente de la page d'abonnement et du changement de formule ; elle s'ouvre avec `?offer=<id>`. Le lien se partage : ce n'est pas un contrôle d'identité.
- **Changer un prix ou retirer une offre** ne touche pas les abonnés en cours. Le prix que chacun paie est dans `subscribers.price_cents`, écrit par le webhook.
- **Changement de formule par le lecteur** : entre mensuel et annuel seulement, vers la première offre publique de l'autre rythme qui a, comme la sienne, le papier ou non.
- La migration `20261227000045_free_offers.sql` doit être appliquée **juste avant** de déployer le code : entre les deux, l'ancien écran Offres ne peut plus enregistrer. Le reste continue de marcher.

## Dons

Onglet Offres, ligne « Don ponctuel » puis page `/app/offers/donation` : un lecteur donne une fois, sans s'abonner, sur la page publique du média (`#don`). Éteint au départ. Règles dans `src/lib/donation-rules.ts`.

- **Paiement** : Stripe Checkout sur le compte du média, par carte, de 1 € à 1 000 €. Sans compte Stripe actif (Stancer ou PayPal seuls), le don ne s'affiche pas. Il est aussi caché sur le lien d'une offre réservée.
- **But obligatoire** : Stripe exige qu'un don serve au but annoncé au donateur.
- **Ce que garde Klubo** : montant, date et référence Stripe (`donations`), ni nom ni e-mail, sauf le nom et l'adresse d'un donateur qui demande un reçu fiscal. Si l'e-mail saisi chez Stripe est celui d'un abonné du même média, le don est relié à sa fiche (`donations.subscriber_id`) et s'y voit, remboursement compris ; l'e-mail n'est pas gardé. Ce lien est posé au paiement seulement : un donateur qui s'abonne plus tard garde un don anonyme. L'anonymisation coupe le lien, pas le reçu fiscal. Les dons ne comptent ni dans le revenu du tableau de bord, ni dans la facture Klubo du média.
- **Impôts** : pas de TVA ajoutée. À valider par le comptable de chaque média. Reçu fiscal : voir plus bas.
- **Remboursements** : faits dans Stripe. Pour qu'ils soient déduits des totaux, le webhook des comptes connectés doit aussi écouter `charge.refunded`.
- Pas encore de don mensuel.
- **Reçu fiscal**, au choix du média (`donation_settings.receipt`) :
  - `none`, au départ : la page dit qu'aucun reçu n'est envoyé.
  - `partner` : lien vers la collecte d'un organisme habilité (J'aime l'info, Presse et Pluralisme…), qui encaisse et délivre le reçu. Klubo n'y touche pas.
  - `own` : le média déclare en avoir le droit (`receipt_issuers` : qui, quand, identité, signature ; une ligne par version, jamais modifiée). Klubo ne vérifie pas ce droit. Le donateur coche « Je veux un reçu fiscal », Stripe demande nom et adresse, puis le reçu PDF part avec le merci.
  - Registre (`donation_receipts`) : une suite par année, sans trou. Remboursement : reçu annulé, et remplacé par le numéro suivant si une partie du don est gardée. `sync_receipt` est le seul endroit qui émet ou annule. Effacé six ans après l'année du reçu (cron `pauses`). Avec Stripe en mode test, les reçus sont des spécimens, effacés au passage en réel.
  - PDF refait à la demande (`src/lib/receipt-pdf.ts`, `pdf-lib`), mentions du modèle 2041-RD pour un particulier. Pas de reçu pour une entreprise (autre modèle). Les lettres hors alphabet latin sont remplacées.
  - Migration `20270101000091_donation_receipts.sql` à appliquer **avant** de déployer : sans elle, les dons disparaissent de la page publique et de leur page de réglage.
- Migration `20270101000092_donation_subscriber.sql` à appliquer **avant** de déployer : sans elle, un don payé n'est plus noté.
- Migration `20270101000090_donations.sql` à appliquer **avant** de déployer le code. Sans elle, la section n'apparaît pas et la page publique ne change pas.

## « Prêt à lancer ? »

En haut du tableau de bord, pour le propriétaire et les admins, avant le lancement seulement. Rien n'est enregistré : chaque case est relue à l'affichage (`src/lib/launch.ts`, règles dans `src/lib/launch-rules.ts`).

- **Paiement** : Stripe, Stancer ou PayPal encaisse. **Offre** : une offre payante visible sur la page. **Page** : « Ma page » enregistrée une fois. **Paywall** (médias seulement) : le site du média a chargé le script sur un article réservé au moins une fois (`api_usage`, appel `config`).
- La liste disparaît quand tout est coché, ou dès le premier abonné venu de la page. Les abonnés importés ne comptent pas.

## Envoi des e-mails

Un seul service à la fois, pour tous les médias : Brevo, ou Resend si `EMAIL_PROVIDER=resend`. Il n'y a pas de bascule automatique : après une réponse perdue, elle pourrait envoyer deux fois le même e-mail. Pour changer, modifier la variable dans Vercel puis redéployer.

| | Brevo | Resend |
| --- | --- | --- |
| Clé (type Secret) | `BREVO_API_KEY` (`xkeysib-…`) | `RESEND_API_KEY` (`re_…`, droit d'envoi suffisant) |
| Remise (type Secret) | `BREVO_WEBHOOK_SECRET` | `RESEND_WEBHOOK_SECRET` (`whsec_…`) |

`EMAIL_FROM` sert aux deux : son domaine doit être validé dans le service choisi.

Mise en service de Resend : valider le domaine (région Irlande, `eu-west-1`), créer la clé, puis un webhook vers `https://<app>/api/webhooks/resend` avec les événements `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.failed`, `email.suppressed`, `email.complained`. Laisser coupé le suivi des ouvertures et des clics du domaine. Resend garde ses données aux États-Unis, quelle que soit la région : à reporter dans les contrats (`src/content/legal.ts`).

Les e-mails de compte (inscription, mot de passe) partent de Supabase : ils ne suivent pas ce réglage, mais le SMTP choisi dans Supabase.

**Aperçu et test.** « Ma page » montre les e-mails des abonnés (bienvenue, paiement refusé, rappels, résiliation, fin) tels qu'ils partent : l'aperçu et les vrais envois partagent `src/lib/mail-content.ts`. « M'envoyer un test » n'écrit qu'à la personne connectée (propriétaire ou admin) ; sur 24 heures, 10 tests par média et 60 pour tout Klubo, pour ne pas épuiser le quota du service. Les tests sont comptés dans `audit_log` (`mail.test`).

## Relances de paiement

Carte refusée : un e-mail part tout de suite (webhook), puis trois rappels à J+3, J+7 et J+12 tant que la facture Stripe reste ouverte. Le passage quotidien (`/api/cron/payment-reminders`, 8 h UTC, déclaré dans `vercel.json`) exige `CRON_SECRET`. Chaque client peut couper les relances dans l'onglet Abonnés.

## Adresses postales

Visible avec l'option « Envois papier » seulement. La fiche abonné enregistre une adresse, la compare à la Base Adresse Nationale (service de géocodage de l'IGN, `data.geopf.fr`, ouvert et sans clé) et la marque distribuable, à confirmer, introuvable ou non vérifiée (étranger, service indisponible). Seule l'adresse est envoyée, sans nom ni e-mail. « Distribuable » veut dire que le numéro existe dans la base, pas que l'abonné y habite. La migration `20261223000019_subscriber_addresses.sql` doit être appliquée **avant** de déployer le code.

## Réglages du paywall

Onglet Paywall, table `paywall_settings` : titre, texte, bouton, nombre de paragraphes visibles, bloc dans l'article ou fenêtre. Champ vide = texte de Klubo, traduit. `data-klubo-keep` sur une page l'emporte sur le nombre réglé. La fenêtre se ferme, mais l'article reste coupé. Migration `20261224000026_paywall_settings.sql` à appliquer pour pouvoir enregistrer ; sans elle, le paywall garde ses réglages d'origine.

### Installer sur son site

Assistant en six étapes (`InstallWizard.tsx`, règles et code à copier dans `src/lib/install.ts`), une seule à l'écran.

- **Vérifié par Klubo** : le script est « vu » au premier appel `config`, le serveur au premier appel `access` fait avec la clé secrète en cours (`api_usage`). « Installé » = les deux. La vérification repart seule quand on revient sur l'onglet.
- **Dit par la personne** : le lien vers l'espace abonné et le bandeau cookies. Cette progression reste dans son navigateur (`localStorage`), rien en base.
- « Copier le guide » donne toutes les étapes en texte pour un développeur, sans la clé secrète. Aucune migration.

### Qui est bloqué

Trois modes : tout le monde (par défaut), après des articles offerts, ou infolettre (l'e-mail d'abord, puis les articles offerts). En plus, le média peut laisser lire les visiteurs venus des réseaux sociaux ou d'un moteur de recherche.

- Une seule règle (`src/lib/meter.ts`), appliquée par `/api/paywall/visit` (script) et `/api/paywall/access` (serveur du média). Le serveur doit envoyer `visitor` (cookie `klubo_visitor`), `page` et `referrer`, et remettre le cookie `visitor` reçu : sinon, seuls les abonnés passent.
- Le compteur est dans un cookie signé, sans identité, remis à zéro chaque mois ; Klubo ne garde rien. Comme tout compteur, il repart à zéro si le lecteur efface ses cookies, et la provenance annoncée par un navigateur peut être imitée. Pour un article vraiment réservé, choisir « Tout le monde ».
- Infolettre : `newsletter_signups` garde l'adresse, la phrase acceptée, la date et la page. Adresses non vérifiées, export CSV, effacement à la demande, à l'anonymisation de l'abonné et après 3 ans. Klubo n'envoie pas l'infolettre.
- Migration `20261224000027_paywall_rules.sql`, à appliquer après la 26. Sans elles, tout le monde est bloqué, comme avant.

### Offrir un article

Un abonné en cours offre l'article qu'il lit ; son ami le lit contre son e-mail. Éteint au départ, réglé dans l'onglet Paywall (`paywall_settings.gift_per_month`, 1 à 20 articles par abonné et par mois).

- **Klubo n'écrit pas à l'ami** : l'abonné copie ou partage le lien lui-même. L'ami ne reçoit un e-mail (confirmation de l'infolettre) que s'il a laissé son adresse.
- **Le lien** (`<article>#klubo-gift=<id>`) ouvre un seul article, 14 jours et 5 amis au plus ; durées et places dans `src/lib/paywall-settings.ts`. Offrir deux fois le même article redonne le même lien. Le média qui éteint l'option coupe les liens en cours.
- **L'accès de l'ami** (30 jours) est noté dans le cookie signé `klubo_visitor`, relu par `/api/paywall/access` : rien à changer sur le serveur du média, s'il envoie déjà `visitor` et `page`.
- **Ce que voit le média** : des totaux sur 12 mois, sans savoir qui a offert ni qui a lu. La base garde une empreinte de l'e-mail de l'ami, jamais l'adresse (sauf dans l'infolettre).
- Limites : l'adresse de l'ami n'est pas vérifiée avant la lecture ; un visiteur qui a encore des articles offerts lit sans voir la demande d'e-mail.
- Migration `20261231000064_article_gifts.sql` à appliquer **avant** de déployer le code : sans elle, l'onglet Paywall ne peut plus enregistrer.

## Goodies & Tools

Page publique `/fr/tools`, liée au pied de page de l'accueil. Les calculs (`src/lib/tools.ts`) se font dans le navigateur, rien n'est enregistré. Deux listes datées sont à relire de temps en temps : les tarifs de Stripe et les noms des robots d'IA.

## CGU et RGPD

`/fr/terms` et `/fr/privacy`, texte dans `src/content/legal.ts`, en français seulement. Ce sont des **brouillons** à faire valider par un juriste : les `[[…]]` sont à compléter. Tout nouveau prestataire, cookie ou délai d'effacement doit y être reporté.

## Aperçu du paywall

Onglet Paywall : le média saisit l'adresse de son site, Klubo trouve un article (liens de l'accueil, sinon flux RSS) et y pose le vrai `paywall.js`, avec les réglages de « Ma page ». Rien n'est installé ni enregistré, sauf le nom du site dans le journal d'audit (limite : 30 aperçus par heure et par compte).

- **Lecture de l'adresse** (`src/lib/safe-fetch.ts`) : ports web et IPv4 publiques seulement ; l'IP contrôlée est celle utilisée pour la connexion, et chaque redirection est revérifiée. 12 secondes et 3 Mo au plus.
- **Affichage** (`/api/paywall/preview`) : cadre isolé sans accès aux cookies de Klubo, scripts du site retirés et interdits par la CSP, aucun formulaire. La réponse ne s'ouvre pas en dehors de Klubo.
- **Site d'exemple** (bouton « Voir un exemple ») : un article inventé, au nom du média, sans adresse à saisir. Textes dans `paywall.preview.demo.*` ; « | » sépare les paragraphes, les rubriques et les titres.
- Limites : un site qui bloque les robots, ou dont le texte n'apparaît qu'avec du JavaScript, ne peut pas être montré. Le paywall s'affiche alors sur une page d'exemple.

## Démos pour les prospects

Espace éditeur, onglet Démos (`/fr/admin/demos`) : l'adresse d'un média suffit. Klubo lit un de ses articles, son nom, ses couleurs et son icône, puis donne un lien (`/<langue>/demo/<id>`) à envoyer. Le prospect voit son article avec un paywall à ses couleurs, sans compte.

- **Une copie, lue une seule fois** à la création (mêmes protections que l'aperçu du paywall) et gardée dans `prospect_demos` : à l'ouverture du lien, le serveur de Klubo n'appelle plus le site du prospect. Le navigateur du visiteur y charge images et styles, sans dire d'où il vient.
- **Affichage** : cadre isolé, scripts retirés et interdits par la CSP, rien de cliquable. L'adresse du cadre ne s'ouvre pas seule, et la page dit qu'il s'agit d'une copie faite par Klubo. Jamais indexée.
- **Lien** : identifiant tiré au hasard, valable 30 jours, retiré dès que la démo est supprimée. La copie est alors effacée (sinon par le passage quotidien). 100 démos en cours au plus.
- **Ouvertures** : un compteur et une date, rien sur la personne. Une visite par demi-heure, sans celles de l'éditeur.
- Limite : un site qui bloque les robots ne peut pas être copié.
- La migration `20261231000060_prospect_demos.sql` doit être appliquée **avant** de déployer le code. L'ancien code continue de marcher avec elle.

## Voir comme un lecteur

`/reader` (compte connecté) : tout le chemin du lecteur, du paywall à l'espace abonné, avec les offres et les couleurs du média. Lecture seule : l'avancement tient dans l'adresse, l'abonné d'exemple est fabriqué à l'affichage (`src/lib/reader-demo.ts`), et la page ne contient aucune action.

- Les écrans de l'espace abonné sont partagés avec la vraie page (`src/components/ReaderScreens.tsx`) : `demo` y remplace chaque action par un lien. Toute nouvelle action doit passer par `Act`.
- Le paywall est le vrai `paywall.js`, sur l'article d'exemple de l'aperçu ; `src/preview/frame.js` répond à sa place à Klubo.

## Activité d'un abonné

La fiche d'un abonné montre ses paywalls affichés et cliqués, articles lus, origine, navigateur et appareil, connexions, étapes de paiement, e-mails envoyés et la vie de son abonnement (`subscriber_events`, `subscriber_emails`, plus les paiements). Seuls les lecteurs identifiés sont enregistrés.

- **Accord du lecteur.** `paywall.js` n'envoie la navigation que si le site du média a transmis un accord : `Klubo.consent(true)` ou `Klubo.consent(false)`, à chaque page et à chaque changement (ou `window.kluboConsent` avant le chargement du script). Le dernier choix est gardé sur l'abonné (`tracking`). Sans accord, l'accès marche, rien n'est suivi, et le lecteur n'entre jamais dans la liste « À risque ».
- **Avant l'abonnement.** Avec l'accord, le parcours voyage dans le lien « S'abonner » puis dans la session de paiement : pas de cookie en plus, et rien n'est gardé si la personne ne s'abonne pas.
- **Ce qu'on garde.** Le chemin de la page, le domaine d'origine (ou `utm_source`), la famille de navigateur et d'appareil (`src/lib/origin.ts`). Effacé après 12 mois par le passage quotidien.
- **E-mails.** Avec Resend, voir « Envoi des e-mails ». Brevo annonce la remise sur `/api/webhooks/brevo`. À régler une fois : une valeur au hasard (24 caractères minimum) dans `BREVO_WEBHOOK_SECRET` sur Vercel (Production, type Secret), puis dans Brevo un webhook transactionnel vers `https://<app>/api/webhooks/brevo`, authentification par jeton (`bearer`) avec la même valeur, événements `delivered`, `softBounce`, `hardBounce`, `blocked`, `invalid`, `spam`. Sans ce réglage, les e-mails restent « envoyés ». L'ouverture n'est pas suivie : la CNIL demande l'accord du lecteur.

Les migrations `20261223000018_subscriber_activity.sql` et `20261230000051_activity_plus.sql` doivent être appliquées **avant** de déployer le code.

## Listes d'abonnés

L'onglet Abonnés propose trois listes toutes prêtes, calculées par `subscriber_lists` : **à risque** (actif, aucune visite depuis plus de 30 jours, compté au plus tôt depuis la première visite enregistrée chez ce média ; ni organisations, ni formules papier, qu’on ne peut pas juger à leurs visites), **paiement refusé** (relance ouverte) et **nouveaux** (arrivés depuis le 1er du mois, hors résiliés). La migration `20261227000042_subscriber_lists.sql` doit être appliquée **avant** de déployer le code.

## Reprendre les abonnés d'un autre outil

`/app/subscribers/import` (propriétaire et admins, bouton dans l'onglet Abonnés) : le média dépose l'export CSV de son ancien outil, vérifie ce que Klubo a compris, puis reprend ses abonnés avec leur échéance.

- **Lecture** (`src/lib/import-rules.ts`) : dans le navigateur, le fichier lui-même n'est jamais envoyé. Colonnes, statuts, formules et dates sont devinés puis corrigeables ; un statut inconnu bloque la suite tant que le média n'a pas choisi. 20 000 lignes par fichier. Excel : enregistrer en CSV d'abord.
- **Écriture** (`import_rows`) : par paquets, rejouable sans créer personne en double. Un abonné déjà présent dans Klubo et qui ne vient pas d'une reprise n'est jamais modifié. 50 reprises par jour, 50 000 abonnés repris par média.
- **Une personne reprise** a `subscribers.import_id` et un dernier jour payé (`current_period_end`). Son accès se ferme le lendemain (`end_imports`, passage quotidien), sauf si elle enregistre sa carte dans son espace abonné : l'abonnement Stripe est alors créé avec `trial_end` à cette date, donc rien n'est payé deux fois (`src/lib/prepaid.ts`). Dès que la carte est enregistrée, `import_id` est effacé et l'ancienneté gardée.
- **Aucun e-mail** ne part de Klubo aux personnes reprises. Le média reçoit un message prêt à copier, à envoyer lui-même.
- **Annuler** : pendant 7 jours, `import_undo` retire les personnes créées par la reprise, sauf celles qui ont enregistré leur carte.
- **Pas repris** : cartes, anciens paiements, factures, organisations. Le média doit arrêter les renouvellements dans son ancien outil, sinon l'abonné peut payer deux fois.
- **Même compte Stripe que l'ancien outil** : `stripe-webhooks.ts` ignore les anciens abonnements d'une personne reprise, leur arrêt ne coupe pas son accès.
- Limite : la carte s'enregistre à l'avance avec Stripe seulement. Avec Stancer ou PayPal, l'abonné se réabonne après son échéance.
- La migration `20261231000070_subscriber_import.sql` doit être appliquée **avant** de déployer le code. L'ancien code continue de marcher avec elle.

## Espace éditeur (`/fr/admin`)

Réservé à l'éditeur de Klubo : clients, montants dus, suspension, invitations et grille tarifaire. Toute autre personne reçoit une page 404, et chaque fonction SQL `admin_*` revérifie le droit. La double authentification (application d'authentification) est obligatoire : l'activer dès l'attribution du droit. Téléphone perdu : supprimer le facteur dans Supabase, Authentication › Users. L'espace montre les chiffres et l'équipe de chaque client, jamais ses abonnés. Le droit se donne uniquement en SQL, à un compte existant :

```sql
insert into public.platform_admins(user_id) select id from auth.users where email = 'adresse@exemple.fr';
```

Les migrations `20261222000015_editor_space.sql` et `20261223000016_client_sheet.sql` doivent être appliquées **avant** de déployer le code.

La fiche client affiche aussi ses options, son équipe et ses appels à `/api/paywall/*` (compteurs quotidiens dans `api_usage`, sans donnée personnelle).

## Anonymiser un abonné

Bouton en bas de la fiche abonné, réservé au propriétaire et aux admins. Définitif : la fiche client Stripe est supprimée (l'abonnement en cours s'arrête), puis `anonymize_subscriber` efface l'identité et fige la ligne. Les paiements restent, sans nom. Toute nouvelle colonne de `subscribers` est effacée d'office ; une nouvelle **table** contenant des données personnelles d'abonnés doit être ajoutée à cette fonction. Migration `20261223000020_anonymize_subscriber.sql` à appliquer **avant** de déployer le code.

## Sécurité (résumé)

- Aucune clé secrète dans le code : seules l'URL et la clé publiable Supabase sont côté navigateur.
- Chaque table métier porte `tenant_id` ; la RLS refuse tout accès hors de son compte, même en cas de bug applicatif.
- Rôles : propriétaire, administrateur, gestion des abonnés, lecture seule.
- Validation serveur (zod) de chaque formulaire ; prix vérifiés aussi par contraintes SQL.
- CSP stricte avec nonce, HSTS, `X-Frame-Options: DENY`, `nosniff`, cookies de session HttpOnly/Secure gérés par Supabase.
- Journal d'audit en ajout seul pour les actions sensibles.
- Invitations : jeton aléatoire stocké haché, usage unique, expiration 7 jours, e-mail vérifié.

Voir le cahier des charges sécurité pour la liste complète des exigences.

## Espace abonné

`/<langue>/s/<slug>/account` (ou `/account` sur le domaine du client) : le lecteur se connecte par code email, change sa carte (Stripe Checkout, mode « setup »), télécharge ses factures, résilie en fin de période ou revient sur sa résiliation. Il peut aussi changer de formule si l’autre est en vente : vers l’annuel tout de suite (temps restant déduit, changement seulement si le paiement passe), vers le mensuel à la fin de l’année payée (programmation Stripe). Tout est lu en direct chez Stripe ; aucune table en plus. Nécessite l’envoi des e-mails.

## Retenir un abonné qui résilie

Réglage dans l'onglet Offres, « Quand un abonné résilie », **désactivé par défaut**. Pour chaque raison (trop cher, pas le temps, contenu, autre), le média choisit : rien, une pause, un mois offert ou une offre moins chère (elle peut être réservée à un lien).

- **La résiliation ne change pas.** Le bouton « Confirmer la résiliation » reste en premier et demande le même nombre de clics. La question est facultative, dessous, et rien ne s'affiche tant que le lecteur ne donne pas de raison. Règles lues : page de la DGCCRF sur la résiliation en ligne et art. D. 215-3 du code de la consommation. Ne pas mettre d'offre avant ce bouton.
- **Pause** (1, 2 ou 3 mois) : elle commence à la fin de la période payée, sans accès ni paiement, puis l'abonnement reprend tout seul. Un e-mail prévient une semaine avant. Le lecteur peut reprendre plus tôt ou résilier ; le média peut seulement résilier.
- **Mois offert** : la prochaine échéance recule d'un mois. Pause et mois offert : une fois par an et par abonné, jamais pendant un prix de bienvenue.
- **Offre moins chère** : proposée seulement si elle coûte moins cher par mois, appliquée à la prochaine échéance.
- **Paiement** : Stripe (date déplacée par `trial_end`, sans prorata) et Stancer (échéance déplacée dans notre calendrier) font les trois. PayPal ne propose que l'offre moins chère, à accepter chez PayPal.
- **Code** : `src/lib/retention-rules.ts` (règles), `retention.ts`, `reader-pause.ts`, cron `/api/cron/pauses` (4 h UTC, avant Stancer). Tables `retention_settings`, `cancel_answers`, `subscriber_pauses`.
- **Mise en ligne** : appliquer `20261231000065_retention.sql` **avant** de déployer le code, car l'espace abonné lit `subscriber_pauses`.

## Accès offerts

Onglet Abonnés, « Offrir un accès » : une personne lit sans payer, jusqu’à une date ou sans fin. C’est un abonné individuel (`subscribers.free`, `free_until`) sans formule : il compte dans les abonnés actifs, reçoit un e-mail qui explique comment se connecter et peut être suspendu ou résilié. Le passage quotidien ferme les accès arrivés à leur terme (dernier jour compris). Un ancien abonné résilié peut être repris ; s’il s’abonne (Stripe, PayPal ou Stancer), l’accès offert s’efface. Au plus 100 accès par média en 24 h. Migration `20261231000080_free_access.sql` à appliquer **avant** de déployer le code.

## Assistant IA de l’espace abonné

Option payante `assistant` (voir `has_option`). Le lecteur connecté pose une question, l’IA (Claude) répond et propose au plus **un bouton**, qui mène aux actions existantes de la page. L’éditeur règle le nombre de conversations comprises par mois dans la fiche client (200 par défaut) ; le média l’allume dans Mon compte, avec l’adresse de son service abonnés et ce que l’assistant doit savoir.

- L’IA n’a aucun outil et ne modifie rien. Le serveur calcule la liste des boutons permis (`src/lib/assistant-facts.ts`) ; tout autre choix est ignoré.
- Envoyé à Anthropic : la question, l’état de l’abonnement, les montants, les dates, l’expiration de la carte et les notes du média. Jamais envoyés par Klubo : l’email, le nom, les chiffres de la carte. Le traitement n’est pas garanti dans l’UE, et Anthropic conserve les données 30 jours : à inscrire dans la liste des sous-traitants (RGPD).
- Limites : 20 questions par lecteur en 24 h, 500 caractères par question, forfait mensuel. Une conversation est comptée à sa première réponse.
- Échanges lisibles par le serveur seulement, effacés après 30 jours et à l’anonymisation.
- Le lecteur peut envoyer la conversation à l’équipe du média (une fois par conversation) : voir « Demandes ».

Nécessite `ANTHROPIC_API_KEY` et l’envoi des e-mails. La migration `20261223000023_assistant.sql` doit être appliquée après celle des options et **avant** de déployer le code.

## Demandes des abonnés

Ce que les lecteurs envoient depuis l’assistant arrive dans l’onglet **Demandes** du média (`/app/requests`) et déclenche un e-mail d’alerte. L’équipe lit la conversation, répond (e-mail aux couleurs du média, dans la langue du lecteur) et la demande passe à « Traitée ». Le rôle lecture seule consulte sans répondre.

- Option payante `tickets`. Sans elle, rien ne s’affiche et rien n’est enregistré : la conversation part seulement par e-mail au service abonnés, qui répond depuis sa boîte. Elle n’a d’intérêt qu’avec l’option `assistant`.
- Si le lecteur répond à l’e-mail, son message arrive au service abonnés du média, pas dans Klubo.
- Conservation : 12 mois, puis effacement par le passage quotidien ; effacement immédiat à l’anonymisation.
- Les migrations `20261224000024_support_requests.sql` et `20261224000025_tickets_option.sql` doivent être appliquées **avant** de déployer le code. L’ancien code continue de marcher avec elles.
- La migration `20261226000038_dashboard_figures.sql` (chiffres du tableau de bord) doit être appliquée **avant** de déployer le code. L’ancien code continue de marcher avec elle.

## Envois papier

Option payante `print`, pour les médias qui postent un magazine ou un journal. Sans elle, rien ne s'affiche et aucune adresse n'est demandée.

- **Offre** : dans Offres, « Comprend le papier ». Stripe Checkout demande alors le nom et l'adresse, repris par le webhook et vérifiés.
- **Envoi** (`/app/mailings`) : un numéro et une date. `mailing_candidates` prend les abonnés actifs dont la formule comprend le papier et met de côté les adresses à corriger, sans adresse, impayés, en vacances, ou résiliés avant l'envoi. La validation (`mailing_lock`) fige la liste ; le fichier CSV est trié par pays puis code postal.
- **Adresses à l'étranger ou non vérifiées** : servies quand même, telles que saisies.
- **Retour** : « Marquer revenu » passe l'adresse « à confirmer », l'abonné n'est plus servi avant correction.
- **Fiche abonné** : « Numéros envoyés » liste ses exemplaires des 12 derniers mois et leur suite (revenu, non livré, signalé, renvoyé). Gestionnaires seulement.
- **Espace abonné** : adresse, suspension (six mois au plus, sans effet sur le prix), et « Je ne l'ai pas reçu » de 7 à 60 jours après l'envoi. L'équipe renvoie un exemplaire elle-même, puis le note.
- Conservation : noms et adresses de chaque envoi 12 mois, puis effacement par le passage quotidien ; effacement immédiat à l'anonymisation. Les compteurs restent.
- La migration `20261224000029_mailings.sql` doit être appliquée **avant** de déployer le code. L'ancien code continue de marcher avec elle.
- Pas couvert : vente au numéro, invendus.

## Portage

Option payante `delivery`, pour les journaux livrés à domicile. Elle s'ajoute à `print` : la base refuse de l'activer seule et l'arrête avec elle (déclencheur `delivery_needs_print`). Tout se passe dans l'onglet Envois, et rien n'est visible pour le rôle lecture seule.

- **Porteurs** (`/app/mailings/carriers`) : un nom, un secteur (des codes postaux, chacun chez un seul porteur) et un tarif par exemplaire livré. Un abonné se confie à un autre porteur, ou à la poste, depuis sa fiche.
- **Posté ou porté** : `offers.print_by`, réglé dans l'offre quand l'option est ouverte. `auto` (par défaut) : porté si un porteur dessert l'adresse, sinon posté. `post` : toujours posté. `carrier` : porté seulement ; hors secteur, l'abonné est mis de côté (raison `area`). Le choix fait sur la fiche de l'abonné passe avant. Sans l'option, tout est posté. La migration `20261230000050_offer_distribution.sql` doit être appliquée **avant** de déployer le code.
- **Ordre de passage** : par rue puis par numéro au départ, puis à la main. Un abonné qui déménage repasse au porteur de son code postal, en fin de tournée.
- **Carte** (`/app/mailings/carriers/map`) : les secteurs et les tournées sur le Plan IGN (MapLibre, données vectorielles du Plan IGN sur `data.geopf.fr`, sans clé ; couleurs dans `src/lib/map-style.ts`). « Calculer la tournée » demande à l'IGN les distances à pied par les rues, puis cherche l'ordre le plus court depuis le dépôt (`src/lib/tour.ts`, dans Klubo) ; si le trajet n'est pas raccourci, l'ordre actuel est gardé. Une tournée jamais rangée est calculée dès l'ouverture de la carte. Au-delà de 25 adresses, seules les distances entre voisins sont demandées, les autres sont estimées. L'ordre d'avant se reprend en un clic, et chaque abonné se déplace à la main.
- **Ce que reçoit l'IGN** : les adresses, puis les positions d'une même tournée, sans nom, e-mail ni identifiant. Le navigateur de l'équipe charge le fond de carte directement chez l'IGN, d'où `https://data.geopf.fr` dans la CSP. Klubo garde la position des abonnés portés (`delivery_stops`), effacée au déménagement et à l'anonymisation ; le trajet n'est pas gardé.
- **Si l'IGN ne répond pas** : les distances sont à vol d'oiseau, les listes et feuilles de route marchent toujours. Au-delà de 400 arrêts, le trajet par les rues n'est pas demandé.
- **À la validation d'un envoi** : chaque exemplaire part chez son porteur ou dans le fichier de l'imprimeur. Chaque tournée a sa feuille de route à imprimer ; l'équipe y note les exemplaires non livrés et les remplacements.
- **Relevé** : (confiés − non livrés) × tarif du jour de l'envoi, arrondi au centime par tournée. Un mois terminé se valide : plus rien n'y bouge, sauf réouverture. Klubo ne fait ni la paie ni le paiement, et ne retient aucune pénalité.
- **Non reçu** : signalé dès le jour même pour un exemplaire porté. « Exemplaire renvoyé » le compte comme non livré.
- Conservation : adresses 12 mois comme les envois ; les tournées et relevés, sans donnée d'abonné, restent.
- La migration `20261224000030_delivery.sql` doit être appliquée **avant** de déployer le code. L'ancien code continue de marcher avec elle.

## Options payantes

Le propriétaire d'un média active ses options dans « Mon compte ». Le catalogue et les prix HT se règlent dans `/fr/admin/options` (comprise, payante ou cachée), et l'option d'un client précis dans sa fiche. Tout est caché au départ.

- **Avant de déployer** : appliquer la migration `20261223000022_klubo_options`.
- **Facturation** : le passage quotidien `/api/cron/klubo-billing` (6 h UTC, exige `CRON_SECRET`) prépare du 1er au 10 une seule facture par média et par mois, avec les abonnés actifs et les options, puis Stripe prélève. Le mois d'activation est compté au prorata et facturé le mois suivant. Sans moyen de paiement, la facture attend.
- **Rien de réel par défaut** : avec une clé Stripe réelle, tout reste fermé tant que `KLUBO_BILLING_LIVE=1` n'est pas posé. La TVA est ajoutée si `KLUBO_TAX_RATE_ID` contient un taux Stripe.
- **Développer une option** : vérifier le droit avec `hasOption(tenantId, key)` (`src/lib/options.ts`) côté serveur, ou `has_option` en base, puis passer `available` à vrai dans la migration de l'option. Avant cela, les médias voient « Bientôt » et ne peuvent pas payer.

## TVA et adresse de facturation des abonnés

Le média choisit son taux dans Offres (`tenants.vat_bps`, en centièmes de point). Klubo crée le taux sur son compte Stripe au premier paiement (`stripe_tax_rates`) et l'attache à l'abonnement : factures, renouvellements et changements de formule le reprennent.

- **Prix TTC** : la TVA est comprise dans le prix, l'abonné ne paie rien de plus. Sans taux choisi, la vente continue et la facture n'affiche pas de TVA.
- **Changer de taux** ne touche que les nouveaux abonnements.
- **Adresse de facturation** : demandée à tous par Stripe Checkout et gardée sur la fiche client Stripe, pas dans Klubo.
- **Dans le Stripe du média** : numéro de TVA, mentions légales, numérotation et envoi des factures par e-mail se règlent là-bas.
- La migration `20261225000035_vat.sql` doit être appliquée **avant** de déployer le code.

## Qui lit, qui paie

Un abonné est celui qui lit ou reçoit le média : une personne, ou une organisation (`subscribers.kind`). Par défaut il paie pour lui-même. Sinon, la fiche « Qui paie ? » le rattache à un payeur (`payers` : nom, e-mail, adresse de facturation, SIREN ou SIRET, numéro de TVA), qui peut payer pour plusieurs abonnés.

- **Au bénéficiaire** : l'accès aux articles, l'espace abonné, les envois papier, les e-mails de bienvenue et de fin.
- **Au payeur** : les e-mails de paiement refusé et de relance, avec un bouton vers la facture Stripe (il n'a pas d'espace abonné).
- **Facturation de Klubo** : chaque bénéficiaire actif compte pour un abonné, une organisation aussi, quel que soit son nombre de lecteurs.
- Un payeur qui ne paie plus pour personne est effacé. Seuls ceux qui gèrent les abonnés voient les payeurs.
- Le contact d'une organisation peut aussi être abonné à titre individuel avec le même e-mail : les connexions et paiements Stripe cherchent toujours l'abonné individuel.
- La migration `20261225000033_organizations.sql` doit être appliquée juste **avant** de déployer le code. Entre les deux, un premier paiement Stripe peut échouer à s'enregistrer ; Stripe le renvoie tout seul.

## Raison sociale, SIREN et numéro de TVA

Saisis dans « Mon compte » (média), « Qui paie ? » (organisation ou payeur), vérifiés sans appel extérieur (`src/lib/company-ids.ts`). La raison sociale du média (à défaut, sa marque) et ses numéros sont imprimés sur ses factures Klubo et visibles dans sa fiche client. Ceux des organisations et payeurs restent dans Klubo : le média les facture lui-même. La migration `20261225000036_company_ids.sql` doit être appliquée juste **avant** de déployer le code.

## Accès institutions (option « institutions »)

Une licence pour une université, une bibliothèque ou une entreprise : c'est un abonné de type « organisation », ajouté depuis l'onglet « Abonnés » (bouton visible seulement avec l'option). Le média facture l'organisation lui-même, hors de Klubo. L'option coûte au média un forfait par mois, quel que soit le nombre d'organisations.

- **Reconnaissance** : la fin exacte de l'e-mail (`univ.fr` n'ouvre pas `etu.univ.fr` : ajouter les deux), puis un code reçu par e-mail. Les messageries ouvertes à tous (gmail.com…) sont refusées. La reconnaissance par réseau (adresse IP) n'est pas faite.
- **Paywall** : « Lire avec mon établissement » apparaît dès qu'une licence est ouverte. `/api/paywall/access` répond `plan: "institution"`. Le jeton de lecture n'ouvre jamais l'espace abonné ; un abonnement actif passe avant la licence.
- **Fermeture immédiate** : le droit est relu en base à chaque article. Suspendre ou résilier l'organisation, la date de fin de sa licence ou l'arrêt de l'option ferment l'accès tout de suite.
- **Vie privée** : le média voit des nombres (places prises, articles lus sur 30 jours), jamais les lecteurs. L'e-mail n'est gardé que sous forme d'empreinte. Une place est libérée après 90 jours sans connexion ; les chiffres sont effacés après 13 mois.
- **Limite** : 500 codes par heure et par fin d'e-mail, pour que personne ne puisse faire écrire Klubo à toute une université.
- La migration `20261225000032_institutions.sql` doit être appliquée **avant** de déployer le code. Elle rend l'option vendable ; elle reste cachée tant que son prix n'est pas fixé dans `/fr/admin/options`.

## Assistants IA du média (serveur MCP)

Un membre relie Claude ou ChatGPT à son média (« Mon compte », adresse `/api/mcp`) et l'interroge. **Lecture seule**, coupé par défaut ; le propriétaire ou un admin l'allume. À ne pas confondre avec l'assistant de l'espace abonné.

- **Connexion** : OAuth 2.1 avec PKCE, selon la spécification MCP du 28/07/2026 ; les versions d'avant marchent aussi. Klubo est son propre serveur d'autorisation (`/api/oauth/*`, `/.well-known/*`). Seuls les assistants écrits dans `src/lib/mcp-rules.ts` peuvent demander un accès : en ajouter un se fait là, et dans la contrainte `client` de `mcp_connections`.
- **Accord** (`/connect`) : les chiffres d'office ; les abonnés (nom, e-mail, abonnement, paiements, demandes, factures aux organisations) seulement si la personne coche la case.
- **Cloisonnement** : `mcp_call` est la seule porte d'entrée. Le média vient du jeton, jamais d'un paramètre ; le rôle, l'accord et les options sont relus à chaque appel. La lecture seule n'a pas les factures.
- **Jamais transmis** : adresses postales, payeurs, IBAN, notes internes, navigation, identifiants Stripe.
- **Jetons** : gardés sous forme d'empreinte, une heure pour lire, trente jours pour se renouveler. Un jeton de renouvellement ou un code rejoué coupe la connexion.
- **Couper** : un par un, tous d'un coup, en retirant le membre de l'équipe, ou en réinitialisant son mot de passe.
- **Limites** : 30 lectures par minute et par connexion, 1 000 par jour et par média.
- **Journal** (`mcp_calls`, 12 mois) : qui, quand, quel outil. Ni la question, ni ce qui a été lu.
- Changer `NEXT_PUBLIC_SITE_URL` change l'adresse du serveur : chaque assistant est alors à relier de nouveau.
- La migration `20261226000040_mcp.sql` doit être appliquée **avant** de déployer le code. L'ancien code continue de marcher avec elle.

## Passer Stripe du test au réel

1. Appliquer la migration `20261225000034_stripe_go_live.sql` **avant** de déployer le code.
2. Dans Stripe en mode réel : activer Connect, puis créer le webhook `/api/webhooks/stripe` pour les événements des **comptes connectés**.
3. Dans Vercel : remplacer `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` ensemble, puis redéployer.

Un compte connecté en test est alors ignoré : la page d'abonnement se ferme et l'app redemande au média de connecter Stripe. Quand son propriétaire le fait, `stripe_go_live` enregistre le vrai compte et retire ce que le test a laissé : paiements, relances et prix de test, et les abonnements payés avec une carte de test sont résiliés. Les abonnés ajoutés à la main ou importés ne changent pas. Si une clé de test revient par erreur, les comptes réels sont ignorés mais jamais modifiés.

## Ouvrir l'accueil à Google

Tout le site demande aux moteurs de recherche de ne pas l'afficher. Le jour du lancement, poser `KLUBO_INDEX=1` dans Vercel (Production) puis redéployer : seul l'accueil s'ouvre, dans ses 5 langues, avec `NEXT_PUBLIC_SITE_URL` comme adresse officielle. Cette variable doit donc déjà contenir le vrai domaine. Connexion, espace média, pages des médias et textes légaux restent cachés.

## Facturation électronique (Super PDP)

Un média relie son compte Super PDP dans Mon compte (OAuth, `src/lib/superpdp.ts`), puis envoie des factures aux organisations et payeurs professionnels depuis la fiche abonné. Il facture sous son nom : Klubo n'est qu'un logiciel, aucun mandat de facturation n'est nécessaire. Jetons chiffrés avec une clé tirée de `SUPERPDP_CLIENT_SECRET` : changer ce secret oblige chaque média à relier son compte.

- **Numéros** : une suite par média et par année, `<préfixe>-2027-0001`. Le propriétaire ou un admin choisit le préfixe dans Mon compte (`tenants.einvoice_prefix`, KL par défaut), figé dès la première vraie facture. Deux espaces de la même entreprise ne peuvent pas émettre avec le même préfixe. Bac à sable : suite `TEST-` à part. La migration `20270101000093_einvoice_prefix.sql` doit être appliquée juste **avant** de déployer le code.
- Chaque facture est convertie en Factur-X et contrôlée par le validateur de Super PDP avant de partir. Refusée avant son départ, elle rend son numéro. Une facture partie ne s'efface plus.
- `/api/cron/superpdp` (5 h UTC) relit l'état des factures et exige `CRON_SECRET`.
- Passer au réel : créer une application de production dans Super PDP (contrat API), remplacer les deux clés, redéployer, puis `SUPERPDP_OPEN=1`. Les comptes reliés en bac à sable sont à relier de nouveau.
- Pas encore fait : avoirs, factures de Klubo aux médias, déclaration des ventes aux particuliers.

## PayPal, en plus de Stripe

Un média ajoute PayPal dans « Mon compte » en collant les deux clés d'une application créée dans son compte PayPal professionnel. Le bouton apparaît à côté du paiement par carte ; Stripe ne change pas. Klubo n'a aucun contrat à signer avec PayPal : l'offre pour plateformes, qui éviterait ce copier-coller, demande leur accord.

- **PayPal tient l'abonnement** (échéances, nouveaux essais). Klubo garde son état dans `paypal_subscriptions`, relu chez PayPal après chaque appel reçu sur `/api/webhooks/paypal/<média>` (adresse créée toute seule) et chaque nuit par `/api/cron/paypal` (3 h UTC, `CRON_SECRET`). Ce passage finit aussi les abonnements résiliés : sans lui, l'accès ne se coupe pas au bout de la période.
- **Refus** : PayPal réessaie pendant une dizaine de jours, l'accès reste ouvert ; puis il suspend, l'accès se coupe, et le lecteur peut régler depuis son espace. Sans règlement au bout de 30 jours, l'abonnement est résilié.
- **Différences avec Stripe** : l'accès est lié à l'e-mail du compte PayPal ; pas de facture PDF ; une résiliation ne s'annule pas ; un changement de formule s'accepte chez PayPal et commence à la prochaine échéance.
- **Clés** : le secret est chiffré avec une clé tirée de `SUPABASE_SECRET_KEY`. Changer cette clé oblige chaque média à recoller les siennes.

Mise en service : appliquer la migration `20261228000048_paypal.sql` **avant** le code. Sans `PAYPAL_LIVE=1`, PayPal est en bac à sable et seul l'éditeur de Klubo le voit, dans son propre espace média. Le jour du passage au réel, un média relié en test colle ses vraies clés, et ses abonnements fictifs disparaissent.

## Stancer, à la place de Stripe pour les cartes

Un média colle la clé privée de son compte Stancer dans « Mon compte ». Les cartes de ses **nouveaux** abonnés passent alors par Stancer ; ses abonnés Stripe et PayPal ne changent pas, et il peut revenir à Stripe d'un clic. Carte seulement : le prélèvement SEPA de Stancer demande un identifiant créancier et la gestion des mandats.

- **Klubo tient le calendrier.** Le premier paiement enregistre la carte chez Stancer, puis `/api/cron/stancer` (4 h 30 UTC, `CRON_SECRET`) demande chaque échéance le jour venu. Si ce passage ne tourne pas, rien n'est prélevé ; il rattrape au passage suivant.
- **Jamais deux fois.** Une échéance est une ligne de `stancer_charges`, réservée avant l'appel ; elle porte un numéro unique chez Stancer, et une réponse perdue est recherchée avant tout nouvel essai.
- **Refus** : nouveaux essais à J+3, J+7 et J+12, avec les mêmes e-mails que Stripe, puis l'abonnement s'arrête. Un paiement contesté à la banque l'arrête aussi.
- **Enregistrer une carte sans payer** (mois offert, changement de carte) : une autorisation de 0,50 €, jamais encaissée.
- **Appels de Stancer** sur `/api/webhooks/stancer/<média>` : adresse créée toute seule, signature vérifiée, état toujours relu chez Stancer.
- **Différences avec Stripe** : pas de facture PDF pour l'abonné, et un changement de formule prend effet à la prochaine échéance.
- **Clé** : chiffrée avec une clé tirée de `SUPABASE_SECRET_KEY`. Changer cette clé oblige chaque média à recoller la sienne.

Mise en service : appliquer la migration `20261229000049_stancer.sql` **avant** le code. Sans `STANCER_LIVE=1`, tout est en mode test et visible par l'éditeur seul. Le jour du passage au réel, un média relié en test colle sa clé de production, et ses abonnements fictifs disparaissent.

## Pass commun entre médias (en préparation)

Un lecteur s'abonne à plusieurs médias d'un coup, et Klubo calcule la part de chacun. **Rien n'est en vente** : un pass est « brouillon » ou « en essai », il n'existe pas d'état « ouvert ». Aucun paiement ni versement n'est écrit. L'éditeur le prépare dans `/fr/admin/pass`, un média ne voit l'onglet Pass qu'une fois invité, et seuls les lecteurs d'essai ajoutés à la main se connectent.

- **Accord** : le propriétaire du média accepte des règles précises (prix, commission, partage). Toute modification redemande l'accord et ferme le pass chez lui en attendant. Un départ prend effet le 1er du mois suivant.
- **Vendeur** : Klubo vend le pass en son nom à 2,1 % de TVA, et chaque média lui facture sa part (choix du 1er janvier 2027, à faire valider par un juriste). Ce taux est réservé à la presse reconnue par la CPPAP : un média réglé à un autre taux ne peut pas donner son accord, et le pass se ferme chez lui s'il en change.
- **Calcul** (`pass_month`) : par lecteur, une part à égalité, le reste selon les jours où il a lu chaque média. Rien lu : tout à égalité. Entiers exacts au centime. La TVA du pass est dans le prix, la commission se prend sur le hors taxes, les frais bancaires ne sont pas comptés. Un mois fini est figé par le passage quotidien.
- **Accès** : le lecteur se connecte chez Klubo, jamais sur le site d'un média, puis arrive avec un ticket à usage unique de 2 minutes (`#klubo-pass=`) que `paywall.js` échange contre un jeton valable pour ce seul média.
- **Cloisonnement** : aucune table du pass n'est lisible directement. Un lecteur porte un identifiant différent chez chaque média, qui ne voit son e-mail que si le lecteur le donne. Les jours de lecture sont effacés après environ trois mois.
- Données personnelles : `pass_readers`, `pass_access`, `pass_reads`, `pass_codes`.
- Les migrations `20261231000075_media_pass.sql` et `20270101000081_pass_resale.sql` doivent être appliquées **avant** de déployer le code. L'ancien code continue de marcher avec elles.

## Conseil du lundi

Chaque lundi, `/api/cron/weekly-advice` (9 h UTC, `CRON_SECRET`) écrit aux propriétaires et admins de chaque média : une seule action, et ce qu'elle peut rapporter. Migration `20261231000073_weekly_advice.sql`, à appliquer **avant** le code.

- **Cinq actions possibles**, la plus grosse somme en jeu l'emporte : rallumer les relances, écrire à ceux qui n'ont pas payé après toutes les relances, prévenir ceux dont la carte expire avant leur prochain paiement (date lue chez Stripe ou Stancer), rattraper ceux qui ont résilié et partent sous 30 jours, réveiller ceux qui ne viennent plus et se renouvellent sous 30 jours.
- **Le montant** est ce qui reste dû, ou le dernier paiement encaissé de chaque abonné, plafonné au prix actuel de son offre. Un abonné sans paiement encaissé n'est pas compté. Rien de neuf : aucun e-mail.
- **Pas de répétition** : un abonné n'est pas signalé deux fois pour la même raison en 4 semaines. Un seul conseil par média et par semaine (`weekly_advice`).
- **Couper** : lien en bas de l'e-mail (sans connexion, signé avec `CRON_SECRET` : changer ce secret périme les anciens liens), ou Mon compte. Chacun pour soi.
- **Plafond** : 100 e-mails par passage, pour laisser le quota Brevo aux abonnés. Au-delà, les journaux disent combien de médias n'ont rien reçu.

## Prochaines étapes

- Connexion Stripe (Stripe Connect), page d'abonnement publique et paiement, webhooks signés.
- Envoi des e-mails d'invitation, 2FA dans l'interface, journal d'audit consultable.
- Autres prestataires (Adyen, Lyra, GoCardless), lien avec le socle print.

## Reporting

Onglet `/app/reports` : ce qu'il faut retenir, 4 indicateurs, 2 graphiques, puis des cartes créées en posant une question.

- **Calcul** : `report_data` (SQL) rend les arrivées et départs par mois, `src/lib/report-rules.ts` en déduit tout le reste. Abonnés payants seulement : accès offerts, abonnés sans offre et paiements Stripe jamais aboutis exclus. Annuel / 12, trimestriel / 3. Mois à l'heure de Paris. Limite : le passé est valorisé aux prix d'aujourd'hui.
- **« Ce qu'il faut retenir »** : règles fixes, sans IA (`insights`). Rien n'est affirmé sous 20 abonnés, sauf l'évolution du revenu.
- **Cartes** : l'IA choisit dans une liste fermée (indicateur, découpage, période, graphique), Klubo calcule, l'IA commente. Elle ne reçoit que des totaux et le nom des offres. Un nombre absent des chiffres fournis écarte son texte (`inventedNumbers`) : la carte reste alors sans commentaire. Ajouter un indicateur : `METRICS`, `valueOf`, la consigne `PLAN` et les libellés `report.metric.*` et `report.help.*`.
- **Limites** : 12 cartes et 100 analyses par média et par mois (`report_ask`). Un membre en lecture seule voit les cartes sans pouvoir en créer.
- Exige `ANTHROPIC_API_KEY` ; sans elle, tout le reste de la page marche.
