# Architecture de Piston web

Ce document décrit comment la version web est construite. L'usage, l'installation et la mise en ligne
sont dans le [README](README.md).

## Technologies utilisées

| Domaine | Technologie | Usage |
|---|---|---|
| Interface | HTML5, CSS3, design system Nexus | Une seule page, avec la feuille de style, les polices et `champs.js` de l'application de bureau. |
| Navigateur | JavaScript (modules ES) | Toute la logique de l'application, sans framework ni étape de construction. |
| Chiffrement | Web Crypto : PBKDF2-SHA256, HKDF, AES-GCM 256 | Clés et coffre, dans le navigateur. |
| API du navigateur | Fetch, IndexedDB, `sessionStorage`, Compression Streams | Appels réseau, reprise après rechargement, compression du coffre, lecture et écriture de fichiers Word. |
| Bibliothèque embarquée | pdf.js 6.5 (`pdfjs-dist`, Apache 2.0) | Lire un CV en PDF ; la seule dépendance tierce. |
| Serveur | PHP 8.2 ou plus, PDO, cURL | L'API et le relais, sans Composer. |
| Mots de passe | Argon2id | Empreinte des clés d'accès et de récupération. |
| Serveur web | Apache (`mod_rewrite`, `mod_headers`) | HTTPS, réécriture vers l'API, en-têtes de sécurité. |
| Base de données | MariaDB 10.6 ou plus ; SQLite pour les tests | Comptes, coffres chiffrés, sessions, limites de débit. |
| IA | Claude (Anthropic), ChatGPT (OpenAI), Gemini (Google), Grok (xAI) | Appelés par le navigateur avec la clé de la personne. |
| Essai en local | Docker Compose (PHP 8.3 + Apache, MariaDB 11.4) | Reproduit un hébergement mutualisé. |
| Tests | Node 22 (`node --test`), PHP en ligne de commande, PowerShell | Navigateur, serveur et essai de l'API. |
| Outils | Python (avec Jinja2), PHP | Export du profil depuis le bureau ; installation, préparation et purge. |

## L'idée

Piston web fait dans le navigateur ce que l'application de bureau fait sur l'ordinateur. Le serveur ne
sert qu'à trois choses : ouvrir une session, garder un bloc chiffré par personne et relayer quelques
sites d'emploi que le navigateur ne peut pas lire lui-même.

```
Navigateur (JavaScript, modules ES, sans étape de construction)
 ├─ écrans            app.js, views*.js
 ├─ métier            profile, career, listings, evaluation, application_package
 ├─ IA                engine ─► redactor ─► ai ──────────────► fournisseur d'IA (clé de la personne)
 └─ coffre            vault ─► crypto, session_resume
          │
          │ HTTPS, JSON, cookie de session
          ▼
Serveur (PHP 8.2+, sans Composer)
 public/index.php ─► Api ─► Accounts · Sessions · Vault · RateLimiter · Relay ──► sites d'emploi
                                          │
                                          ▼
                                   MariaDB (SQLite dans les tests)
```

Trois principes expliquent la plupart des choix :

1. **Le serveur ne lit rien.** Le chiffrement et le déchiffrement se font dans le navigateur. Profil,
   CV, annonces, dossiers et clés d'IA ne sont que du texte chiffré pour le serveur.
2. **Aucune dépendance à installer.** Ni Composer, ni npm, ni empaqueteur : les fichiers du dépôt sont
   ceux qui sont servis. Seul pdf.js est embarqué, dans `public/vendor/pdfjs/`.
3. **Une seule définition avec le bureau.** Le profil, les règles du pré-tri, les consignes du dossier,
   le design system et les modèles Word viennent de `src/jobsearch/`.

## Les dossiers

| Chemin | Contenu | Accessible depuis le web |
|---|---|---|
| `public/` | Racine du site : pages, JavaScript, modèles Word, pdf.js, `index.php`. | oui |
| `server/` | Classes PHP (`Piston\…`), chargées par `bootstrap.php`. | non |
| `sql/schema.sql` | Schéma de la base. | non |
| `tools/` | Préparer, installer, purger, exporter le profil, essayer l'API. | non |
| `tests/` | Tests PHP (`run.php`) et JavaScript (`js/`). | non |
| `docker/`, `docker-compose.yml` | Essai en local, comme un hébergement mutualisé. | non |
| `config.php` | Secrets de l'installation (copie de `config.example.php`), jamais dans le dépôt. | non |

