# Lecture des ordonnances manuscrites par IA

Le moteur de lecture intégré au site (Tesseract) lit bien le texte **imprimé**, mais pas l'écriture **à la main**
des médecins. Ce service ajoute une lecture par IA (Google Gemini, modèle de vision) qui sait déchiffrer les
ordonnances manuscrites, puis le site rapproche chaque médicament lu de la base PHARMA MED.

Le site étant publié sur GitHub Pages (sans serveur), la clé de l'IA ne peut pas être mise dans le site :
elle est gardée dans un petit service gratuit chez Cloudflare (`worker.js`).

Tant que ce service n'est pas configuré, le site continue d'utiliser l'ancienne lecture (Tesseract).

## Mise en place (une seule fois, environ 15 minutes, gratuit, sans carte bancaire)

### 1. Créer la clé Gemini (Google)
1. Ouvrir https://aistudio.google.com/apikey et se connecter avec un compte Google (Gmail).
2. Accepter les conditions, puis cliquer **Create API key** (« Créer une clé API »).
3. Copier la clé (elle commence par `AQ.` ou `AIza…`). Ne la publier nulle part.

### 2. Créer le service chez Cloudflare
1. Ouvrir https://dash.cloudflare.com/sign-up et créer un compte gratuit (adresse e-mail + mot de passe).
2. Dans le menu de gauche : **Compute (Workers)** → **Workers & Pages** → **Create** → **Start with Hello World!**
3. Nommer le service `ordonnance-ia`, puis **Deploy**.
4. Cliquer **Edit code**, tout effacer, coller le contenu du fichier `services/ordonnance-ia/worker.js`
   de ce dépôt, puis **Deploy**.
5. Revenir au service → **Settings** → **Variables and Secrets** → **Add** :
   - Type : **Secret** · Name : `GEMINI_API_KEY` · Value : la clé copiée à l'étape 1 → **Deploy**.
6. Copier l'adresse du service, de la forme `https://ordonnance-ia.<votre-compte>.workers.dev`.
   En l'ouvrant dans le navigateur, on doit voir `"configured":true`.

### 3. Brancher le site sur le service
Le service de PHARMA CI (`https://ordonnance-ia.agentfifa7.workers.dev`) est déjà inscrit dans
`src/data/extraction.ts` (`ORDONNANCE_IA_URL`). Pour utiliser une autre adresse sans modifier le code :
1. Sur GitHub, dépôt **Pharma-CI** → **Settings** → **Secrets and variables** → **Actions** → onglet **Variables**
   → **New repository variable**.
2. Name : `ORDONNANCE_IA_URL` · Value : l'adresse copiée à l'étape 2.6 → **Add variable**.
3. Onglet **Actions** → **Publication de l'application (GitHub Pages)** → **Run workflow**.

Après la publication, la page « Envoyer une ordonnance » lit les ordonnances par IA.

## Mettre à jour le service
Quand `worker.js` change dans ce dépôt, il faut recoller le code chez Cloudflare (la clé, elle, est conservée) :
**Workers & Pages** → `ordonnance-ia` → **Edit code** → tout effacer → coller le nouveau `worker.js` → **Deploy**.
L'adresse du service affiche alors le numéro de version (`"version":19`).

## Missions partagées entre patients et agents (base de données)
Sans cette base, une mission n'existe que sur le téléphone du patient : l'agent ne la reçoit pas sur son propre
téléphone. Le même service Cloudflare enregistre les missions dans une base gratuite (Cloudflare D1).

Mise en place (une seule fois) :
1. Cloudflare → **Storage & Databases** → **D1 SQL Database** → **Create** → nom `pharma-ci` → **Create**.
2. **Workers & Pages** → `ordonnance-ia` → **Settings** → **Bindings** → **Add** → **D1 database** :
   Variable name `DB`, base `pharma-ci` → **Add Binding** (ou **Deploy**).
3. **Settings** → **Variables and Secrets** → **Add** : Type **Secret**, Name `AGENT_CODE`, Value : un code choisi
   (au moins 8 caractères), à remettre aux agents → **Deploy**.
4. Recoller la dernière version de `worker.js` (voir « Mettre à jour le service »).
5. L'adresse du service doit afficher `"missions":true` et `"agentCode":true`. La table est créée automatiquement.

