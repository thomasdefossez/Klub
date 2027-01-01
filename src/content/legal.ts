// BROUILLONS à faire valider par un juriste. Texte de référence en français seulement.
// [[…]] = information ou décision qui manque, surlignée sur la page. Ne rien inventer à leur place.
// Ne décrire que ce que l'application fait vraiment : tout changement de prestataire, de cookie ou de durée se répercute ici.

export type Block = string | { list: string[] } | { head: string[]; rows: string[][] };
export type Section = { id: string; title: string; blocks: Block[] };
export type LegalDoc = { updated: string; intro: string; sections: Section[] };

const EDITOR = "[[raison sociale]], [[forme juridique et capital]], immatriculée sous le numéro [[SIREN et RCS]], dont le siège est situé [[adresse du siège]]";
const CONTACT = "[[adresse e-mail de contact]]";

export const TERMS: LegalDoc = {
  updated: "2026-12-24",
  intro: "Ces conditions s’appliquent entre l’éditeur de Klubo et chaque organisation qui ouvre un compte pour vendre et gérer ses abonnements.",
  sections: [
    {
      id: "editeur",
      title: "Qui édite Klubo",
      blocks: [
        `Klubo est édité par ${EDITOR}. Directeur de la publication : [[nom]]. Numéro de TVA : [[numéro de TVA]].`,
        `Contact : ${CONTACT}, [[téléphone]].`,
        "L’application est hébergée par Vercel Inc. ([[adresse et téléphone de l’hébergeur]]). Sa base de données est hébergée à Paris par Supabase.",
      ],
    },
    {
      id: "mots",
      title: "Les mots utilisés",
      blocks: [
        {
          list: [
            "« Klubo » désigne le service et, selon le contexte, la société qui l’édite.",
            "« Client » désigne l’organisation qui ouvre un compte Klubo : média, application, club, association, etc.",
            "« Utilisateur » désigne une personne de l’équipe du Client qui a accès à ce compte.",
            "« Abonné » désigne une personne abonnée à une offre du Client.",
          ],
        },
      ],
    },
    {
      id: "service",
      title: "Ce que fait le service",
      blocks: [
        "Klubo permet au Client de créer ses formules, de publier une page d’abonnement, de réserver des contenus à ses Abonnés, de suivre ses abonnements et d’envoyer les e-mails qui y sont liés. Des options peuvent s’y ajouter.",
        "Klubo évolue. Une modification qui retire une fonction importante est annoncée au Client [[délai de préavis]] à l’avance.",
        "Klubo ne garantit pas un service sans interruption ni erreur. Engagement de disponibilité et délais de support : [[à décider, ou indiquer qu’il n’y en a pas]].",
      ],
    },
    {
      id: "compte",
      title: "Ouvrir et gérer un compte",
      blocks: [
        "Klubo s’adresse aux professionnels et aux organisations. La personne qui crée le compte déclare avoir le pouvoir d’engager le Client.",
        "Le Client fournit des informations exactes, protège ses accès et choisit le rôle de chaque Utilisateur. Il répond de ce que ses Utilisateurs font dans le service, et prévient Klubo sans attendre s’il soupçonne un accès non autorisé.",
      ],
    },
    {
      id: "client",
      title: "Ce qui revient au Client",
      blocks: [
        "Le Client vend ses abonnements en son nom. Klubo n’est pas partie au contrat entre le Client et l’Abonné. Le Client est donc responsable :",
        {
          list: [
            "de ses offres, de ses prix, de ses contenus et de sa TVA ;",
            "de ses propres conditions de vente, de sa politique de confidentialité et de l’information de ses Abonnés, y compris sur la résiliation et le droit de rétractation ;",
            "du respect des règles applicables à son activité, à ses e-mails et aux cookies posés sur son site ;",
            "de l’installation du paywall. Pour protéger réellement un article, le site du Client doit le couper côté serveur.",
          ],
        },
      ],
    },
    {
      id: "usages",
      title: "Ce qui est interdit",
      blocks: [
        "Il est interdit d’utiliser Klubo pour une activité illégale, de tenter d’accéder aux données d’un autre Client, de contourner les limites ou la sécurité du service, d’en perturber le fonctionnement, ou de le revendre sans accord écrit.",
      ],
    },
    {
      id: "paiements",
      title: "Les paiements des Abonnés",
      blocks: [
        "Les paiements passent par Stripe ou, au choix du Client, par Stancer et, si le Client l’ajoute, par PayPal, sur les comptes que le Client y a ouverts. L’argent des Abonnés va directement sur ces comptes : Klubo ne l’encaisse pas et ne prélève pas de commission dessus.",
        "Le Client accepte les conditions de ces prestataires et paie leurs frais. Pour PayPal et Stancer, il confie à Klubo les clés de son compte, que Klubo n’utilise que pour ses abonnements ; il peut les retirer. Avec Stancer, Klubo demande chaque échéance pour le compte du Client. Les remboursements, les litiges et les paiements refusés relèvent de sa relation avec ces prestataires et avec ses Abonnés.",
        "Si le Client propose le don sur sa page, il annonce à quoi l’argent servira et s’y tient. Il répond du traitement fiscal des dons. S’il choisit de délivrer lui-même des reçus fiscaux, il déclare en avoir le droit : Klubo les prépare et les envoie en son nom, sans vérifier ce droit.",
      ],
    },
    {
      id: "prix",
      title: "Le prix de Klubo",
      blocks: [
        "Le prix dépend du nombre d’abonnés actifs du Client. La grille est affichée sur la page d’accueil et dans l’espace du Client. Les prix sont hors taxes, en euros.",
        "Une facture est établie chaque mois, avec les abonnés actifs et les options, puis réglée par prélèvement automatique sur le moyen de paiement enregistré.",
        "Une option activée en cours de mois est facturée au prorata, avec la facture du mois suivant. Une option arrêtée reste ouverte et due jusqu’à la fin du mois.",
        "Un nouveau prix s’applique au plus tôt le premier jour du mois suivant. Le Client en est informé [[délai de préavis]] à l’avance et peut résilier avant son entrée en vigueur.",
        "En cas de retard de paiement, des pénalités au taux de [[taux]] et l’indemnité forfaitaire de recouvrement de 40 € prévue par le Code de commerce sont dues.",
      ],
    },
    {
      id: "suspension",
      title: "La suspension du compte",
      blocks: [
        "Klubo peut suspendre un compte en cas d’impayé, d’usage interdit ou de risque pour la sécurité, après en avoir informé le Client [[délai]] à l’avance, sauf urgence.",
        "Pendant la suspension, la page du Client ne prend plus de nouveaux Abonnés et Klubo ne facture rien. Les Abonnés actuels gardent leur accès.",
      ],
    },
    {
      id: "fin",
      title: "La durée et la fin du contrat",
      blocks: [
        `Le contrat commence à la création du compte, sans durée minimale. Le Client peut y mettre fin en écrivant à ${CONTACT}, avec effet [[à la fin du mois en cours, ou autre préavis]]. Klubo peut y mettre fin avec un préavis de [[délai]].`,
        "Si l’une des parties manque gravement à ses obligations et ne corrige pas la situation dans les [[délai]] suivant un avertissement écrit, l’autre peut mettre fin au contrat.",
        "Avant la fermeture, le Client peut demander une copie de ses données. Le format, le délai et la date d’effacement sont les suivants : [[à décider]]. Les abonnements en cours se trouvent sur les comptes Stripe et PayPal du Client, ou sont tenus par Klubo pour ceux payés par Stancer : il lui revient de les poursuivre ou de les arrêter.",
      ],
    },
    {
      id: "propriete",
      title: "La propriété et la confidentialité",
      blocks: [
        "Klubo reste propriétaire du service, de son code et de sa marque. Le Client reçoit le droit de l’utiliser pendant la durée du contrat.",
        "Le Client reste propriétaire de ses contenus, de sa marque et de ses données. Il autorise Klubo à les utiliser uniquement pour fournir le service.",
        "Chaque partie garde confidentielles les informations non publiques reçues de l’autre. Klubo ne cite pas le Client comme référence sans son accord.",
      ],
    },
    {
      id: "responsabilite",
      title: "La responsabilité",
      blocks: [
        "Chaque partie répond des dommages directs causés par ses manquements. Klubo ne répond pas d’une panne d’un prestataire que le Client a choisi ou accepté, comme Stripe, Stancer ou PayPal, ni d’un usage du service contraire à ces conditions.",
        "La responsabilité totale de Klubo est limitée à [[plafond, par exemple les sommes payées sur les 12 derniers mois]]. Cette limite ne s’applique pas dans les cas où la loi l’interdit, notamment en cas de faute lourde ou intentionnelle ou de dommage corporel.",
        "Aucune partie n’est responsable d’un retard dû à un cas de force majeure.",
      ],
    },
    {
      id: "donnees",
      title: "Annexe : accord de traitement des données",
      blocks: [
        "Pour les données des Abonnés, le Client est responsable de traitement et Klubo est son sous-traitant, au sens de l’article 28 du RGPD. Cette annexe s’applique tant que Klubo détient ces données.",
        {
          head: ["Élément", "Description"],
          rows: [
            ["Objet", "Gérer les abonnements du Client et l’accès à ses contenus."],
            ["Opérations", "Collecte, enregistrement, consultation, envoi d’e-mails, anonymisation, effacement."],
            ["Personnes", "Abonnés du Client, lecteurs inscrits à son infolettre, donateurs."],
            ["Données", "Identité, e-mail, adresse postale, abonnement, paiements (sans numéro de carte), activité de lecture si le lecteur l’accepte (pages, clics, origine, appareil, navigateur), remise des e-mails, échanges avec l’assistant et l’équipe du Client."],
            ["Durée", "Celle du contrat, avec les durées plus courtes indiquées dans la politique de confidentialité."],
          ],
        },
        "Klubo s’engage à :",
        {
          list: [
            "traiter ces données uniquement sur instruction écrite du Client, dont ce contrat et les réglages du service font partie, et le prévenir si une instruction lui paraît contraire au RGPD ;",
            "réserver l’accès à des personnes tenues à la confidentialité ;",
            "protéger les données par des mesures adaptées au risque ;",
            "aider le Client à répondre aux demandes de ses Abonnés et à remplir ses obligations de sécurité, d’analyse d’impact et de notification ;",
            "prévenir le Client dans les meilleurs délais après avoir pris connaissance d’une violation de données ;",
            "à la fin du contrat, rendre ou effacer les données, au choix du Client, sauf si la loi impose de les garder ;",
            "fournir au Client les informations qui démontrent le respect de ces obligations, et permettre des audits dans les conditions suivantes : [[préavis, fréquence et frais]].",
          ],
        },
        "Le Client autorise Klubo à faire appel aux prestataires listés dans la politique de confidentialité. Klubo leur impose des obligations équivalentes, reste responsable de leur travail et annonce tout ajout ou remplacement [[délai]] à l’avance, pour que le Client puisse s’y opposer.",
        "Quand un prestataire traite des données hors de l’Union européenne, le transfert repose sur une garantie prévue par le RGPD : [[garantie à vérifier pour chaque prestataire]].",
      ],
    },
    {
      id: "divers",
      title: "Les changements et les litiges",
      blocks: [
        "Klubo peut modifier ces conditions. Le Client en est informé par e-mail [[délai]] avant leur entrée en vigueur et peut résilier s’il les refuse.",
        "Ces conditions sont soumises au droit français. Les parties cherchent d’abord un accord amiable. À défaut, le litige est porté devant [[tribunal compétent]].",
      ],
    },
  ],
};

