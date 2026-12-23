[← Retour au README](../README.fr.md) · [🇬🇧 Read in English](../en/remote.md)

# Installer sur un serveur (mode distant)

Par défaut, le serveur tourne sur votre ordinateur (mode local, `stdio`). En **mode distant**, il tourne sur un serveur web (par exemple votre hébergement o2switch) et votre assistant IA s'y connecte par Internet : Claude, ChatGPT, Copilot, Le Chat, Gemini, ou un outil de développement (Claude Code, Codex, Cursor, VS Code…). Le jeton cPanel reste sur le serveur : il ne passe jamais par l'IA.

**Qui peut s'en servir ?** Seulement un client que vous avez approuvé vous-même. Au moment de la connexion, une page vous demande le **mot de passe du propriétaire**, que vous choisissez à l'installation. Sans lui, aucun accès n'est donné, même à quelqu'un qui connaît l'adresse du serveur.

## Ce qui protège votre cPanel

| Protection | Détail |
|---|---|
| HTTPS obligatoire | Le serveur refuse de démarrer avec une adresse `http://` (sauf `localhost` pour les tests). |
| OAuth 2.1 + PKCE | Le protocole d'autorisation prévu par MCP. Claude reçoit un jeton d'accès, jamais votre mot de passe. |
| Adresses de retour limitées | Un assistant ne peut s'enregistrer que si son adresse de retour fait partie de celles que vous avez autorisées (préréglages `claude`, `chatgpt`, `copilot`…, voir [Utiliser avec d'autres assistants](#utiliser-avec-dautres-assistants)). `http://` n'est jamais accepté hors de votre ordinateur, ni `javascript:`, `data:`, `file:`. |
| Identification de l'émetteur (RFC 9207) | Chaque réponse d'autorisation porte `iss` : un assistant peut vérifier qu'elle vient bien de votre serveur. |
| Clés d'accès fixes (facultatif) | Pour les logiciels sans OAuth : une clé par logiciel, nommée, valable 1 à 365 jours, stockée sous forme d'empreinte, révocable seule. |
| Mot de passe du propriétaire | Stocké sous forme d'empreinte scrypt, jamais en clair. 5 essais faux par adresse IP = 15 minutes de blocage ; 20 essais faux en une heure = page bloquée une heure pour tout le monde. |
| Jetons courts et surveillés | Jeton d'accès valable 1 heure, jeton de rafraîchissement 30 jours, renouvelé à chaque usage. Un ancien jeton de rafraîchissement présenté à nouveau est traité comme un vol : la connexion est coupée — sauf dans les 2 minutes tant que les nouveaux jetons n'ont jamais servi (réponse perdue, par exemple pendant un redémarrage) : de nouveaux jetons sont donnés et ceux jamais reçus annulés. Les jetons sont stockés sous forme d'empreinte. |
| Liste d'adresses IP (facultatif) | `/mcp` et `/token` ne répondent qu'aux serveurs d'Anthropic (`160.79.104.0/21`). Un jeton volé ne sert alors à rien ailleurs. |
| Le serveur se protège lui-même | Son dossier, son fichier de paramétrage et `nodevenv` sont ajoutés à la liste de blocage : les outils `files_*` ne peuvent pas lire le jeton cPanel. |
| Lecture seule par défaut | Comme en mode local, rien n'est modifié tant que l'écriture n'est pas activée. Ensuite, chaque modification est validée sur une page protégée par le mot de passe du propriétaire (ou, si vous l'autorisez, les modifications simples se font tout de suite) et va dans l'historique. |

**Le piège à connaître :** n'acceptez la page d'autorisation **que si vous venez de cliquer sur « Connecter » dans votre assistant**. Si quelqu'un vous envoie un lien vers cette page et que vous tapez votre mot de passe, c'est son compte d'IA qui obtient l'accès. La page le rappelle et affiche l'adresse où l'accès sera envoyé : vérifiez qu'elle correspond à votre assistant.

## Recommandé : installer le connecteur dans un compte séparé (Lune o2switch)

Installé dans le même compte que vos sites, le connecteur partage leur utilisateur système : une faille dans un site permettrait de lire son jeton cPanel et ses connexions. Et son adresse serait un sous-domaine du domaine de vos clients. Mieux vaut un **compte séparé** :

