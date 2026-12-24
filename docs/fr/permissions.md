[← Retour au README](../README.fr.md) · [🇬🇧 Read in English](../en/permissions.md)

# Droits, autorisations et panneau de gestion

Ce que chaque assistant peut faire, comment vous autorisez ses actions, et le panneau pour tout gérer.

## Panneau de gestion

En mode distant, le connecteur a un panneau à l'adresse `https://mcp.example.com/admin`. **Rien n'y est visible sans le mot de passe du propriétaire** : sans session, chaque page n'affiche que la demande de mot de passe (mêmes limites d'essais que la page d'autorisation). La session se termine après 30 minutes sans utilisation (cookie `HttpOnly`, `Secure`, `SameSite=Lax` : le panneau s'ouvre aussi depuis un lien ; les formulaires gardent leur jeton), chaque formulaire porte un jeton anti-falsification, et la page ne contient aucun script.

- **Réglages** : assistants autorisés, adresses IP, durées des jetons, profils d'outils, pagination, terminal (activation, délai, taille de sortie), protection du connecteur. Les valeurs sont vérifiées, le fichier est enregistré avec les droits 600, puis le connecteur redémarre. Le jeton cPanel et le mot de passe du propriétaire ne sont ni affichés ni modifiables ici (commande `remote-setup`).
- **Connexions** : assistants connectés et clés fixes, avec leur dernière utilisation ; retrait un par un ou de tous ; autorisations du terminal.
- **Mise à jour** (installation par `git clone`) : « Rechercher » affiche les nouveaux changements du dépôt et les lignes ajoutées au CHANGELOG. « Installer » met en place **exactement la version affichée** (avance rapide seulement), installe les dépendances, compile et redémarre ; si la compilation échoue, la version précédente est remise. Refusé si des fichiers du connecteur ont été modifiés à la main.
- **Recherche des mises à jour** : tous les jours, et à chaque ouverture ou rechargement de la page de mise à jour (au plus toutes les 30 secondes).
- **Installation automatique (désactivée par défaut)**, sur la même page : un interrupteur et un délai après la publication d'une version (aucun, 6 heures, 1 jour, 3 jours ou 7 jours ; 1 jour par défaut), enregistrés sous `"updates": { "auto": true, "delay_hours": 24 }`. Mêmes étapes et mêmes refus qu'avec le bouton ; une version qui a échoué n'est jamais réessayée automatiquement. Risque : le code publié sur le dépôt GitHub s'installe alors sans que vous le relisiez, et il a accès à votre hébergement ; le délai vous laisse le temps de lire les changements et de désactiver l'installation.
- Une IA connectée ne peut pas ouvrir ce panneau, lancer une mise à jour ni changer ces réglages : c'est **vous** qui cliquez, ou qui activez l'installation automatique. Lisez les changements avant d'installer.
- Désactiver le panneau : `"admin_panel": false` dans le fichier de paramétrage.

## Identifiants des pages du connecteur

La page d'autorisation des assistants, les pages de confirmation (terminal, écritures) et le panneau de gestion demandent tous deux champs : **Utilisateur** et **Mot de passe**. L'utilisateur est par défaut l'adresse du connecteur (par exemple `mcp.example.com`) ; il se change dans le panneau (Réglages › Accès) ou avec `"remote": { "owner_username": "…" }`. Le mot de passe est celui du propriétaire, choisi avec `remote-setup` — jamais celui de l'hébergement. Un mauvais utilisateur compte comme un mauvais mot de passe pour le blocage après plusieurs essais. Les deux champs sont reconnus par les gestionnaires de mots de passe.

Les pages reprennent une charte sobre (barre latérale bleu nuit, fond crème, boutons orange), sans logo ni nom de produit, et rappellent en bas de page de ne jamais y taper le mot de passe de l'hébergement.

## Espace de travail de chaque assistant : dossier de travail, droits et règles

Chaque assistant connecté (et chaque clé fixe) peut avoir **ses propres réglages**, dans le panneau (Connexions › Réglages) ou dans le fichier de paramétrage sous `"connections": { "<id du client>": { … } }`. Une valeur absente reprend le réglage général.