Ensuite, chaque agent ouvre `https://www.pharma-ci.org/agent` sur son téléphone, saisit le code agent, puis son nom
et son téléphone. Les missions des patients y apparaissent (actualisation toutes les 8 secondes) ; l'agent en accepte
une, peut appeler le patient (appel, WhatsApp, SMS), et chaque étape remonte chez le patient. Le code de livraison
du patient n'est jamais transmis aux agents : le service le vérifie lui-même.

Les agents enregistrés (nom, téléphone, zone, disponibilité, dernière connexion) sont aussi gardés dans cette base.
L'administration du site (`/admin/agents`, `/admin/missions`) les voit après avoir saisi le même code agent, quel que
soit l'ordinateur ou le téléphone utilisé. Une mission n'est lancée que si le service l'a bien enregistrée ; sinon le
patient voit un message et peut réessayer.

## Espace Admin réservé à l'administratrice
Le bouton **Admin** n'apparaît que sur les appareils où le code administrateur a été saisi. Mise en place (une fois) :
**Settings** → **Variables and Secrets** → **Add** : Type **Secret**, Name `ADMIN_CODE`, Value : un code connu de
l'administratrice seule (différent du code agent, au moins 8 caractères) → **Deploy**. L'adresse du service affiche
alors `"adminCode":true`. Ensuite, ouvrir `https://www.pharma-ci.org/admin` sur son téléphone ou son ordinateur et
saisir ce code : le bouton Admin apparaît sur cet appareil. Ce code vaut aussi code agent (agents et missions de tous
les téléphones). Changer `ADMIN_CODE` chez Cloudflare ferme l'espace Admin sur tous les appareils.

## Assureurs partenaires (« Trouver une assurance »)
Les assureurs partenaires et leurs produits (nom, public visé, coût, prise en charge, plafond, services, conditions)
sont gardés dans la même base. L'administratrice les ajoute dans `https://www.pharma-ci.org/admin/assurances`
(code administrateur requis) ; les patients les voient dans **Assurances → Trouver une assurance**, avec les boutons
Appeler, WhatsApp, e-mail et site de l'assureur. La rubrique `base` du diagnostic compte les `assureurs`.

## Diagnostic
Ouvrir `https://ordonnance-ia.agentfifa7.workers.dev/?diagnostic` : pour chaque modèle Gemini utilisé, la page fait une
petite lecture avec les mêmes réglages qu'une vraie ordonnance et indique si elle réussit (`"ok":true`), en combien de
millisecondes, ou l'erreur rencontrée (clé refusée, quota atteint, modèle introuvable…). La rubrique `available` liste
les modèles « flash » ouverts à la clé. La rubrique `base` compte les missions enregistrées, celles qui attendent
un agent et les agents enregistrés (aucune donnée personnelle).