export const PRIVACY: LegalDoc = {
  updated: "2026-12-24",
  intro: "Cette page explique quelles données personnelles Klubo utilise, pourquoi, avec qui et pendant combien de temps.",
  sections: [
    {
      id: "qui",
      title: "Qui est responsable de vos données",
      blocks: [
        `Klubo est édité par ${EDITOR}. Pour toute question sur vos données : ${CONTACT}. Délégué à la protection des données : [[nom et contact, ou indiquer qu’il n’y en a pas]].`,
        {
          list: [
            "**Vous avez un compte Klubo** pour gérer des abonnements : Klubo est responsable de vos données de compte.",
            "**Vous êtes abonné à un média ou à une organisation** qui utilise Klubo : c’est cette organisation qui est responsable de vos données. Klubo les traite pour elle. Adressez-vous d’abord à elle ; si vous nous écrivez, nous lui transmettons votre demande.",
          ],
        },
      ],
    },
    {
      id: "compte",
      title: "Si vous avez un compte Klubo",
      blocks: [
        {
          head: ["Données", "Pourquoi", "Base légale"],
          rows: [
            ["Prénom, e-mail, mot de passe (enregistré sous forme illisible) ou connexion Google", "Créer votre compte et vous connecter", "Contrat"],
            ["Nom de l’organisation, raison sociale, SIREN et numéro de TVA, réglages, logo, rôle de chaque membre de l’équipe", "Fournir le service", "Contrat"],
            ["Factures Klubo et libellé du moyen de paiement (jamais le numéro complet)", "Facturer le service", "Contrat et obligation comptable"],
            ["Journal des actions sensibles, données techniques de connexion", "Protéger les comptes et comprendre un incident", "Intérêt légitime : la sécurité"],
            ["Description que vous écrivez pour créer votre page avec l’IA", "Proposer des couleurs et des textes", "Contrat"],
            ["Questions que vous posez dans le Reporting, avec les totaux qui y répondent (jamais le nom ni l’e-mail d’un abonné)", "Créer et commenter vos graphiques avec l’IA", "Contrat"],
          ],
        },
        "Les outils gratuits de la page Goodies & Tools calculent tout dans votre navigateur : vos chiffres ne nous sont pas envoyés.",
      ],
    },
    {
      id: "abonne",
      title: "Si vous êtes abonné à un de nos clients",
      blocks: [
        "Pour le compte de cette organisation, Klubo peut traiter :",
        {
          list: [
            "votre prénom, votre nom, votre e-mail et, si elle est renseignée, votre adresse postale. Si votre abonnement comprend le papier : les numéros envoyés, vos dates d’absence, votre porteur s’il y en a un, et les numéros non reçus ou non livrés ;",
            "votre formule, ses dates, son état et vos paiements. Le numéro de votre carte est saisi chez Stripe, Stancer ou PayPal et n’arrive jamais chez Klubo ;",
            "quand vous êtes reconnu comme abonné : les articles lus, les paywalls affichés, vos connexions et le site d’où vous venez (son nom de domaine seulement) ;",
            "vos questions à l’assistant et à l’équipe, si l’organisation propose ces services ;",
            "votre e-mail d’inscription à l’infolettre, avec la phrase acceptée, la date et la page. Il n’entre dans la liste qu’après votre confirmation ;",
            "si vous offrez un article à un ami : la date, une empreinte de l’article et le nombre d’amis qui l’ont ouvert. Si un abonné vous a offert un article : votre e-mail, comme pour l’infolettre, et une empreinte de cet e-mail, pour compter les lecteurs du lien et les abonnements qui suivent ;",
            "si vous faites un don : son montant et sa date. Votre e-mail sert à vous remercier, puis reste chez Stripe : Klubo ne le garde pas. Si c’est celui de votre abonnement, l’organisation voit ce don sur votre fiche d’abonné. Si vous demandez un reçu fiscal : votre nom et votre adresse, que la loi oblige l’organisation à conserver.",
          ],
        },
        "Si vous n’êtes pas connecté, le nombre d’articles offerts déjà lus est gardé dans un cookie de votre navigateur, avec les articles qu’un abonné vous a offerts. Klubo n’en garde pas de copie.",
      ],
    },
    {
      id: "ia",
      title: "L’intelligence artificielle",
      blocks: [
        "L’assistant de l’espace abonné répond grâce à Claude, le modèle d’Anthropic. Il reçoit votre question, l’état de votre abonnement, les montants, les dates et l’expiration de votre carte. Klubo ne lui transmet ni votre nom, ni votre e-mail, ni les chiffres de votre carte : évitez de les écrire dans votre question.",
        "L’assistant ne modifie rien et ne prend aucune décision à votre place. Il peut se tromper.",
        "Une organisation peut aussi relier son propre assistant (Claude ou ChatGPT) à son espace Klubo, en lecture seule. Selon son choix, il lit ses chiffres seuls, ou aussi le nom, l’e-mail, l’abonnement, les paiements et les demandes de ses abonnés. Jamais les adresses postales. L’organisation choisit cet assistant et répond de son usage.",
      ],
    },
    {
      id: "prestataires",
      title: "Avec qui les données sont partagées",
      blocks: [
        "Klubo ne vend pas les données personnelles. Elles sont accessibles aux personnes autorisées de l’organisation concernée, à celles de Klubo quand leur travail l’exige, et aux prestataires suivants :",
        {
          head: ["Prestataire", "Rôle", "Lieu"],
          rows: [
            ["Supabase", "Base de données, comptes et connexion", "Base de données à Paris"],
            ["Vercel", "Hébergement de l’application", "Application exécutée à Paris, société américaine"],
            ["Stripe", "Paiements et factures", "[[à vérifier]]"],
            ["Stancer", "Paiements par carte, si l’organisation l’a choisi à la place de Stripe", "[[à vérifier]]"],
            ["PayPal", "Paiements, si l’organisation le propose et que vous le choisissez", "[[à vérifier]]"],
            ["Brevo", "Envoi des e-mails", "[[à vérifier]]"],
            ["Resend", "Envoi des e-mails, si Klubo l’utilise à la place de Brevo", "Envoi possible depuis l’Irlande, données conservées aux États-Unis"],
            ["Anthropic", "Assistant, création de page et analyses du Reporting par IA", "Traitement non garanti dans l’Union européenne"],
            ["Google", "Connexion avec un compte Google, si vous la choisissez", "[[à vérifier]]"],
            ["IGN (Géoplateforme)", "Vérification d’une adresse postale. Pour les tournées de portage : position des adresses, trajet et fond de carte. Tout est envoyé sans nom ni e-mail ; pour le fond de carte, l’IGN reçoit l’adresse IP du membre de l’équipe qui regarde la carte", "France"],
          ],
        },
        "Certains de ces prestataires peuvent traiter des données hors de l’Union européenne. Garantie applicable à chacun : [[clauses contractuelles types ou Data Privacy Framework, à vérifier dans chaque contrat]].",
        "Klubo peut aussi devoir communiquer des données à une autorité quand la loi l’y oblige.",
      ],
    },
    {
      id: "durees",
      title: "Combien de temps elles sont gardées",
      blocks: [
        {
          head: ["Données", "Durée"],
          rows: [
            ["Navigation des abonnés qui l’ont acceptée (articles, paywalls, clics, origine, type d’appareil, navigateur) et connexions", "12 mois"],
            ["Suivi des e-mails envoyés aux abonnés (type, date, reçu ou en erreur ; jamais l’ouverture)", "Durée du contrat, puis [[durée à fixer]]"],
            ["Échanges avec l’assistant", "30 jours chez Klubo"],
            ["Données reçues par Anthropic", "30 jours"],
            ["Demandes envoyées à l’équipe d’un client", "12 mois"],
            ["Journal des lectures faites par l’assistant d’une organisation (qui, quand, quel type de donnée)", "12 mois"],
            ["Nom et adresse de chaque exemplaire papier envoyé", "12 mois"],
            ["Nom des porteurs et leurs relevés", "Durée du contrat, puis [[durée à fixer]]"],
            ["Adresses de l’infolettre", "3 ans ; 7 jours sans confirmation"],
            ["Articles offerts par un abonné à un ami, et empreinte de l’e-mail de l’ami", "12 mois"],
            ["Compte Klubo et fiches d’abonnés", "Durée du contrat, puis [[durée à fixer]]"],
            ["Journal des actions sensibles et codes de connexion", "[[durée à fixer]]"],
            ["Reçus fiscaux des dons (nom et adresse du donateur, montant)", "6 ans après l’année du reçu"],
            ["Factures", "[[durée comptable légale à confirmer]]"],
          ],
        },
        "Quand un abonné est anonymisé, son identité, son adresse, sa navigation et ses échanges sont effacés. Ses paiements et ses dons restent, sans son nom. Un reçu fiscal déjà établi est gardé, comme la loi le demande.",
      ],
    },
    {
      id: "cookies",
      title: "Les cookies",
      blocks: [
        "Klubo n’utilise ni cookie publicitaire ni outil de mesure d’audience.",
        {
          head: ["Cookie", "À quoi il sert", "Durée"],
          rows: [
            ["NEXT_LOCALE", "Garder votre langue", "1 an"],
            ["Cookies de session (sb-…)", "Rester connecté à votre compte Klubo", "[[à vérifier dans Supabase]]"],
            ["klubo_reader_…", "Rester connecté à votre espace abonné", "1 heure"],
            ["klubo_token", "Sur le site du média : reconnaître un abonné", "30 jours"],
            ["klubo_visitor", "Sur le site du média : compter les articles offerts, et rouvrir ceux reçus d’un abonné (30 jours)", "1 an, compteur remis à zéro chaque mois"],
          ],
        },
        "Les deux derniers sont posés sur le site du média, qui doit les mentionner dans sa propre information. Accord préalable nécessaire ou non : [[à trancher par le juriste]].",
      ],
    },
    {
      id: "securite",
      title: "Comment elles sont protégées",
      blocks: [
        {
          list: [
            "Les échanges avec Klubo sont chiffrés (HTTPS).",
            "La base de données sépare les clients : chacun n’a accès qu’à ses propres abonnés.",
            "Chaque membre d’une équipe a un rôle, qui limite ce qu’il peut faire.",
            "Les actions sensibles sont enregistrées dans un journal.",
          ],
        },
        "Aucun système n’est sans risque. En cas de violation de données, Klubo prévient les personnes et les autorités concernées comme le prévoit le RGPD.",
      ],
    },
    {
      id: "droits",
      title: "Vos droits",
      blocks: [
        "Vous pouvez demander à consulter vos données, à les corriger, à les effacer, à en limiter l’usage, à les récupérer, ou vous opposer à leur utilisation. Quand un usage repose sur votre accord, vous pouvez le retirer à tout moment. Vous pouvez aussi donner des consignes sur vos données après votre décès.",
        `Écrivez à ${CONTACT} pour un compte Klubo, ou à l’organisation à laquelle vous êtes abonné. La réponse arrive en principe sous un mois.`,
        "Si la réponse ne vous convient pas, vous pouvez saisir la CNIL, sur cnil.fr.",
      ],
    },
    {
      id: "changements",
      title: "Les changements de cette page",
      blocks: ["La date de mise à jour figure en haut de la page. Un changement important est annoncé par e-mail aux titulaires d’un compte Klubo."],
    },
  ],
};