- chez o2switch, une **Lune** (sous-compte cPanel cloisonné, inclus selon la formule) ;
- comme adresse, le **domaine technique gratuit** de ce compte (`<utilisateur>.odns.fr`, visible dans son cPanel), par exemple `mcp.<utilisateur>.odns.fr` : aucun nom de domaine à acheter, rien de commun avec vos sites.

Le connecteur gère alors votre compte principal à distance, avec un jeton d'API de ce compte. Un site piraté ne peut plus atteindre ses fichiers.

1. **Créer la Lune** dans l'espace client o2switch, puis ouvrir son cPanel. Activer la double authentification (son nom d'utilisateur apparaît dans l'adresse technique).
2. **Créer un jeton dans le compte principal** : cPanel du compte principal › Sécurité › Manage API Tokens › Create, avec une date d'expiration. Gardez-le pour l'étape 4 ; ne le collez nulle part ailleurs.
3. **Dans le Terminal de la Lune** :
   ```sh
   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
   bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.<utilisateur>.odns.fr --managed-account
   ```
4. Le script demande le serveur et l'utilisateur du **compte principal**, le nom du jeton (pour le protéger) et le jeton lui-même (tapé sans affichage). Il le vérifie auprès de cPanel avant de l'enregistrer (droits 600), puis continue comme d'habitude (certificat, application, mot de passe du propriétaire, tests).
5. Si Let's Encrypt refuse un sous-domaine en `odns.fr`, créez dans la zone DNS de la Lune un enregistrement CAA pour ce sous-domaine (`0 issue "letsencrypt.org"`), puis relancez le script.

Le **terminal** n'est pas proposé dans ce mode : il lancerait les commandes dans la Lune, pas dans le compte géré. L'accès au compte principal par SSH viendra avec les sessions du terminal.

### Déplacer une installation existante vers une Lune

1. Installez dans la Lune (étapes ci-dessus) et vérifiez que `https://mcp.<utilisateur>.odns.fr/` répond.
2. Dans votre assistant, supprimez l'ancien connecteur et ajoutez `https://mcp.<utilisateur>.odns.fr/mcp`.
3. Dans le cPanel du compte principal : Manage API Tokens › révoquez l'**ancien** jeton (celui de l'ancienne installation, `cpanel-mcp-fr-…`).
4. Toujours dans le compte principal : Setup Node.js App › supprimez l'application `cpanel-mcp-fr`, puis Sous-domaines › supprimez l'ancien sous-domaine, et enfin, dans le Gestionnaire de fichiers, les dossiers `~/cpanel-mcp-fr`, `~/.config/cpanel-mcp-fr` et celui de l'ancien sous-domaine.

## Installation rapide (un script)

Dans le Terminal cPanel (hébergeurs avec « Setup Node.js App », comme o2switch) :

```sh
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.example.com
```

Le script affiche ce qu'il va faire et attend votre accord, puis : crée le sous-domaine (dossier `~/mcp.example.com`, ou `--dir`), demande un certificat à AutoSSL, crée l'application Node.js, installe et compile le code, crée un jeton d'API cPanel dédié (1 an) et l'enregistre dans le fichier de paramétrage (droits 600) sans jamais l'afficher, lance `remote-setup` où **vous** tapez le mot de passe du propriétaire, redémarre l'application et vérifie l'adresse. Il ne supprime rien et saute ce qui existe déjà : relancez-le pour mettre à jour.

