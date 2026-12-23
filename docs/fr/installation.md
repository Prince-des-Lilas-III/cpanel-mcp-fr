[← Retour au README](../README.fr.md) · [🇬🇧 Read in English](../en/installation.md)

# Connecter le serveur, étape par étape

## 1. Vérifier les prérequis

- **Node.js 20.19 ou plus récent** (ou 22.12 ou plus récent) sur l'ordinateur où tourne votre client MCP. Vérifiez avec `node -v` dans un terminal ; sinon, installez-le depuis [nodejs.org](https://nodejs.org).
- **Un accès réseau à votre cPanel** sur le port **2083** (HTTPS). Certains réseaux d'entreprise ou d'école bloquent ce port : si vous ne pouvez pas ouvrir `https://votre-serveur:2083` dans un navigateur depuis cet ordinateur, le serveur MCP n'y arrivera pas non plus.

## 2. Trouver le nom d'hôte et le nom d'utilisateur

- **Hôte** : le nom du serveur dans l'adresse de votre cPanel. Si vous vous connectez à `https://votreserveur.o2switch.net:2083/…`, l'hôte est `votreserveur.o2switch.net`. Utiliser le nom du serveur (plutôt que `votredomaine.fr`) évite les alertes de certificat.
- **Nom d'utilisateur** : votre identifiant cPanel, aussi affiché sur l'accueil de cPanel dans *Informations générales › Utilisateur actuel*.

## 3. Créer un jeton d'API

1. Dans cPanel, ouvrez **Sécurité › Gérer les jetons d'API** (*Manage API Tokens*) et cliquez sur **Créer**.
2. Nommez-le selon son usage (par ex. `mcp-lecture`).
3. Fixez une **date d'expiration** (par ex. 3 à 6 mois). Vous en créerez un nouveau à l'expiration.
4. Si votre cPanel propose de limiter le jeton à certaines fonctions, ne gardez que celles que l'IA doit voir.
5. Cliquez sur **Créer** et copiez le jeton **tout de suite** : cPanel ne l'affiche qu'une fois.

Traitez le jeton comme un mot de passe : ne le collez jamais dans une conversation avec une IA, ne le mettez jamais dans Git. S'il fuite, révoquez-le sur la même page.

## 4. Ajouter le serveur à votre client MCP

Le paquet n'est pas encore publié sur npm : installez-le une fois depuis GitHub (il faut [Git](https://git-scm.com)), puis votre client MCP le lance avec `node`.

```bash
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git
cd cpanel-mcp-fr
npm ci
npm run build
```

Notez le chemin complet de `dist/index.js` dans ce dossier (par exemple `/home/vous/cpanel-mcp-fr/dist/index.js`, ou `C:/Users/vous/cpanel-mcp-fr/dist/index.js` sous Windows : en JSON, écrivez `/` ou `\\`). Pour mettre à jour plus tard : `git pull && npm ci && npm run build` dans le même dossier, puis redémarrez votre client. Remplacez les valeurs ci-dessous par les vôtres.

**Claude Desktop** — ouvrez *Paramètres › Développeur › Modifier la configuration*, ou modifiez directement le fichier :

| Système | Fichier |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

```json
{
  "mcpServers": {
    "cpanel": {
      "command": "node",
      "args": ["/chemin/complet/vers/cpanel-mcp-fr/dist/index.js"],
      "env": {
        "CPANEL_HOST": "votreserveur.o2switch.net",
        "CPANEL_USERNAME": "votre_utilisateur_cpanel",
        "CPANEL_API_TOKEN": "VOTRE_JETON"
      }
    }
  }
}
```

Si le fichier contient déjà d'autres serveurs, ajoutez le bloc `"cpanel": {…}` à l'intérieur de l'objet `"mcpServers"` existant. Puis **quittez complètement Claude Desktop** (y compris depuis la barre des tâches ou la barre de menus) et rouvrez-le : la configuration n'est lue qu'au démarrage.

**Claude Code** — une seule commande, valable dans tous vos projets :

```bash
claude mcp add cpanel --scope user \
  -e CPANEL_HOST=votreserveur.o2switch.net \
  -e CPANEL_USERNAME=votre_utilisateur_cpanel \
  -e CPANEL_API_TOKEN=VOTRE_JETON \
  -- node /chemin/complet/vers/cpanel-mcp-fr/dist/index.js
```

Vérifiez avec `claude mcp list`.

**Les autres assistants** lancent le serveur de la même façon (commande `node` avec le chemin de `dist/index.js`, et les trois variables) ; seul l'emplacement de la configuration change :

| Client | Fichier ou commande | Format |
|---|---|---|
| Cursor | `~/.cursor/mcp.json` | même bloc `mcpServers` que Claude Desktop |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | même bloc `mcpServers` |
| Gemini CLI | `~/.gemini/settings.json` | même bloc `mcpServers` |
| LM Studio | *Programme › Modifier mcp.json* | même bloc `mcpServers` |
| GitHub Copilot (VS Code) | `.vscode/mcp.json`, ou *MCP: Open User Configuration* | clé `"servers"` au lieu de `"mcpServers"`, avec `"type": "stdio"` |
| Codex CLI (OpenAI) | `~/.codex/config.toml` | voir ci-dessous |

Codex CLI :