## Robustesse
- Les modèles travaillent en relais : `gemini-3.5-flash` (bonne lecture de l'écriture manuscrite) démarre seul ;
  `gemini-flash-lite-latest` (très rapide) démarre en secours après 10 s, ou dès que le premier a échoué. La lecture
  du premier est préférée, mais on ne l'attend que 6 s de plus quand le secours a déjà répondu.
  Choix fait d'après le diagnostic : `gemini-3.8-flash` et `gemini-flash-latest` ne répondaient pas.
- Le réglage de réflexion du modèle est limité (plus rapide et plus régulier) ; s'il est refusé, le réglage suivant est essayé.
- La lecture complète ne dépasse jamais 50 s. Côté site, l'attente est limitée à 70 s. En cas d'échec, un message clair
  s'affiche avec les boutons « Relancer la lecture » et « Reprendre la photo ».

## Bon à savoir
- **Coût** : l'offre gratuite de Gemini et celle de Cloudflare suffisent pour démarrer (limites de quelques
  centaines de lectures par jour, susceptibles d'évoluer : voir la console Google AI Studio).
- **Confidentialité** : avec l'offre **gratuite**, Google peut utiliser les images envoyées pour améliorer ses
  modèles. Pour des ordonnances réelles de patients, il est préférable d'activer la facturation sur la clé
  (offre payante, coût très faible par ordonnance), ce qui exclut cet usage. La politique de confidentialité du
  site doit mentionner ce traitement.
- **Qualité** : une photo nette, de face, bien éclairée et en taille originale (pas une miniature WhatsApp) donne
  le meilleur résultat. Le patient vérifie toujours chaque ligne avant de confirmer.
- Le modèle utilisé peut être changé avec la variable `GEMINI_MODEL` (il est alors essayé en premier), par exemple avec un nom de la rubrique `available` du diagnostic.

## Support PHARMA CI (« Contacter le support »)
Les clients (`/support`) et les agents (`/agent/support`) peuvent joindre le service administratif : boutons
WhatsApp, appel et e-mail, et un formulaire de signalement (catégorie, commande concernée, message, téléphone).
Les signalements sont gardés dans la même base (table `tickets`, créée automatiquement). L'administratrice les voit
dans `https://www.pharma-ci.org/admin/support` (code administrateur requis), répond, et change leur statut
(nouveau, en cours, résolu) ; l'auteur voit la réponse dans « Mes signalements » sur son téléphone. Les coordonnées
du service (téléphone, WhatsApp, e-mail, horaires) se règlent sur la même page Admin, sans toucher au code.
La rubrique `base` du diagnostic compte les `signalements` et les `signalementsOuverts`.

## Codes personnels des agents et protections (version 12)
Avant la version 12, tous les agents partageaient le même code (`AGENT_CODE`) : chacun voyait le nom, le téléphone,
l'adresse et l'ordonnance de tous les patients. Désormais :

- **Un code par agent.** L'administratrice crée le code de chaque agent dans `https://www.pharma-ci.org/admin/agents`
  (« Codes personnels des agents » → nom de l'agent → **Créer son code**). Le code s'affiche une seule fois : le noter
  et le donner à l'agent, qui le saisit sur `https://www.pharma-ci.org/agent`. **Désactiver** coupe l'accès d'un seul agent.
- **Transition.** L'ancien code commun `AGENT_CODE` fonctionne tant qu'aucun code personnel n'a été créé ; il est refusé
  dès le premier code personnel. Créer les codes de tous les agents, les leur donner, puis ils remplacent l'ancien code.
- **Données du patient masquées.** Une mission libre montre seulement le quartier approximatif, le budget et la liste
  des médicaments. Le nom, le téléphone, l'adresse et la photo de l'ordonnance n'apparaissent qu'à l'agent qui l'a acceptée.
  Un agent ne peut plus modifier le prix, l'adresse ou les informations du patient, ni le profil d'un autre agent.
- **Limite d'essais.** Après 10 codes faux en 15 minutes depuis la même connexion, les essais sont bloqués 15 minutes.
- **Limites d'usage.** 30 lectures d'ordonnances par heure et par connexion (1 500 par jour au total) ; 10 nouvelles
  commandes par heure et par connexion.
- **Diagnostic réservé.** `https://ordonnance-ia.agentfifa7.workers.dev/?diagnostic=VOTRE_CODE_ADMIN`
  (sans le code, l'adresse affiche seulement la version).

Tests (sur un ordinateur avec Node 22) : `node services/ordonnance-ia/worker.test.mjs`.

## Paiement Wave avant l'achat (version 13)
Un médicament sorti de la pharmacie ne peut pas être rendu : le client paie **avant** l'achat.

1. L'administratrice ajoute son QR code marchand Wave dans `https://www.pharma-ci.org/admin/paiements`
   (photo ou capture d'écran du QR code, nom du marchand, lien de paiement facultatif) → **Enregistrer**.
2. Le client confirme son ordonnance, son adresse et sa position, puis **Continuer vers le paiement Wave**. La mission
   est enregistrée « en attente de paiement » : **aucun agent ne la voit**.
3. Le client scanne le QR code, paie le montant affiché, puis colle la référence de sa transaction Wave → **J'ai payé**.
4. L'administratrice retrouve ce paiement dans Wave Business (montant et référence), puis appuie sur **Paiement reçu**
   dans Admin → Paiements Wave. La mission part alors chez les agents. **Paiement introuvable** prévient le client.

Seule l'administratrice (code ADMIN_CODE) peut passer une mission de « en attente de paiement » à « payée » : ni le
client ni un agent ne le peuvent. Le diagnostic compte les `paiementsAVerifier`.

## Comptes de connexion (version 14)
Patients, agents et administration se connectent avec **leur numéro de téléphone ivoirien et leur mot de passe**
(tables `users` et `sessions` de la base D1, créées toutes seules ; mots de passe protégés par PBKDF2, jamais stockés en clair).

- **Patient** : bouton **Se connecter** en haut du site → **Créer un compte** (nom, numéro, mot de passe). Ses commandes
  sont rattachées à son compte et réapparaissent s'il se connecte sur un autre téléphone.
- **Administratrice** : `https://www.pharma-ci.org/admin` → onglet **Créer le compte admin** : code administrateur
  (ADMIN_CODE) + numéro + mot de passe. Ensuite : connexion avec le numéro et le mot de passe. Le même onglet permet de
  choisir un nouveau mot de passe en cas d'oubli (il faut le code administrateur).
- **Agent** : l'administratrice crée son **code d'activation** dans Admin → Agents. L'agent ouvre
  `https://www.pharma-ci.org/agent` → **Première connexion** : code + numéro + mot de passe. Le code ne sert qu'une fois ;
  ensuite l'agent se connecte avec son numéro et son mot de passe. Désactiver l'agent (Admin → Agents) coupe son accès.
- **Mot de passe oublié** (patient ou agent) : Admin → **Comptes** → **Mot de passe provisoire**, à donner à la personne
  par téléphone ; elle le change ensuite dans son profil. Admin → Comptes permet aussi de désactiver un compte.

Pas de SMS de vérification (service payant) : le numéro n'est pas vérifié à l'inscription.
Limites : 5 comptes créés par heure et par connexion ; 10 mots de passe ou codes faux en 15 minutes bloquent 15 minutes.

## Avis et notes des pharmacies (version 15)
Les clients connectés (compte patient) notent une pharmacie de 1 à 5 étoiles, avec un commentaire facultatif, sur sa fiche
(`/pharmacies/:id`). Un seul avis par compte et par pharmacie (il peut le modifier ou le retirer). Le public voit le prénom
et l'initiale du nom, jamais le numéro de téléphone. Les étoiles apparaissent aussi dans l'annuaire.

Modération : **Admin → Avis clients** (`/admin/avis`). Les avis sont publiés tout de suite ; un visiteur peut « Signaler »
un avis, qui remonte en tête de la liste. L'administration peut le masquer, le republier ou le supprimer.
Nouvelle table D1 `reviews`, créée automatiquement. Aucun nouveau secret.

## Comptes créés par l'administration, déconnexion générale (version 16)
- **Agents** : c'est l'administratrice qui crée leur compte, dans Admin → Comptes (ou Admin → Agents) : nom + numéro.
  Un mot de passe provisoire s'affiche une fois ; l'agent se connecte sur `/agent` avec son numéro et ce mot de passe,
  puis le change dans « Mon compte ». (L'ancienne activation par code reste acceptée par le service.)
- **Administration** : même formulaire, type « Administration » (pour une autre personne de l'équipe).
- **Patients** : ils créent eux-mêmes leur compte (« Se connecter » → « Créer un compte »).
- **Déconnecter tout le monde** : bouton rouge dans Admin → Comptes. Toutes les connexions sont fermées sur tous les
  téléphones, sauf celle de l'administratrice qui appuie.

## Effacer des comptes (version 17)
Admin → Comptes :
- **Supprimer** sur une ligne : supprime ce compte pour de bon (ses avis aussi ; un agent perd son accès).
- **Tout effacer sauf l'administration** (en bas, en rouge) : tapez EFFACER puis **Tout effacer**. Supprime tous les comptes
  patients et agents ; case cochée par défaut : supprime aussi toutes les commandes et tous les signalements au support
  (données d'essai). Les comptes administration restent. L'ancien code commun des agents reste refusé.

## Missions effacées partout (version 18)
- Admin → **Missions**, tout en bas : **Effacer toutes les missions** (tapez EFFACER). Les comptes ne sont pas touchés.
- Après un effacement (ce bouton ou « Tout effacer » avec la case cochée), le service publie la date d'effacement : chaque
  téléphone (patient, agent, admin) retire ses copies des missions dans la minute, et les ordonnances liées redeviennent utilisables.
  Une mission que le service ne connaît plus (réponse 404) disparaît aussi du téléphone du patient.

## Facture plus chère que l'estimation et remboursements (version 19)
**À coller chez Cloudflare avant de publier le site** : sans cette version, la référence du second paiement est perdue.

- **Différence de prix** : quand la facture dépasse l'estimation, l'agent ne peut pas livrer. Le patient paie la différence
  par Wave et donne la référence, ou refuse (la mission est annulée). Le paiement apparaît dans Admin → Paiements Wave
  (« Différence de prix ») ; **Paiement reçu** autorise la livraison.
- **Remboursements** (Admin → Missions) : tout ce que le patient a payé si la mission est annulée, médicaments compris ;
  le trop-perçu si la facture est inférieure à l'estimation. Renvoyer l'argent depuis Wave, puis **Marquer remboursé**.
- **Protections** : le patient peut seulement annuler sa mission, et seulement avant l'achat ; il ne peut plus la remettre en
  « payée » après l'avoir annulée. Une facture déposée ne peut plus être modifiée.