- Si l'hébergeur a désactivé AutoSSL, le script le dit : générez le certificat dans cPanel (Let's Encrypt SSL), puis relancez-le.
- Le jeton créé a un accès complet au compte (cPanel ne permet pas de le limiter) ; le connecteur ne fait pourtant que lire, et ce jeton est protégé (voir [Protection du connecteur lui-même](permissions.md#protection-du-connecteur-lui-même)).

- À la fin, le script vérifie que l'adresse répond et qu'un assistant peut s'enregistrer (requête POST). En cas de problème, il explique quoi faire et s'arrête : corrigez, puis relancez-le.

## Problèmes rencontrés sur un hébergement mutualisé (o2switch)

Constatés lors d'une vraie installation ; le script les évite ou les signale depuis la version 0.24.4.

| Symptôme | Cause | Solution |
|---|---|---|
| `install-cpanel.sh: ligne …: /dev/fd/62: No such file or directory` | Le Terminal cPanel tourne dans CageFS, sans `/dev/fd`. | Corrigé en 0.24.1 : `git -C ~/cpanel-mcp-fr pull`, puis relancez le script. |
| Let's Encrypt : `acme: error code 403 … Invalid response from http://…/.well-known/acme-challenge/…` | Le dossier du sous-domaine (700) ou son `.htaccess` Passenger (600) ne sont pas lisibles par le serveur web. | Corrigé en 0.24.3 ; sur une installation plus ancienne : `chmod 755 ~/mcp.example.com` et `chmod 644 ~/mcp.example.com/.htaccess`, puis « Générer » à nouveau dans Let's Encrypt SSL. |
| `curl -sI http://mcp.example.com/` répond `403 Forbidden` | Même cause : droits du dossier ou du `.htaccess`. | Mêmes commandes `chmod`. |
| Claude : « Impossible de s'enregistrer auprès du service de connexion » | Le pare-feu web de l'hébergeur (ModSecurity ; chez o2switch, en-tête `server: o2switch-PowerBoost-v3`) bloque toutes les requêtes POST : réponse `406 Not Acceptable` en HTML. | cPanel › ModSecurity : désactivez-le **pour le sous-domaine du connecteur seulement**. Test : `curl -s -i -X POST https://mcp.example.com/register -H 'Content-Type: application/json' -d '{"client_name":"test"}' \| head -3` doit répondre `400` en `application/json`. Sans outil ModSecurity, demandez à l'hébergeur d'autoriser les POST JSON vers ce sous-domaine (`/register`, `/authorize`, `/token`, `/revoke`, `/mcp`). |
| Le script signale l'absence de certificat | AutoSSL désactivé par l'hébergeur. | cPanel › Let's Encrypt SSL › « Générer » pour le sous-domaine, puis relancez le script. |

Le pare-feu n'apporte pas grand-chose à ce sous-domaine : le connecteur impose HTTPS, OAuth avec le mot de passe du propriétaire, des limites d'essais et des jetons courts. Gardez-le actif sur vos autres sites.

## Installation sur o2switch, étape par étape

1. **Créer un sous-domaine** pour le serveur, par exemple `mcp.example.com` (cPanel › Sous-domaines), avec son propre dossier, puis lui installer un certificat (Let's Encrypt).
2. **Copier le code** dans le Terminal cPanel :
   ```sh
   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
   ```
3. **Créer l'application Node.js** (cPanel › Setup Node.js App › Create application) :
   - Node.js version : 20 ou plus récente
   - Application root : `cpanel-mcp-fr`
   - Application URL : `mcp.example.com`
   - Application startup file : `app.cjs`

   N'ajoutez **aucune** variable d'environnement contenant un secret : elles s'affichent dans cette page.
4. **Installer et compiler** : en haut de la page de l'application, copiez la commande « Enter to the virtual environment » et collez-la dans le Terminal, puis :
   ```sh
   cd ~/cpanel-mcp-fr && npm ci && npm run build
   ```
5. **Créer un jeton d'API dédié** (Sécurité › Manage API Tokens), par exemple `mcp-serveur`, avec une date d'expiration.
6. **Régler le mode distant** dans le Terminal (toujours dans l'environnement virtuel) :
   ```sh
   node dist/index.js remote-setup
   ```
   La commande demande l'adresse publique (`https://mcp.example.com`), le mot de passe du propriétaire (12 caractères minimum, tapé sans affichage, à ne réutiliser nulle part ailleurs), les assistants autorisés (par exemple `claude,chatgpt,copilot,loopback`) et, si seul Claude est choisi, s'il faut limiter aux adresses d'Anthropic.
7. **Ajouter la connexion cPanel** au fichier de paramétrage `~/.config/cpanel-mcp-fr/config.json` (droits 600), à côté de la section `remote` écrite par la commande :
   ```json
   "cpanel": {
     "host": "votreserveur.o2switch.net",
     "username": "votre_utilisateur",
     "api_token": "LE_JETON"
   }
   ```
8. **Vérifier les droits et le pare-feu** : `chmod 755 ~/mcp.example.com` et `chmod 644 ~/mcp.example.com/.htaccess` (le serveur web doit pouvoir les lire) ; dans cPanel › ModSecurity, désactivez-le pour ce sous-domaine seulement (sinon les assistants ne peuvent pas s'enregistrer, voir [Problèmes rencontrés](#problèmes-rencontrés-sur-un-hébergement-mutualisé-o2switch)).
9. **Redémarrer** l'application (Setup Node.js App › Restart). `https://mcp.example.com/` doit afficher une ligne de texte.
10. **Ajouter le connecteur dans votre assistant**, avec l'adresse `https://mcp.example.com/mcp` (voir le tableau ci-dessous). La page d'autorisation s'ouvre : vérifiez que l'adresse de retour correspond à votre assistant, tapez le mot de passe du propriétaire et cliquez sur « Autoriser ».

## Utiliser avec d'autres assistants

Adresse à donner à chaque assistant : `https://mcp.example.com/mcp`.

| Assistant | Où ajouter le connecteur | Préréglage à autoriser | Remarque |
|---|---|---|---|
| Claude (web, bureau, mobile) | Paramètres › Connecteurs › Ajouter un connecteur personnalisé | `claude` | Enregistrement automatique. |
| Claude Code | `claude mcp add --transport http cpanel https://mcp.example.com/mcp` | `loopback` | Retour vers un port local. |
| ChatGPT | Paramètres › Applications / Connecteurs (mode développeur) › Créer | `chatgpt` | Adresse fixe ou propre à chaque connecteur : les deux sont couvertes. |
| Codex (OpenAI) | `~/.codex/config.toml`, serveur `url = "…/mcp"` | `loopback` | |
| GitHub Copilot (VS Code) | `.vscode/mcp.json` : `"type": "http"`, `"url": "…/mcp"` | `copilot` ou `vscode`, + `loopback` | |
| Copilot Studio | Agent › Outils › Ajouter un outil › Nouveau MCP, OAuth 2.0 | `copilot` | « Dynamic discovery » : automatique. « Manual » : créez un client avec `remote-client-create` (voir plus bas). |
| Mistral Le Chat | Intelligence › Connecteurs › Ajouter un connecteur › Connecteur MCP personnalisé | `mistral` (probable) | Adresse de retour pas encore vérifiée : si l'enregistrement est refusé, le journal l'affiche ; autorisez-la avec `remote-allow`. |
| Gemini CLI | `~/.gemini/settings.json`, serveur `"httpUrl": "…/mcp"` | `loopback` | |
| Gemini Enterprise | selon la console Google | `gemini` (probable) | Même remarque que Le Chat. |
| Cursor | `~/.cursor/mcp.json`, serveur `"url": "…/mcp"` | `cursor` + `loopback` | |
| Toute autre IA compatible MCP | selon l'outil | son adresse de retour, ou `all` | Voir ci-dessous. |

**Une IA qui n'est pas dans la liste :**

- **Elle sait s'enregistrer seule (OAuth).** Essayez de la connecter. Si c'est refusé, le journal de l'application affiche `registration refused: redirect URI not allowed (…)` avec son adresse de retour exacte. Autorisez-la : `node dist/index.js remote-allow <adresse>`. Si l'adresse change à chaque connecteur, autorisez un préfixe qui se termine par `/*`.
- **Elle demande un identifiant client et un secret.** Récupérez l'adresse de retour qu'elle affiche, puis :
  ```sh
  node dist/index.js remote-client-create copilot-studio https://global.consent.azure-apim.net/redirect/xxxx
  ```
  La commande affiche une seule fois l'identifiant, le secret, l'adresse d'autorisation et l'adresse des jetons. Votre mot de passe reste demandé à chaque connexion.
- **Elle ne connaît pas OAuth, seulement une clé** (scripts, LM Studio, n8n, Open WebUI…) :
  ```sh
  node dist/index.js remote-key-create lm-studio --days 90
  ```
  La clé n'est affichée qu'une fois, dans le Terminal. Mettez-la dans le logiciel, envoyée comme `Authorization: Bearer <clé>` ou `X-API-Key: <clé>`. Ne la collez jamais dans une conversation avec une IA.
- **Le préréglage `all`** accepte toute adresse de retour `https://`, locale ou d'application (`cursor://…`). C'est le plus simple, mais seul votre mot de passe arrête alors l'assistant d'un inconnu : lisez bien l'adresse affichée sur la page d'autorisation.

## Gérer les connexions

Dans le Terminal, dans le dossier de l'application :

| Commande | Effet |
|---|---|
| `node dist/index.js remote-status` | Liste les connexions approuvées (client, date d'autorisation, dernier usage). |
| `node dist/index.js remote-revoke` | Coupe toutes les connexions et supprime toutes les clés et tous les clients créés à la main, tout de suite, sans redémarrer. |
| `node dist/index.js remote-setup` | Change l'adresse, le mot de passe ou les assistants autorisés. Redémarrez ensuite l'application. |
| `node dist/index.js remote-allow <préréglage ou adresse>` | Autorise un assistant de plus. Redémarrez ensuite l'application. |
| `node dist/index.js remote-key-create <nom> [--days N]` | Crée une clé d'accès fixe (affichée une seule fois). |
| `node dist/index.js remote-key-revoke <nom>` | Supprime une clé, tout de suite. |
| `node dist/index.js remote-client-create <nom> <adresse de retour>` | Crée un client OAuth à la main (identifiant et secret affichés une seule fois). |

Les événements (autorisation donnée ou refusée, mot de passe faux, jeton refusé, adresse IP refusée) sont écrits dans le journal de l'application, sans aucun jeton.

## Réglages du mode distant (section `remote`)

| Clé | Défaut | Description |
|---|---|---|
| `public_url` | — | Adresse publique, en `https://`, sans chemin. Le point d'accès MCP est `<public_url>/mcp`. |
| `owner_password_hash` | — | Écrit par `remote-setup`. Ne pas modifier à la main. |
| `allowed_redirects` | `["claude"]` | Assistants autorisés : préréglages (`claude`, `chatgpt`, `copilot`, `vscode`, `cursor`, `mistral`, `gemini`, `loopback`, `all`), adresses exactes, ou préfixes terminés par `*`. |
| `allowed_ips` | `[]` | Plages IPv4 (CIDR) autorisées pour `/mcp`, `/token` et `/register`. La page d'autorisation reste ouverte à votre navigateur. |
| `access_token_seconds` | `3600` | Durée d'un jeton d'accès. |
| `refresh_token_seconds` | `2592000` | Durée d'un jeton de rafraîchissement (30 jours). |
| `trust_proxy` | `1` | Nombre de serveurs mandataires devant l'application (Apache + Passenger = 1). Sert à connaître la vraie adresse IP. |
| `port`, `listen_host` | `3000`, `127.0.0.1` | Hors Passenger seulement. |
| `state_file` | `remote-state.json` à côté du fichier de paramétrage | Clients et empreintes des jetons. |

## Dépannage du mode distant

| Symptôme | Cause probable et solution |
|---|---|
| L'assistant n'arrive pas à joindre le serveur (« Couldn't reach the MCP server »…) | Application arrêtée, mauvaise adresse, ou certificat absent. Ouvrez `https://votre-sous-domaine/` dans un navigateur. |
| La page d'autorisation dit « Demande expirée » | Plus de 10 minutes entre l'ouverture et la validation, ou application redémarrée entre-temps. Recommencez depuis Claude. |
| Journal : `refused … from 127.0.0.1 (not in allowed_ips)` | L'adresse réelle n'est pas transmise par le mandataire. Vérifiez `trust_proxy`, ou videz `allowed_ips`. |
| Journal : `registration refused: redirect URI not allowed (…)` | L'adresse de retour de cet assistant n'est pas autorisée. Si c'est bien le vôtre : `remote-allow <adresse>`, puis redémarrez. |
| L'assistant dit que l'émetteur (`iss`) ne correspond pas | `public_url` ne correspond pas à l'adresse réelle du serveur (ex. `www.` en trop ou en moins). |