## Le navigateur

### Les couches

Les écrans appellent le métier, jamais l'inverse. Les modules métier ne touchent pas au DOM, ce qui
permet de les tester avec Node.

| Module | Rôle | Équivalent sur le bureau |
|---|---|---|
| `app.js` | Point d'entrée : écrans du compte, navigation par l'ancre (`#/…`), formulaires, inactivité. | `web/app.py` |
| `views.js`, `views_career.js`, `views_listings.js` | Dessin des vues par le DOM, avec les composants Nexus. | gabarits Jinja |
| `profile.js` | « Ma recherche » : lecture, contrôle et enregistrement du profil. | `profil.py` |
| `career.js` | « Ton parcours » : import du CV, entretien, base d'expérience. | `parcours.py` |
| `document_reader.js` | Texte d'un CV (PDF, Word, texte collé), lu dans le navigateur. | |
| `listings.js` | Recherche, doublons, pré-tri, décisions. | `sources/`, `fingerprint.py`, `ingest.py`, `prefilter.py` |
| `evaluation.js` | Note d'adéquation d'une annonce. | `evaluation.py`, `adequation.py` |
| `application_package.js`, `word.js` | Analyse, CV et lettre ; fabrication des fichiers Word. | `dossier.py` |
| `engine.js` | Seul passage vers l'IA. | `moteur.Protege` |
| `redactor.js` | Remplace les coordonnées par des balises avant l'envoi. | `confidentialite.py` |
| `ai.js` | Les quatre fournisseurs : formats d'appel, test d'une clé, choix du modèle. | |
| `vault.js`, `crypto.js`, `session_resume.js` | Coffre, chiffrement, reprise après un rechargement. | |
| `api.js` | Les appels à `/api/…`. | |
| `legal.js` | Identité de l'exploitant dans les pages légales. | |
| `definitions.js` | **Généré** par `tools/export_profile.py` ; ne pas modifier à la main. | |

Les données de la personne sont écrites dans la page par `textContent` et par le DOM, jamais par
`innerHTML`.

### Le coffre et les clés

```
mot de passe ── PBKDF2-SHA256 (sel, itérations) ──► clé maîtresse ── HKDF ─┬─► clé d'accès   (envoyée au serveur)
                                                                          └─► clé d'emballage (ne sort pas)

clé du coffre (AES-GCM 256, tirée au hasard)
 ├─ chiffrée par la clé d'emballage du mot de passe      ──► comptes.cle_mdp
 ├─ chiffrée par la clé d'emballage de récupération      ──► comptes.cle_recup
 └─ chiffre le contenu du coffre                         ──► coffres.contenu
```

Changer de mot de passe ne rechiffre que la clé du coffre, pas les données. La clé de récupération
est affichée une seule fois ; sans elle et sans le mot de passe, les données sont perdues.

`Session` (`vault.js`) tient le coffre ouvert en mémoire. Chaque écriture envoie la version lue ; si le
serveur répond 409 (un autre appareil a écrit entre-temps), le coffre distant est relu puis fusionné à
trois voies (distant, local, dernière version commune) avant un nouvel envoi.

`SessionResume` évite de redemander le mot de passe après un rechargement : la clé du coffre est rangée
dans `sessionStorage`, chiffrée par une clé non exportable gardée dans IndexedDB, et n'est reprise que
si la session du serveur est encore ouverte. Après 30 minutes d'inactivité, tout est oublié.

### Un appel à l'IA, de bout en bout

1. Un module métier (par exemple `evaluation.js`) compose une tâche : consigne, données, schéma JSON
   attendu.
2. `engine.js` prend le fournisseur et la clé choisis dans le coffre.
3. `redactor.js` remplace nom, adresses, téléphones et liens par des balises.
4. `ai.js` appelle le fournisseur directement depuis le navigateur.
5. Au retour, les balises reprennent leur valeur, la réponse est ramenée à la forme du schéma et les
   jetons consommés sont notés dans le coffre.

Le serveur de Piston n'intervient pas. La politique de sécurité du contenu (`public/.htaccess`) limite
les connexions sortantes à Piston et aux quatre fournisseurs.

### Une recherche d'annonces