- **Paramètres** : nom affiché, découpage en pages, durée maximale d'une commande du terminal.
- **Droits** : un commutateur pour le droit d'écriture et un pour le terminal, puis un commutateur par branche d'outils et par sous-branche (`email`, `email/accounts`…), regroupés par catégorie. Les outils qui ne peuvent pas être proposés sont grisés avec la raison : droit d'écriture coupé, branche coupée, boîte mail non configurée (IMAP, agendas, contacts), API annexe absente du serveur, fonction absente du compte. Les branches coupées dans les réglages généraux (`"branches_off"`) sont verrouillées pour toutes les IA ; celles d'une IA vont dans `connections.<id>.branches_off`. Seul ce qui diffère des réglages généraux est enregistré pour une IA. Des outils peuvent encore être exclus un par un. Chaque action et chaque commande restent soumises à ton accord. Les « commandes sans risque » approuvées une fois ne valent plus que pour cette connexion.
- **Dossier de travail** (partie de l'espace de travail, avec les droits et les règles) : le dossier où l'assistant peut **voir et modifier** des fichiers, choisi sous la racine fixe `/home/<utilisateur>/` avec des dossiers proposés (réglage général `"workspace"`, ou un par connexion). Les chemins relatifs partent de là ; tout appel cPanel qui vise un fichier ou un dossier (outils de fichiers, protection et index des dossiers, sauvegardes) est refusé en dehors, quel que soit l'outil ; une action d'écriture en dehors est refusée avant même la demande ; le terminal y travaille et redemande **à chaque fois** une commande qui peut en sortir (`..`, `~`, chemin absolu, `cd`, variables), jamais couverte par une durée. Une valeur erronée n'élargit jamais l'accès : rien n'est accessible tant qu'elle n'est pas corrigée. Les outils qui concernent tout le compte (domaines, DNS, e-mails…) suivent les droits, pas l'espace de travail, sauf les redirections, nouveaux sous-domaines et alias : le dossier du site qu'ils touchent doit s'y trouver. Le garde-fou du terminal n'est pas un bac à sable : un script lancé depuis l'espace de travail peut aller ailleurs, d'où l'accord demandé pour chaque commande.
- **`workspace_info_get`** : l'assistant lit le **chemin absolu** de son espace de travail, son chemin depuis le dossier personnel et ses droits.

```json
"workspace": "public_html",
"connections": {
  "<id du client affiché dans le panneau>": { "label": "Claude (boutique)", "workspace": "public_html/boutique", "toolsets": ["web"], "write": true, "terminal": false }
}
```

## Demandes d'autorisation

Quand un profil masque des outils, l'IA peut en demander d'autres avec `permissions_request`. Votre client affiche une fenêtre de confirmation avec les branches demandées et la raison donnée par l'IA (indiquée comme non vérifiée). Vous choisissez la durée : jusqu'à la fin de la session (par défaut), de 15 minutes à 24 heures, ou **toujours** si vous cochez la case, ce qui enregistre la branche dans le fichier de paramétrage (`"granted": { "toolsets": [...] }`). Un refus ne débloque rien ; après 3 refus en 10 minutes, l'IA ne peut plus rien demander pendant 10 minutes. `permissions_list` montre ce qui est accordé et `permissions_revoke` le retire, sans confirmation puisque l'accès diminue.

- Seul l'utilisateur peut accepter : aucun paramètre que l'IA pourrait remplir ne vaut accord. Un client qui ne sait pas afficher de fenêtre de confirmation reçoit un refus.
- Désactiver les demandes avec `"permission_requests": false` dans le fichier de paramétrage : `permissions_request` disparaît, `permissions_list` et `permissions_revoke` restent.
- Pas proposé sans profil (rien à débloquer), ni en mode distant pour l'instant.
- Les outils d'écriture (v2) utiliseront la même demande ; chaque action sensible gardera en plus sa propre confirmation.

## Outils d'écriture (v2, désactivés par défaut)

Les outils qui modifient le compte ne sont proposés qu'avec `"write": { "enabled": true }` dans le fichier de paramétrage (ou `CPANEL_MODE=write`, ou la case du panneau de gestion). Même activés, **chaque action est autorisée par vous**, jamais par un paramètre que l'IA remplit :

- **mode local** : fenêtre de confirmation de votre client, avec ce qui change (avant / après) et comment annuler ; un client qui ne sait pas l'afficher reçoit un refus ;
- **mode distant** : la même page que pour le terminal, avec la raison quand une action est toujours demandée, protégée par le mot de passe du propriétaire ; l'IA relance avec l'identifiant de l'autorisation, et ce sont **les valeurs affichées sur la page** qui sont appliquées, pas d'autres.

Une action qui touche le connecteur lui-même le signale dans la même confirmation (et reste refusée avec `connector_protection.ask = false`). Chaque action — demandée, autorisée, refusée, faite ou échouée — est notée dans `history.log` (droits 600, sans mot de passe ni jeton) ; `history_changes_list` l'affiche.

**Raison et historique.** Chaque modification exige une raison (`reason`) donnée par l'IA, en une phrase. L'historique (`history_changes_list`, et la page **Historique** du panneau) garde la date et l'heure, la connexion, l'action, la cible, la raison et le résultat — jamais de mot de passe ni de jeton ; les longs textes (contenu de fichier) sont raccourcis.

**Modifications simples sans demande (à activer).** Dans Réglages › Règles, ou dans l'espace de travail d'une IA, « Modifications simples » peut passer à *sans demande, sauf si elles touchent le connecteur ou ouvrent un accès*. Les outils du niveau 1 (fichiers, adresse des tâches planifiées, Apache, réglages e-mail, redirections, sous-domaines et alias, blocage d'IP, hotlink, protection de dossier, journaux, sessions FTP, Git et Node.js) se font alors tout de suite et vont dans l'historique. Restent toujours demandés : ce qui touche le connecteur, les actions qui ouvrent un accès (droits donnés au groupe ou aux autres, liste des fichiers montrée aux visiteurs, dossier existant rendu public par un sous-domaine, liste de diffusion rendue publique, protection par mot de passe d'un dossier retirée), celles qui envoient des messages ou des visiteurs hors du compte, suppriment des messages sans lecture ou affaiblissent l'anti-spam, la redirection de la page d'accueil ou d'un site entier, le blocage de plus de 256 adresses IP d'un coup, la suppression des archives de journaux ou une conservation plus courte, le changement de branche ou la mise à jour d'un dépôt Git qui est (ou contient) un site, la désactivation d'une application, le terminal, trois outils qui ne sont jamais « simples » (`ssh_keys_deauthorize`, `git_deployments_run`, `nodejs_apps_deps_install`), et tous les outils des niveaux suivants (mots de passe, DNS, suppressions…). Les garde-fous restent (dossier de travail, chemins bloqués, jamais d'écrasement, pas d'écriture pour tous). Risque : un texte piégé lu par l'IA pourrait lui faire modifier des fichiers de son dossier de travail — préfère un dossier de travail restreint.

Premier outil : `cron_email_set`. Depuis la 0.33.0, aussi les outils Apache du niveau 1 (`apache_handlers_*`, `apache_mime_*`) : entrées utilisateur seulement, celles du système refusées. Depuis la 0.34.0, les réglages e-mail sans mot de passe : `email_forwarders_*`, `email_default_set`, `email_autoresponders_*`, `email_spam_set`, puis `email_filters_*` et `email_lists_modify` (0.36.0). Depuis la 0.37.0, `domains_redirects_*`, `domains_subdomains_create` et `domains_aliases_create` ; aucun outil ne retire encore un sous-domaine ou un alias : faites-le dans cPanel. Depuis la 0.38.0, `security_ipblocker_add` / `_remove`, `security_hotlink_set`, `security_privacy_set` (utilisateurs et mots de passe restent dans cPanel), `logs_settings_set`, `ftp_sessions_kill` et `ssh_keys_deauthorize`. Depuis la 0.39.0, `git_repositories_modify`, `git_repositories_pull`, `git_deployments_run`, `nodejs_apps_enable`, `nodejs_apps_restart` et `nodejs_apps_deps_install`. Depuis la 0.31.0, les outils de fichiers du niveau 1 : `files_folder_create`, `files_create`, `files_rename`, `files_trash_restore`, `files_indexes_set`, `files_permissions_set` — les chemins partent du dossier de travail de l'assistant, rien n'est jamais écrasé, l'écriture pour tous est refusée. Les autres arrivent par petits groupes, dans l'ordre du document de planification.

Socle commun des prochains outils (0.28.0) :

- **`diagnostics_impact_get`** : montre ce que ferait une action d'écriture (avant / après, connecteur touché ou non, mode d'approbation, comment l'annuler, dernière fois qu'elle a été faite) **sans rien modifier**. À utiliser avant de demander une action.
- **Mots de passe générés** (boîtes mail, FTP, MySQL… dans les prochaines versions) : créés sur la machine qui fait tourner le connecteur, enregistrés dans le fichier de paramétrage sous `generated_secrets` (droits 600), jamais renvoyés à l'IA. Chaque réponse, erreur et ligne d'historique passe par un filtre qui les remplace par `[masked]` ; le terminal les masque aussi.
- **Écriture sûre du fichier de paramétrage** : résultat vérifié, version précédente gardée dans `config.json.bak`, nouvelle version écrite dans un fichier temporaire puis renommée : une coupure ne laisse jamais un fichier à moitié écrit, et un fichier abîmé n'est jamais écrasé.
- **Dossier d'envoi (outbox)** : seul dossier d'où un fichier peut partir vers le compte (import, pièce jointe, clé SSL). Par défaut : `outbox` à côté du fichier de paramétrage ; à changer avec `"outbox": { "path": "…", "max_mb": 50 }`. Les outils reçoivent **un nom dans ce dossier**, jamais un chemin libre : chemin absolu, `..`, lien qui sort du dossier, dossier ou fichier trop gros sont refusés, et le contenu ne passe jamais par l'IA. En mode distant, le dossier est sur le serveur : on y dépose les fichiers avec le gestionnaire de fichiers ou en FTP. `outbox_files_list` montre ce qui attend.

## Terminal (v2, désactivé par défaut)

En mode distant, le connecteur peut lancer des commandes sur le serveur, avec **les droits de votre compte**. Une commande peut donc tout faire, y compris lire le jeton du connecteur : la protection, ce sont vos autorisations.

Pour l'activer, ajoutez au fichier de paramétrage, puis redémarrez l'application :

```json
"terminal": { "enabled": true, "timeout_seconds": 60, "max_output_kb": 64 }
```

**Comment vous autorisez.** Quand une autorisation est nécessaire, l'assistant vous donne un lien vers une page de votre connecteur (`https://mcp.example.com/approve/…`). Elle affiche la commande exacte, le dossier, la raison donnée par l'IA (non vérifiée) ; vous validez avec le mot de passe du propriétaire. L'assistant relance alors avec l'identifiant de l'autorisation : c'est la commande affichée qui est lancée, pas une autre. Cela marche avec tous les assistants, même sans fenêtre de confirmation.

| Commande | Ce qui est demandé |
|---|---|
| Lecture sans risque (`ls`, `cat`, `du`, `grep`, `find` sans `-delete`/`-exec`, `git status`/`log`/`diff`, versions de `php`/`node`…) sans opérateur du shell, sans chemin sensible ni hors du compte | La **première fois** seulement ; ensuite, plus rien |
| Toute autre commande | Pour cette commande, **ou** pour une durée que vous choisissez (15 min, 1 h, 4 h, 24 h) pendant laquelle les autres commandes de cet assistant passent sans demander |
| Commande qui touche le connecteur (son dossier, son paramétrage, ou qui parcourt un dossier qui les contient, comme `rm -rf ~`) | **À chaque fois**, pour cette commande seulement, quelles que soient les durées accordées |

- **Secrets masqués** : le jeton cPanel, les mots de passe des boîtes mail et l'empreinte du mot de passe du propriétaire sont remplacés par `[masked]` dans ce qui revient à l'IA, ainsi que tout ce qui ressemble à un jeton cPanel.
- **Environnement minimal** : la commande ne reçoit que `HOME`, `USER`, `PATH` et `LANG` ; délai maximal et sortie limitée.
- **Journal** : chaque autorisation, refus et commande (sans sa sortie) est noté dans `terminal.log`, à côté du fichier des connexions ; `terminal_history_list` l'affiche.
- **Tout retirer** : `terminal_permissions_revoke` met fin aux durées et à l'accord « sans risque ».
- **Limite à connaître** : le classement repose sur le texte de la commande. Une commande peut cacher ce qu'elle fait (script, variables, code encodé) : elle est alors classée « à risque », mais **lisez toujours la commande** avant d'autoriser, surtout pendant une durée ouverte.
- **Le même piège que la page d'autorisation** : n'acceptez une demande que si vous venez de demander cette action à votre assistant.

## Protection du connecteur lui-même

Quand le connecteur est installé sur le compte cPanel qu'il gère (mode distant), l'IA ne doit pas pouvoir le casser ni l'affaiblir en passant par cPanel. Ce qui lui appartient est trouvé tout seul : le dossier d'où il tourne, les dossiers du paramétrage et des connexions, son domaine (d'après `public_url`) et la racine de ce domaine (`.htaccess` de Passenger). `connector_protection_get` en donne la liste.

- Ses fichiers ne sont jamais listés ni lus : ils contiennent le jeton d'API et les connexions.
- Toute action d'écriture (v2) qui les touche est refusée, sauf si vous l'autorisez dans la fenêtre de confirmation de votre client, **pour cette action seulement** : ni durée, ni « toujours », et une autorisation donnée avec `permissions_request` ne la couvre pas. Sont concernés : les fichiers de ses dossiers, la suppression ou le déplacement d'un dossier parent, le certificat SSL de son domaine, ses enregistrements DNS, redirections, racine, réglages PHP ou ModSecurity, la zone DNS ou la suppression d'un domaine parent, son jeton d'API, son application Node.js et les tâches cron qui tournent dans son dossier.
- Pour en déclarer davantage, ou indiquer l'emplacement du connecteur s'il n'est pas trouvé tout seul, dans le fichier de paramétrage :

```json
"connector_protection": {
  "paths": ["mcp-app"],
  "domains": ["mcp.example.com"],
  "token_names": ["mcp-connector"],
  "ask": true
}
```

`"ask": false` refuse ces modifications dans tous les cas, sans rien demander. Les dossiers déclarés ne sont jamais lisibles non plus.