```toml
[mcp_servers.cpanel]
command = "node"
args = ["/chemin/complet/vers/cpanel-mcp-fr/dist/index.js"]
env = { CPANEL_HOST = "votreserveur.o2switch.net", CPANEL_USERNAME = "votre_utilisateur_cpanel", CPANEL_API_TOKEN = "VOTRE_JETON" }
```

Les assistants qui fonctionnent dans un navigateur (claude.ai, ChatGPT, Copilot Studio, Le Chat…) ne peuvent pas lancer un programme sur votre ordinateur : ils utilisent le [mode distant](remote.md).

**Windows** : si le client indique que `node` est introuvable, donnez son chemin complet comme commande, par exemple `"command": "C:/Program Files/nodejs/node.exe"`.

## 5. (Facultatif) Ajouter vos boîtes mail pour les outils de messages

`email_messages_list`, `email_messages_read` et `email_attachments_get` lisent les boîtes en IMAP, ce qui demande le mot de passe de chaque boîte (le jeton cPanel ne permet pas de lire les e-mails). Les mots de passe vont dans un **fichier de paramétrage local**, jamais dans la conversation :

| Système | Emplacement par défaut |
|---|---|
| macOS / Linux | `~/.config/cpanel-mcp-fr/config.json` |
| Windows | `%APPDATA%\cpanel-mcp-fr\config.json` |

Vous pouvez choisir un autre emplacement avec la variable d'environnement `CPANEL_MCP_CONFIG` (chemin complet du fichier). Un exemple complet se trouve dans [`config.example.json`](../config.example.json).

```json
{
  "mail": {
    "accounts": [
      { "address": "contact@exemple.fr", "password": "MOT_DE_PASSE_DE_LA_BOITE" }
    ]
  },
  "files": {
    "deny": ["dossier-prive"]
  }
}
```

- Le serveur IMAP est trouvé automatiquement via cPanel. Si besoin, ajoutez `"imap_host"` et `"imap_port"` à un compte.
- Les pièces jointes récupérées avec `email_attachments_get` sont enregistrées dans `~/Downloads/cpanel-mcp-fr/<adresse>/<dossier>-<uid>/` (sans jamais écraser un fichier existant). Changez ce dossier avec `"mail": { "attachments_dir": "…" }` et la taille maximale (25 Mo par défaut) avec `"max_attachment_bytes"`. Le contenu des fichiers n'est jamais lu ni transmis à l'IA.
- Les calendriers et contacts utilisent le même mot de passe de boîte, sur le serveur d'agenda de cPanel (`https://<hôte cPanel>:2080`). S'il est ailleurs, ajoutez `"dav_host"` et `"dav_port"` à la boîte dans le fichier de paramétrage.
- Les résultats de plus de 60 000 caractères sont découpés en pages, lues avec `output_page_get`. Les pages restent en mémoire (jamais sur disque) 10 minutes, réservées au client qui a fait la demande. Réglez la durée avec `"pagination": { "ttl_minutes": 5 }` (1 à 60), ou coupez la pagination avec `"pagination": { "enabled": false }` : les résultats trop longs sont alors simplement tronqués et l'outil `output_page_get` disparaît.
- `files.deny` ajoute des motifs de chemin jamais listés ni lus (comme `CPANEL_FILE_DENY`).
- **Protégez le fichier** : sous macOS/Linux, lancez `chmod 600 ~/.config/cpanel-mcp-fr/config.json` (le serveur vous prévient sinon). Sous Windows, gardez-le dans votre profil utilisateur.
- Un petit fichier `state.json` est créé à côté pour retenir le dernier message renvoyé par boîte (aucun contenu de message).
- Redémarrez votre client MCP après avoir modifié le fichier.

## 6. Vérifier que tout fonctionne

Demandez à votre assistant : *« Appelle capabilities_get sur cPanel. »* Vous devez voir :

- `ok: true` et votre domaine principal dans `account` ;
- la liste des outils avec `available` / `unavailable` et la raison ;
- `settings_file.found: true` et vos boîtes mail, si vous en avez configuré (les mots de passe ne sont jamais affichés) ;
- aucun `warnings`.

Essayez ensuite une question simple : *« Lesquels de mes certificats SSL expirent bientôt ? »*

## Dépannage

| Symptôme | Cause probable et solution |
|---|---|
| Le client n'affiche aucun outil `cpanel` | Erreur de syntaxe JSON dans le fichier de configuration, ou client pas complètement redémarré. Consultez les journaux MCP du client. |
| `Missing environment variable(s)` | Il manque `CPANEL_HOST`, `CPANEL_USERNAME` ou `CPANEL_API_TOKEN` dans le bloc `env`. |
| Seul `capabilities_get` est disponible, *token refused* | Jeton expiré, révoqué ou mal copié, ou mauvais nom d'utilisateur. Créez un nouveau jeton. |
| *Cannot reach hôte:2083* | Mauvais nom d'hôte, ou port 2083 bloqué par votre réseau ou un pare-feu. Certains hébergeurs limitent aussi l'accès à l'API par adresse IP. |
| Un outil manque | La fonction est désactivée sur votre compte : `capabilities_get` en donne la raison. |
| *IMAP login refused* | Mauvais mot de passe de la boîte dans le fichier de paramétrage. |
| *Folder "Sent" not found* | Sur cPanel, les dossiers s'appellent souvent `INBOX.Sent`, `INBOX.Archive`… Essayez ce nom. |
| *settings file is readable by other users* | Lancez `chmod 600` sur le fichier de paramétrage. |