1. `listings.js` compose une requête par intitulé visé et par site (Job-Room, jobup.ch, jobs.ch).
2. Chaque requête passe par `POST /api/relais`, à raison d'une toutes les 0,8 s au plus.
3. Les annonces sont converties dans une forme commune, dédoublonnées par empreinte (employeur et
   intitulé, comme sur le bureau) et pré-triées.
4. Elles sont rangées dans le coffre, au plus 2000.

## Le serveur

`public/index.php` est le seul point d'entrée de l'API : il charge la configuration, construit la
requête et la confie à `Api`, qui vérifie les protections puis choisit la route.

| Classe | Rôle |
|---|---|
| `Api` | Routes, protections communes, traduction des erreurs en réponses JSON. |
| `Request`, `Response` | La requête reçue et la réponse rendue. |
| `Validator` | Forme des valeurs reçues. |
| `Accounts` | Comptes, empreintes Argon2id des clés d'accès, paramètres de dérivation. |
| `Sessions` | Jeton aléatoire en cookie ; la base n'en garde que l'empreinte. |
| `Vault` | Lecture et écriture versionnée du bloc chiffré. |
| `RateLimiter` | Limites de débit par IP hachée, pseudonyme ou compte. |
| `Relay` | Lecture des sites d'emploi autorisés pour le compte du navigateur. |
| `Config`, `Database`, `ApiError` | Réglages avec leurs valeurs par défaut, connexion PDO, erreurs. |

La liste des routes est dans le [README](README.md#lapi-api-json).

### La base

| Table | Contenu |
|---|---|
| `comptes` | Pseudonyme, paramètres de dérivation, empreintes, clé du coffre chiffrée, date de dernière connexion. |
| `coffres` | Un bloc chiffré par compte et sa version. |
| `sessions` | Empreinte du jeton, expiration, session de récupération ou non. |
| `limites` | Compteurs de débit par fenêtre de temps. |

Supprimer un compte efface par cascade son coffre et ses sessions.

### Les protections

- L'en-tête `X-Piston: 1` est exigé et une origine étrangère est refusée (CSRF).
- Pseudonyme inconnu : des paramètres de dérivation factices et stables sont rendus, pour ne pas
  révéler quels comptes existent.
- Le relais ne suit que les hôtes autorisés, y compris après redirection, n'atteint aucune adresse
  privée et ne transmet aucun cookie. Un POST n'est relayé qu'aux routes de recherche : rien n'est
  jamais soumis au nom de quelqu'un.
- En-têtes de sécurité et HTTPS obligatoire dans `public/.htaccess`.

## Ce qui vient du bureau

| Élément | Source | Comment |
|---|---|---|
| Étapes et champs du profil, icônes, règles du pré-tri, consignes du dossier | `src/jobsearch/`, `config/criteres.yaml` | `tools/export_profile.py` écrit `public/js/definitions.js`. |
| Feuille Nexus, polices, `champs.js` | `src/jobsearch/web/static` | Montés par Docker sous `/nexus/`, copiés par `tools/prepare.php` pour la mise en ligne. |
| Modèles Word | `src/jobsearch/modeles/` | Copiés dans `public/templates/`. |

Après une modification de ces sources côté bureau, relancer l'export (ou `prepare.php`) et les tests.

## La langue du code

Le code de la version web est en anglais : fichiers, classes, fonctions, variables et commentaires.
L'interface et la documentation sont en français.

Certains noms restent en français, volontairement, parce qu'ils sont des **données** partagées avec le
bureau ou déjà enregistrées :

- les clés du coffre et de l'export (`profil`, `annonces`, `parcours`, `cles_ia`…), pour qu'un coffre
  existant reste lisible et qu'un profil passe au bureau tel quel ;
- les routes et les champs de l'API (`/api/coffre`, `identifiant`, `acces`…) ;
- les tables, les colonnes et les clés de `config.php` ;
- les attributs `data-*`, les classes CSS (design system commun) et les noms d'icônes.

Ne pas les renommer sans prévoir la migration des coffres et des installations existantes.

## Tests

```bash
php plateformes/web/tests/run.php              # serveur : SQLite en mémoire, sans réseau
node --test plateformes/web/tests/js/*.test.mjs # navigateur : chiffrement, coffre, métier, moteur
```

`tools/try.ps1` éprouve l'API d'une installation qui tourne, avec un compte jetable. Aucun test
n'appelle une IA.
