<p align="center"><img src="assets/logo/mcp-banner-1280x640.svg" alt="MCP" width="560"></p>

# cpanel-mcp-fr

> [!IMPORTANT]
> **Projet non officiel.** Ce projet est indépendant et n'est aucunement affilié à cPanel, L.L.C. ni à o2switch. Il n'est ni approuvé, ni sponsorisé, ni pris en charge par ces sociétés. Pour toute question sur ce connecteur, ouvrez une *issue* sur ce dépôt plutôt que de contacter leur support.

**Serveur [MCP](https://modelcontextprotocol.io) pour cPanel, conçu pour la sécurité et en lecture seule par défaut.** Il permet à un assistant IA (Claude, etc.) de consulter votre hébergement — domaines, certificats SSL, bases MySQL, fichiers, dépôts Git, comptes et messages e-mail, zone DNS, journaux d'erreurs — via l'API officielle de cPanel (UAPI) et IMAP. **Rien n'est modifié tant que vous n'activez pas l'écriture**, et ensuite chaque modification est validée par vous (ou, si vous le choisissez, seules les modifications simples se font sans demande) et inscrite dans un historique.

🇬🇧 [Read in English](README.md)

## Pourquoi un serveur MCP cPanel de plus ?

- **Lecture seule par défaut.** À l'installation, aucun outil ne crée, ne modifie ni ne supprime quoi que ce soit : les outils de lecture sont marqués `readOnlyHint` et les boîtes mail sont ouvertes en lecture seule (lire un message ne le marque pas comme lu). Les outils d'écriture et le terminal n'apparaissent que si vous les activez, assistant par assistant, et chaque modification porte une raison et va dans l'historique (voir [Outils d'écriture](#outils-décriture-v2-désactivés-par-défaut)).
- **Seulement ce que votre hébergeur permet.** Au démarrage, le serveur teste chaque fonction de cPanel sur *votre* compte et ne propose que les outils qui y fonctionnent. Les hébergeurs désactivent ou personnalisent souvent des fonctions (o2switch par exemple) : vous n'aurez jamais un outil voué à échouer. `capabilities_get` indique ce qui a été détecté et pourquoi.
- **Les secrets restent hors de la conversation.** Le jeton d'API et les mots de passe des boîtes mail restent sur votre machine (variables d'environnement et fichier de paramétrage local). Les fichiers sensibles ne sont jamais listés ni lus (`.env`, tout ce qui contient `secret`, `.ssh`, clés, `wp-config.php`, `.htpasswd`…), les chemins ne peuvent pas sortir du dossier personnel, la lecture est limitée en taille, les clés privées SSL ne sont pas exposées et le contenu des pièces jointes n'est pas renvoyé.
- **Votre jeton reste sur votre machine.** Le serveur tourne en local (stdio).

## Outils

Les outils sont nommés `branche_fonction` ou `branche_sousbranche_fonction`.

```
cpanel-mcp-fr                          [v2] = prévu pour la v2 (écriture, à activer explicitement) · [idée] = à vérifier
├── capabilities
│   ├── capabilities_get ............. Outils détectés, outils indisponibles et pourquoi, fonctions cPanel activées, état du fichier de paramétrage
│   └── workspace_info_get ........... Chemin absolu de l'espace de travail de cette connexion (dossier où elle peut voir et modifier des fichiers), chemin depuis le dossier personnel, ses droits (profil, écriture, terminal). Fait (0.29.0)
├── account
│   ├── account_overview_get ......... Tout pour s'orienter en un appel : compte, disque, chaque site (dossier, type, version PHP, SSL), applications Node.js, bases, outils disponibles ou non. Point de départ conseillé
│   ├── account_info_get ............. Infos du compte, quota disque, utilisation des ressources
│   └── account_disk_get ............. top : Occupation du disque : total et limite, répartition e-mails / bases / listes / fichiers, plus grosses boîtes et bases
├── domains
│   ├── domains_list ................. Tous les domaines (principal, supplémentaires, sous-domaines, alias) : type, racine, certificat SSL installé ou non (émetteur, expiration), redirection, et groupes de domaines qui partagent le même dossier
│   ├── domains_get .................. domain : Paramètres d'un domaine : type, racine, certificat SSL, redirection, autres domaines qui partagent son dossier
│   ├── domains_root_set ............. [v2] domain, document_root, confirm : Change la racine (dossier) d'un sous-domaine ou d'un domaine supplémentaire
│   ├── subdomains
│   │   ├── domains_subdomains_create ... [v2] name, parent_domain, document_root : Crée un sous-domaine ; la racine n'est jamais laissée à la valeur proposée par cPanel sans l'avoir indiquée
│   │   └── domains_subdomains_delete ... [v2] subdomain, confirm : Supprime un sous-domaine (son dossier reste)
│   ├── redirects
│   │   ├── domains_redirects_list ... Redirections : domaine et chemin d'origine, destination, permanente (301) ou temporaire (302), avec ou sans www
│   │   ├── domains_redirects_set .... [v2] domain, path, to, type, www : Crée ou modifie une redirection
│   │   └── domains_redirects_delete ... [v2] domain, path, confirm : Supprime une redirection
│   ├── shared_roots              (multidomaine : pas d'outil ni d'API dans cPanel, le serveur le fait lui-même)
│   │   ├── domains_shared_roots_list ... Groupes de domaines qui pointent vers le même dossier (calculé à partir de la racine de chaque domaine)
│   │   ├── domains_shared_roots_create ... [v2] domains, document_root, confirm : Fait pointer plusieurs domaines ou sous-domaines vers le même dossier : crée ceux qui manquent avec cette racine, change la racine des autres ; montre ce qui va changer avant d'agir
│   │   └── domains_shared_roots_remove ... [v2] domain, document_root, confirm : Sort un domaine d'un groupe en lui donnant son propre dossier
│   ├── aliases
│   │   ├── domains_aliases_create ... [v2] domain : Ajoute un domaine alias (le domaine doit pointer vers le serveur)
│   │   └── domains_aliases_delete ... [v2] domain : Retire un domaine alias. Confirmation demandée à l'utilisateur dans son client.
│   └── addons
│       ├── domains_addons_create .... [v2] domain, root : Ajoute un domaine supplémentaire avec son dossier
│       └── domains_addons_delete .... [v2] domain : Retire un domaine supplémentaire (le dossier et ses fichiers restent). Confirmation demandée à l'utilisateur dans son client.
├── ssl
│   ├── ssl_certificates_list ........ warn_days : Certificats par site, émetteur, expiration, jours restants, alertes
│   ├── ssl_certificates_get ......... domain : Certificat d'un domaine : noms couverts (www compris ou non), émetteur, dates, jours restants, type de clé, auto-signé ou non
│   ├── ssl_coverage_get ............. warn_days : Vérifie tous les domaines : sans certificat, expiré, expirant bientôt, auto-signé, www non couvert ; ce qui demande une action en premier
│   ├── letsencrypt               (outil Let's Encrypt d'o2switch, sans API connue : à vérifier)
│   │   ├── ssl_letsencrypt_list ..... [idée] Certificats gérés par l'outil Let's Encrypt et domaines qui peuvent en recevoir un
│   │   ├── ssl_letsencrypt_issue .... [idée] domain, include_www, confirm : Génère et installe un certificat (validation http-01, clé RSA 2048) ; jamais en mode simulation silencieuse
│   │   ├── ssl_letsencrypt_renew .... [idée] domain : Renouvelle un certificat (normalement automatique)
│   │   └── ssl_letsencrypt_delete ... [idée] domain, confirm : Retire le certificat d'un domaine
│   ├── autossl                   (AutoSSL de cPanel ; retiré chez o2switch, masqué s'il est absent)
│   │   ├── ssl_autossl_problems_get ... Problèmes signalés par AutoSSL pour chaque domaine (pourquoi le certificat n'a pas pu être émis)
│   │   ├── ssl_autossl_exclusions_list ... Domaines exclus d'AutoSSL
│   │   ├── ssl_autossl_run .......... [v2] Lance une vérification AutoSSL (émission ou renouvellement)
│   │   └── ssl_autossl_exclusions_set ... [v2] domain, excluded : Exclut un domaine d'AutoSSL ou le réintègre
│   ├── manual
│   │   ├── ssl_manual_install ....... [v2] domain, certificate_file, key_file, cabundle_file, confirm : Installe un certificat à partir de fichiers du dossier d'envoi local ; la clé privée est envoyée à cPanel sans jamais passer par l'IA
│   │   └── ssl_manual_delete ........ [v2] domain, confirm : Désinstalle le certificat d'un domaine
│   └── ssl_tls_get .................. domain : Connexion TLS à un site : protocole et chiffrement, chaîne de certificats, validité, correspondance du nom, TLS 1.0/1.1 encore acceptés ou non. Seuls les domaines du compte sont contactés (jamais d'adresse interne).
├── mysql
│   ├── mysql_restrictions_get ....... Règles de nommage : préfixe obligatoire, longueur maximale des noms de bases et d'utilisateurs
│   ├── databases
│   │   ├── mysql_databases_list ..... Bases (taille, utilisateurs), utilisateurs MySQL, version du serveur
│   │   ├── mysql_databases_create ... [v2] name : Crée une base (le préfixe du compte est ajouté si absent)
│   │   ├── mysql_databases_rename ... [v2] database, new_name, confirm : Renomme une base (les droits suivent)
│   │   ├── mysql_databases_delete ... [v2] database : Supprime une base ; une copie SQL est d'abord enregistrée sur cet ordinateur. Confirmation demandée à l'utilisateur dans son client.
│   │   └── mysql_databases_export ... [v2] database, what, tables : Exporte une base en fichier .sql enregistré sur cet ordinateur (structure, données ou les deux)
│   ├── users
│   │   ├── mysql_users_create ....... [v2] name : Crée un utilisateur ; mot de passe généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   ├── mysql_users_password_set ... [v2] user, confirm : Change le mot de passe : généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   ├── mysql_users_rename ....... [v2] user, new_name, confirm : Renomme un utilisateur (ses droits suivent)
│   │   └── mysql_users_delete ....... [v2] user, confirm : Supprime un utilisateur (les bases restent)
│   ├── privileges
│   │   ├── mysql_privileges_get ..... user, database : Droits d'un utilisateur sur une base
│   │   ├── mysql_privileges_set ..... [v2] user, database, grant, revoke : Donne ou retire des droits précis à un utilisateur sur une base ; « ALL PRIVILEGES » seulement si demandé explicitement
│   │   └── mysql_privileges_revoke_all ... [v2] user, database, confirm : Retire tout accès d'un utilisateur à une base
│   ├── remote
│   │   ├── mysql_remote_list ........ Adresses autorisées (IP, nom d'hôte, motif avec %) et leur note ; signale les entrées trop ouvertes comme « % »
│   │   ├── mysql_remote_add ......... [v2] host, note, current_ip : Autorise une adresse ; refuse « % » (tout Internet) et les motifs trop larges sauf confirmation renforcée. Confirmation demandée à l'utilisateur dans son client.
│   │   └── mysql_remote_remove ...... [v2] host, confirm : Retire une adresse autorisée
│   ├── tables
│   │   ├── mysql_tables_list ........ [v2] database : Tables d'une base : nombre de lignes (estimé), taille, moteur, interclassement
│   │   ├── mysql_tables_describe .... [v2] database, table : Structure d'une table : colonnes, types, valeurs par défaut, clés, index, clés étrangères
│   │   ├── mysql_tables_create ...... [v2] database, sql : Crée une table (CREATE TABLE montré avant exécution). Confirmation demandée à l'utilisateur dans son client.
│   │   ├── mysql_tables_alter ....... [v2] database, table, sql : Modifie la structure d'une table (ALTER TABLE) ; copie de la table enregistrée avant. Confirmation demandée à l'utilisateur dans son client.
│   │   └── mysql_tables_drop ........ [v2] database, table : Supprime une table ; export .sql enregistré sur cet ordinateur avant. Confirmation demandée à l'utilisateur dans son client.
│   ├── query
│   │   ├── mysql_query_read ......... [v2] database, sql, max_rows : Exécute une requête en lecture seule (SELECT, SHOW, DESCRIBE, EXPLAIN) dans une transaction READ ONLY ; nombre de lignes limité
│   │   └── mysql_query_write ........ [v2] database, sql : Exécute INSERT, UPDATE ou DELETE : simulée d'abord (nombre de lignes touchées, puis annulation), puis appliquée après confirmation. Confirmation demandée à l'utilisateur dans son client.
│   └── mysql_slowqueries_get ........ [idée] database : Requêtes lentes si l'hébergeur expose le journal ou les statistiques ; sinon le signale clairement (à vérifier : probablement non disponible chez o2switch)
├── files
│   ├── files_list ................... path, show_hidden : Contenu d'un dossier ; fichiers cachés ignorés par défaut, entrées sensibles toujours masquées
│   ├── files_read ................... path, start_line, lines, search, around, max_matches : Lit un fichier texte : en entier (taille limitée), seulement certaines lignes (start_line + lines), ou seulement les lignes autour d'un texte (search). Les lectures partielles acceptent des fichiers plus gros (2 Mo), seule la partie demandée est renvoyée. Fichiers sensibles toujours refusés
│   ├── files_info_get ............... path : Infos d'un fichier ou dossier : type, taille, droits, propriétaire, dernière modification (occupation globale : account_disk_get)
│   ├── files_folder_create .......... [v2] path* : Crée un dossier (le dossier parent doit exister ; refusé si le nom est pris). Fait (0.31.0)
│   ├── files_create ................. [v2] path*, content : Crée un fichier texte de 64 Ko au plus (n'écrase jamais un fichier existant). Fait (0.31.0)
│   ├── files_modify ................. [v2] path, content, expected_sha256 : Remplace le contenu d'un fichier texte ; refuse si le fichier a changé depuis la lecture (empreinte expected_sha256)
│   ├── files_import ................. [v2] file, to_folder, overwrite : Importe un fichier du dossier d'envoi local (outbox) vers le compte
│   ├── files_rename ................. [v2] path*, new_name* : Renomme un fichier ou un dossier dans le même dossier (refusé si le nom est pris ; déplacer : files_move, niveau 2). Fait (0.31.0)
│   ├── files_permissions_set ........ [v2] path*, mode* : Change les droits (ex. 644, 755) ; l'écriture pour tous (777, 666…) et les bits spéciaux sont toujours refusés. Fait (0.31.0)
│   ├── files_delete ................. [v2] path, confirm : Met un fichier ou dossier à la corbeille de cPanel ; jamais de suppression définitive
│   ├── trash
│   │   ├── files_trash_list ......... Contenu de la corbeille du gestionnaire de fichiers : nom, taille, date de suppression, chemin d'origine quand cPanel l'a noté
│   │   └── files_trash_restore ...... [v2] path* : Remet un élément de la corbeille à son emplacement d'origine (refusé si quelque chose s'y trouve). Fait (0.31.0)
│   ├── archives
│   │   ├── files_archives_create .... [v2] paths, archive, format : Copie des fichiers ou dossiers dans une archive compressée sur le compte ; n'écrase jamais une archive existante
│   │   ├── files_archives_extract ... [v2] archive, to_folder, overwrite : Extrait une archive dans un dossier ; refuse d'écraser des fichiers existants sauf confirmation
│   │   └── files_archives_download ... [idée] paths, format : Crée l'archive et l'enregistre sur cet ordinateur (dossier de téléchargement du fichier de paramétrage) ; à vérifier : téléchargement de fichiers binaires par l'API
│   ├── indexes
│   │   ├── files_indexes_list ....... dir : Réglage de chaque sous-dossier : hérité, standard, détaillé ou désactivé
│   │   ├── files_indexes_get ........ dir : Réglage d'un dossier
│   │   └── files_indexes_set ........ [v2] dir*, indexing* (inherit, standard, fancy, disabled) : Change le réglage d'un dossier. Fait (0.31.0)
│   ├── files_search ................. path, name, extension, content, max_depth, max_results, show_hidden : Recherche par nom (jokers * et ?), extension ou contenu, dans un dossier et ses sous-dossiers ; limites de profondeur, de résultats, de fichiers lus et de temps ; fichiers bloqués jamais listés ni lus
│   └── files_compare ................ path_a, path_b, context : Différences entre deux fichiers texte (format diff unifié) ; fichiers sensibles refusés
├── ftp
│   ├── accounts
│   │   ├── ftp_accounts_list ........ Comptes FTP : identifiant, dossier, espace utilisé, quota, type ; serveur et port de connexion
│   │   ├── ftp_accounts_create ...... [v2] login, domain, home, quota_mb : Crée un compte FTP limité à un dossier ; mot de passe généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   ├── ftp_accounts_modify ...... [v2] login, home, quota_mb : Modifie le dossier accessible ou le quota
│   │   ├── ftp_accounts_password_set ... [v2] login, confirm : Change le mot de passe : généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   └── ftp_accounts_delete ...... [v2] login, confirm : Supprime le compte FTP (les fichiers restent)
│   └── sessions
│       ├── ftp_sessions_list ........ Connexions FTP ouvertes : compte, adresse, activité, depuis quand
│       └── ftp_sessions_kill ........ [v2] login : Coupe une connexion FTP
├── ssh                           (toute action est confirmée par l'utilisateur dans son client)
│   ├── ssh_access_get ............... [v2] État de l'accès SSH : activé ou non, hôte, port, IP autorisées / limite autorisée, clés autorisées
│   ├── access
│   │   ├── ssh_access_list .......... [idée] IP autorisées (adresse, commentaire, date d'ajout, expiration) et limite : nombre maximum d'IP permis, nombre utilisé, places restantes
│   │   ├── ssh_access_add ........... [idée] ip, comment, current_ip : Autorise une IP ; refuse si la limite est atteinte (indique laquelle retirer). Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   │   └── ssh_access_remove ........ [idée] ip : Retire une IP autorisée. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   ├── keys
│   │   ├── ssh_keys_list ............ Clés publiques : nom, type, empreinte SHA256, autorisée ou non ; aucune clé privée n'est jamais demandée (API2 de cPanel)
│   │   ├── ssh_keys_import .......... [v2] name, public_key : Importe une clé publique ; refuse tout texte qui ressemble à une clé privée
│   │   ├── ssh_keys_authorize ....... [v2] name : Autorise une clé à se connecter. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   │   ├── ssh_keys_deauthorize ..... [v2] name : Retire l'autorisation d'une clé
│   │   └── ssh_keys_delete .......... [v2] name : Supprime une clé publique. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   └── commands
│       ├── ssh_commands_run ......... [v2] command, cwd, timeout_s : Exécute une commande sur le serveur. Chaque commande est montrée telle quelle et confirmée par l'utilisateur avant de partir ; sans client capable de demander cette confirmation, l'outil refuse. Clé privée lue localement, empreinte du serveur vérifiée, sortie tronquée.
│       └── ssh_commands_history ..... [v2] limit : Journal local des commandes : date, commande, confirmée ou refusée, code de sortie
├── terminal                      (commandes sur le serveur (mode distant, désactivé par défaut). L'utilisateur les autorise sur une page du connecteur protégée par le mot de passe du propriétaire : commandes de lecture sans risque une seule fois, les autres pour la commande ou une durée choisie, tout ce qui touche le connecteur à chaque fois ; secrets masqués. Sessions qui gardent leur état : plus tard (SSH))
│   ├── terminal_command_run ......... [v2] command, cwd, reason, timeout_seconds, approval_id : Lance une commande bash dans un dossier du compte. Si une autorisation est nécessaire, renvoie un lien à ouvrir par l'utilisateur ; l'IA relance ensuite avec approval_id seulement, et c'est la commande affichée sur la page qui est lancée. Environnement minimal, délai maximal, sortie limitée et secrets masqués. Fait (0.25.0)
│   ├── terminal_history_list ........ [v2] limit : Journal : autorisations, refus, commandes lancées avec code de sortie (jamais la sortie) ; durées en cours. Fait (0.25.0)
│   ├── terminal_permissions_revoke ... [v2] Retire toutes les durées accordées et l'accord « sans risque » : tout redemande. Sans confirmation, puisque l'accès diminue. Fait (0.25.0)
│   └── sessions
│       ├── terminal_sessions_open ... [v2] cwd, idle_timeout_min : Ouvre une session shell sur le serveur ; fermée automatiquement après une période d'inactivité. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│       ├── terminal_sessions_list ... [v2] Sessions ouvertes : identifiant, dossier courant, ouverture, dernière activité
│       ├── terminal_sessions_send ... [v2] session_id, input, enter, wait_ms : Envoie une saisie (commande ou réponse à un programme) ; chaque saisie est montrée telle quelle et confirmée par l'utilisateur avant d'être envoyée. Les programmes plein écran (nano, vim, top) ne sont pas pris en charge.
│       ├── terminal_sessions_read ... [v2] session_id, wait_ms : Lit la sortie apparue depuis la dernière lecture (tronquée si très longue)
│       ├── terminal_sessions_interrupt ... [v2] session_id : Interrompt la commande en cours (Ctrl+C)
│       └── terminal_sessions_close ... [v2] session_id : Ferme la session
├── cron                          (créer ou modifier une tâche est confirmé par l'utilisateur)
│   ├── jobs
│   │   ├── cron_jobs_list ........... Tâches planifiées : planning (minute heure jour mois jour-de-semaine), planning en clair, commande ; mots de passe, jetons et clés masqués dans les commandes (API2 de cPanel)
│   │   ├── cron_jobs_create ......... [v2] command, minute, hour, day, month, weekday, preset : Crée une tâche planifiée ; la commande et son planning sont montrés à l'utilisateur. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   │   ├── cron_jobs_modify ......... [v2] job_key, command, minute, hour, day, month, weekday, preset : Modifie la commande ou le planning d'une tâche ; l'avant et l'après sont montrés à l'utilisateur. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   │   └── cron_jobs_delete ......... [v2] job_key : Supprime une tâche planifiée. Confirmation demandée à l'utilisateur dans son client (pas par un paramètre que l'IA pourrait remplir).
│   └── email
│       ├── cron_email_get ........... Adresse qui reçoit par e-mail la sortie des tâches planifiées (vide = personne) (API2 de cPanel)
│       └── cron_email_set ........... [v2] email : Change cette adresse (vide = aucun e-mail)
├── git
│   ├── git_repositories_list ........ Dépôts Git™ Version Control et déploiements
│   ├── git_repositories_create ...... [v2] clone_url, path, name : Clone un dépôt distant dans un dossier du compte, ou crée un dépôt vide
│   ├── git_repositories_modify ...... [v2] repository, name, branch : Change le nom affiché ou la branche suivie
│   ├── git_repositories_pull ........ [v2] repository : Met à jour le dépôt depuis le dépôt distant
│   ├── git_repositories_delete ...... [v2] repository, confirm : Retire le dépôt de la gestion cPanel (les fichiers restent)
│   └── deployments
│       ├── git_deployments_list ..... repository : Historique des déploiements : mis en file, démarré, réussi ou échoué, commit déployé et son message
│       ├── git_deployments_run ...... [v2] repository, confirm : Lance le déploiement décrit par .cpanel.yml
│       └── git_deployments_rollback ... [v2] repository, target : Revient au déploiement précédent d'un dépôt (commit déployé avant) ou, à défaut, restaure le dossier depuis une sauvegarde ; uniquement si un état restaurable existe ; instantané website_snapshot_take avant, comparaison après. Confirmation demandée à l'utilisateur dans son client.
├── email
│   ├── accounts
│   │   ├── email_accounts_list ...... domain : Adresses e-mail : espace utilisé, quota, suspension (les redirections sont dans email_forwarders_list)
│   │   ├── email_accounts_create .... [v2] address, quota_mb, send_welcome : Crée une adresse e-mail ; le mot de passe est généré localement et enregistré dans le fichier de paramétrage, jamais affiché
│   │   ├── email_accounts_modify .... [v2] address, quota_mb, suspend_login, suspend_incoming, suspend_outgoing : Modifie une adresse : quota, suspension de la connexion / réception / envoi
│   │   ├── email_accounts_password_set ... [v2] address, confirm : Change le mot de passe : nouveau mot de passe généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   └── email_accounts_delete .... [v2] address, confirm : Supprime une adresse et tous ses messages
│   ├── forwarders
│   │   ├── email_forwarders_list .... domain : Redirections d'adresses et redirections de domaines entiers
│   │   ├── email_forwarders_create ... [v2] address, to : Crée une redirection d'une adresse vers une autre
│   │   └── email_forwarders_delete ... [v2] address, to, confirm : Supprime une redirection
│   ├── autoresponders
│   │   ├── email_autoresponders_list ... domain : Réponses automatiques d'un domaine : adresse, objet
│   │   ├── email_autoresponders_get ... address : Détail d'une réponse automatique : nom, objet, texte, HTML ou non, intervalle, dates de début et de fin
│   │   ├── email_autoresponders_set ... [v2] address, from_name, subject, body, html, interval_hours, start, stop : Crée ou modifie une réponse automatique
│   │   └── email_autoresponders_delete ... [v2] address, confirm : Supprime une réponse automatique
│   ├── lists                     (Mailman ; les abonnés se gèrent dans Mailman)
│   │   ├── email_lists_list ......... domain : Listes de diffusion : nom, domaine, publique ou privée, espace utilisé
│   │   ├── email_lists_create ....... [v2] name, domain, private : Crée une liste ; le mot de passe d'administration est généré localement et enregistré dans le fichier de paramétrage
│   │   ├── email_lists_modify ....... [v2] list, private, delegates : Modifie une liste : publique ou privée, administrateurs délégués
│   │   └── email_lists_delete ....... [v2] list, confirm : Supprime une liste et ses archives
│   ├── filters
│   │   ├── email_filters_list ....... address : Filtres d'une boîte ou du compte : nom, actif, règles et actions
│   │   ├── email_filters_get ........ filter_name, address : Règles et actions d'un filtre
│   │   ├── email_filters_set ........ [v2] filter_name, address, rules, actions, enabled : Crée ou modifie un filtre : règles (champ, condition, valeur) et actions (déplacer, rediriger, supprimer, refuser)
│   │   └── email_filters_delete ..... [v2] filter_name, address, confirm : Supprime un filtre
│   ├── spam
│   │   ├── email_spam_get ........... Réglages anti-spam : actif, seuil de score, dossier spam, suppression automatique et son seuil
│   │   └── email_spam_set ........... [v2] enabled, score_threshold, spam_box, auto_delete, auto_delete_score : Modifie les réglages anti-spam
│   ├── messages
│   │   ├── email_messages_list ...... address, limit, new_since_last_call, unread_only, folder : Derniers messages : uid, objet, aperçu, expéditeur, destinataires, date, taille, lu, indicateur, format (html, text, html+text), pièces jointes (part, nom, type PDF/PNG…, taille)
│   │   ├── email_messages_read ...... address, uid, folder, max_chars : Message complet : en-têtes, format, texte (HTML converti), pièces jointes (part, nom, type, taille)
│   │   ├── email_messages_modify .... [v2] address, uids, folder, seen, flagged, pinned : Marque comme lu / non lu, ajoute ou retire un indicateur, épingle
│   │   ├── email_messages_move ...... [v2] address, uids, folder, to_folder : Déplace des messages
│   │   └── email_messages_delete .... [v2] address, uids, folder, permanent, confirm : Met à la corbeille ; suppression définitive seulement avec permanent + confirm
│   ├── drafts                    (seul chemin pour envoyer : brouillon → modifications → envoi)
│   │   ├── email_drafts_create ...... [v2] address, reply_to_uid, reply_all, forward_uid, folder : Crée un brouillon vide, ou une réponse (reply_to_uid, reply_all) ou un transfert (forward_uid) pré-remplis ; renvoie draft_id
│   │   ├── email_drafts_list ........ [v2] address : Liste les brouillons : draft_id, objet, expéditeur, destinataires, dernière modification, pièces jointes
│   │   ├── email_drafts_get ......... [v2] address, draft_id : Aperçu complet du brouillon tel qu'il sera envoyé (signature comprise), avec les points à vérifier
│   │   ├── email_drafts_sender_set ... [v2] address, draft_id, from, display_name : Change l'expéditeur : adresse (boîte configurée ou alias autorisé) et nom affiché
│   │   ├── email_drafts_recipients_set ... [v2] address, draft_id, to, cc, bcc, mode : Change les destinataires (à, cc, cci) : remplacer, ajouter ou retirer
│   │   ├── email_drafts_subject_set ... [v2] address, draft_id, subject : Change l'objet
│   │   ├── email_drafts_body_set .... [v2] address, draft_id, body, format : Change le texte du message (la citation d'une réponse est conservée)
│   │   ├── email_drafts_signature_set ... [v2] address, draft_id, signature_id : Choisit la signature du brouillon, ou l'enlève
│   │   ├── email_drafts_attachments_add ... [v2] address, draft_id, file, from_uid, from_part, from_folder : Ajoute une pièce jointe : fichier du dossier d'envoi local, ou pièce jointe d'un autre message
│   │   ├── email_drafts_attachments_remove ... [v2] address, draft_id, part : Retire une pièce jointe du brouillon
│   │   ├── email_drafts_send ........ [v2] address, draft_id, confirm : Envoie le brouillon (SMTP), le range dans Envoyés et le retire des Brouillons ; sans confirm, renvoie seulement l'aperçu final
│   │   └── email_drafts_delete ...... [v2] address, draft_id, confirm : Supprime un brouillon
│   ├── attachments
│   │   └── email_attachments_get .... address, uid, part, folder : Enregistre une pièce jointe sur cet ordinateur et renvoie son chemin, nom, type, taille et SHA-256 ; le contenu n'est ni lu ni transmis
│   ├── folders
│   │   ├── email_folders_list ....... address, counts : Dossiers d'une boîte (réception, envoyés, brouillons, corbeille, spam, tes dossiers) avec nombre de messages et de non lus ; lecture seule
│   │   ├── email_folders_create ..... [v2] address, name, parent : Crée un dossier
│   │   ├── email_folders_rename ..... [v2] address, folder, new_name : Renomme un dossier
│   │   └── email_folders_delete ..... [v2] address, folder, confirm : Supprime un dossier (vide uniquement, sauf confirmation)
│   ├── signatures                (gardées localement : cPanel n'a pas d'API pour celles du webmail)
│   │   ├── email_signatures_list .... [v2] address : Liste les signatures : signature_id, nom, boîtes où elle est utilisée par défaut, aperçu
│   │   ├── email_signatures_get ..... [v2] signature_id : Contenu complet d'une signature (texte et HTML)
│   │   ├── email_signatures_create ... [v2] name, text, html, default_for : Crée une signature
│   │   ├── email_signatures_modify ... [v2] signature_id, name, text, html, default_for : Modifie une signature (seuls les champs donnés changent)
│   │   └── email_signatures_delete ... [v2] signature_id, confirm : Supprime une signature (les brouillons qui l'utilisent la perdent)
│   ├── auth
│   │   ├── email_auth_get ........... domain : État SPF, DKIM et DMARC de chaque domaine (valide, absent, incorrect, enregistrement attendu) et PTR du serveur. Les clés privées DKIM ne sont jamais lues
│   │   ├── email_auth_spf_set ....... [v2] domain : Installe ou répare l'enregistrement SPF recommandé d'un domaine (zone DNS modifiée). Confirmation demandée à l'utilisateur dans son client.
│   │   ├── email_auth_dkim_set ...... [v2] domain, enabled : Active ou désactive DKIM pour un domaine (la clé privée reste sur le serveur). Confirmation demandée à l'utilisateur dans son client.
│   │   └── email_auth_dmarc_set ..... [v2] domain, policy, report_email : Ajoute ou retire l'enregistrement DMARC d'un domaine. Confirmation demandée à l'utilisateur dans son client.
│   ├── routing
│   │   ├── email_routing_get ........ domain : Enregistrements MX et routage de chaque domaine (local, distant, automatique)
│   │   ├── email_routing_set ........ [v2] domain, routing : Change le routage d'un domaine (local, backup, remote, auto). Mal réglé, les mails n'arrivent plus. Confirmation demandée à l'utilisateur dans son client.
│   │   ├── email_routing_mx_add ..... [v2] domain, exchanger, priority : Ajoute un enregistrement MX. Confirmation demandée à l'utilisateur dans son client.
│   │   └── email_routing_mx_delete ... [v2] domain, exchanger, priority : Supprime un enregistrement MX. Confirmation demandée à l'utilisateur dans son client.
│   ├── default
│   │   ├── email_default_get ........ domain : Comportement de chaque domaine : refus avec message d'erreur, suppression silencieuse ou envoi vers une adresse
│   │   └── email_default_set ........ [v2] domain, action, target : Change ce comportement (refuser, supprimer, transférer vers une adresse)
│   └── delivery
│       ├── email_delivery_trace ..... address : Chemin que suivrait un message vers une adresse (boîte, redirections, filtres, serveur distant)
│       └── email_delivery_search .... [idée] sender, recipient, since, status : Recherche dans le journal des envois et réceptions : remis, refusé, en attente, avec la raison (à vérifier : pas de module UAPI EmailTrack, peut-être API2)
├── calendars                     (CalDAV, mêmes identifiants que la boîte)
│   ├── calendars_list ............... address : Calendriers d'une boîte (CalDAV) : identifiant, nom, couleur, description ; lecture seule
│   ├── calendars_create ............. [v2] address, name, color : Crée un calendrier
│   ├── calendars_delete ............. [v2] address, calendar, confirm : Supprime un calendrier et ses événements
│   ├── calendars_delegates_list ..... Calendriers partagés avec d'autres utilisateurs du compte (lecture ou modification)
│   ├── calendars_delegates_set ...... [v2] address, delegate, access : Partage un calendrier avec une autre boîte, change ou retire le partage
│   └── events
│       ├── calendars_events_list .... address, calendar, from, to, count : Événements entre deux dates (par défaut : aujourd'hui → 30 jours) : titre, début, fin, lieu, règle de répétition ; lecture seule
│       ├── calendars_events_get ..... address, event_id, calendar : Détail d'un événement : horaires, lieu, description, organisateur, participants et leur réponse, rappels ; descriptions traitées comme non fiables
│       ├── calendars_events_create ... [v2] address, calendar, title, start, end, all_day, location, description, attendees, reminder_minutes : Crée un événement
│       ├── calendars_events_modify ... [v2] address, calendar, event_id, title, start, end, location, description, attendees : Modifie un événement (seuls les champs donnés changent)
│       └── calendars_events_delete ... [v2] address, calendar, event_id, confirm : Supprime un événement
├── dns
│   ├── dns_zone_get ................. zone : Enregistrements DNS décodés, avec leur numéro de ligne
│   └── records
│       ├── dns_records_add .......... [v2] zone, name, type, value, ttl, priority : Ajoute un enregistrement
│       ├── dns_records_modify ....... [v2] zone, line, name, type, value, ttl, priority : Modifie un enregistrement repéré par son numéro de ligne, vérifié avant écriture
│       └── dns_records_delete ....... [v2] zone, line, confirm : Supprime un enregistrement ; refuse SOA et NS de la zone
├── errorlog
│   ├── webserver
│   │   └── errorlog_webserver_read ... domain, max_lines, search, since : Dernières erreurs du serveur web : erreurs et avertissements PHP, fichiers manquants, accès refusés, erreurs de .htaccess
│   └── suexec
│       └── errorlog_suexec_read ..... domain, max_lines, search, since : Derniers événements suEXEC : scripts (CGI, PHP exécutés au nom du compte) refusés par le serveur, le plus souvent à cause de mauvais droits ou propriétaire
├── stats
│   ├── stats_bandwidth_get .......... Bande passante par domaine
│   ├── stats_sites_list ............. Où ouvrir les rapports de visites (AWStats, Webalizer, Analog) de chaque domaine
│   ├── stats_traffic_get ............ [idée] domain, days : Visites jour par jour d'un domaine : pages vues, visiteurs, données (à vérifier : Stats::get_stats_daily, paramètres non confirmés)
│   └── stats_resources_get .......... [idée] Consommation CPU, mémoire, processus et entrées/sorties par rapport aux limites du compte (à vérifier : CloudLinux, pas d'API cPanel connue)
├── php
│   ├── php_versions_list ............ Version PHP globale du compte et de chaque site (hérite du global ou non), versions installées sur le serveur
│   ├── php_settings_list ............ domain, changed_only : Liste les réglages PHP et leur valeur, globalement ou pour un domaine : version, chaque option (valeur actuelle, valeur par défaut, modifiée ou non), lignes du php.ini personnalisé, emplacement des php.ini ; extensions : non exposées par l'API cPanel
│   ├── versions
│   │   └── php_versions_set ......... [v2] domains, version, confirm : Change la version PHP d'un ou plusieurs sites, ou le fait revenir à la version globale ; montre l'avant et l'après
│   ├── options
│   │   ├── php_options_set .......... [v2] domain, options : Change une ou plusieurs options, globalement ou pour un domaine ; refuse les noms inconnus et montre l'avant et l'après
│   │   └── php_options_reset ........ [v2] domain, names : Remet des options à leur valeur par défaut
│   ├── extensions                (« Sélectionner une version de PHP » de CloudLinux chez o2switch, sans API cPanel)
│   │   ├── php_extensions_list ...... [idée] version : Extensions disponibles et activées pour une version de PHP (via le sélecteur CloudLinux ou « php -m » en SSH)
│   │   └── php_extensions_set ....... [idée] version, enable, disable, confirm : Active ou désactive des extensions pour une version de PHP
│   ├── php_compatibility_check ...... domain, target : Avant un changement de version : compare une version PHP cible avec ce que déclarent les composants (composer.json, composer.lock, WordPress, extensions et thèmes « Requires PHP »). Le code n'est pas analysé et les fichiers de configuration ne sont pas lus : « aucune incompatibilité déclarée » n'est pas une garantie
│   └── php_compatibility_scan ....... [idée] domain, target : Analyse du code lui-même (fonctions supprimées, syntaxe) : à débattre — lecture de tout le code, risque de tomber sur des secrets, fiabilité faible sans environnement de test
├── apache
│   ├── handlers                  (gestionnaires Apache ; ceux du système ne sont ni modifiables ni supprimables)
│   │   ├── apache_handlers_list ..... origin : Gestionnaires : extension, programme, origine (système = fixé par l'hébergeur, utilisateur = créé sur le compte)
│   │   ├── apache_handlers_create ... [v2] extension*, handler* : Ajoute un gestionnaire utilisateur ; refusé si l'extension en a déjà un (système compris) ; un gestionnaire qui exécute du code (PHP, CGI…) est toujours demandé. Fait (0.33.0)
│   │   ├── apache_handlers_modify ... [v2] extension*, handler* : Remplace un gestionnaire utilisateur ; système refusé ; retour arrière donné. Fait (0.33.0)
│   │   └── apache_handlers_delete ... [v2] extension* : Retire un gestionnaire utilisateur ; système refusé ; le retour arrière redonne l'ancien gestionnaire. Fait (0.33.0)
│   └── mime                      (types MIME ; ceux du système ne sont ni modifiables ni supprimables)
│       ├── apache_mime_list ......... origin, search : Types MIME : type, extensions, origine (système ou utilisateur) ; recherche par extension ou type
│       ├── apache_mime_create ....... [v2] type*, extension* : Déclare un type MIME utilisateur ; refusé si le type ou l'extension est pris (système compris) ; les types de page ou de script (HTML, SVG, JS) sont toujours demandés. Fait (0.33.0)
│       ├── apache_mime_modify ....... [v2] type*, extension* : Donne une autre extension à un type MIME utilisateur ; système refusé ; retour arrière donné. Fait (0.33.0)
│       └── apache_mime_delete ....... [v2] type* : Retire un type MIME utilisateur ; système refusé ; le retour arrière redonne l'ancienne extension. Fait (0.33.0)
├── softaculous                   (API propre à Softaculous, via cPanel ; accès par jeton à vérifier)
│   ├── apps
│   │   ├── softaculous_apps_list .... [idée] search : Applications disponibles : nom, catégorie, version, description ; recherche par nom ou catégorie
│   │   └── softaculous_apps_install ... [idée] app, domain, path, site_name, admin_user, admin_email, language, confirm : Installe une application sur un domaine et un dossier ; base de données créée automatiquement ; mot de passe administrateur généré localement, enregistré dans le fichier de paramétrage, jamais affiché ; refuse un dossier qui contient déjà des fichiers
│   ├── installations
│   │   ├── softaculous_installations_list ... [idée] Applications installées : nom, version, dernière version disponible (mise à jour en attente), adresse, dossier, base de données, date d'installation, mise à jour automatique
│   │   ├── softaculous_installations_get ... [idée] installation_id : Détail d'une installation : version, chemin, base, extensions et thèmes, sauvegardes, réglages de mise à jour
│   │   ├── softaculous_installations_upgrade ... [idée] installation_id, backup_first, confirm : Met à jour une application ; fait une sauvegarde avant, sauf si désactivé
│   │   ├── softaculous_installations_autoupgrade_set ... [idée] installation_id, core, plugins, themes : Règle les mises à jour automatiques (application, extensions, thèmes)
│   │   └── softaculous_installations_remove ... [idée] installation_id, remove_files, remove_database, confirm : Désinstalle une application ; sauvegarde complète d'abord, puis fichiers et base retirés seulement si demandé
│   └── backups
│       ├── softaculous_backups_list ... [idée] installation_id : Sauvegardes : application, date, taille, contenu (fichiers, base)
│       ├── softaculous_backups_create ... [idée] installation_id : Sauvegarde une installation (fichiers et base)
│       └── softaculous_backups_restore ... [idée] backup, confirm : Restaure une sauvegarde ; l'état actuel est sauvegardé avant
├── errorpage
│   ├── errorpage_list ............... domain : Pour chaque site : codes d'erreur qui ont leur propre page, et règles ErrorDocument du .htaccess (prioritaires)
│   ├── errorpage_get ................ domain, code : Contenu de la page d'erreur d'un site pour un code, et la règle qui s'applique réellement (.htaccess, page cPanel ou page par défaut du serveur)
│   ├── errorpage_set ................ [v2] domain, code, content : Crée ou remplace la page d'erreur d'un site pour un code ; l'ancienne version part à la corbeille ; prévient si une règle du .htaccess l'emporte
│   └── errorpage_delete ............. [v2] domain, code, confirm : Retire la page d'erreur personnalisée (mise à la corbeille) ; le serveur reprend sa page par défaut
├── backups
│   ├── backups_list ................. Sauvegardes du compte disponibles
│   ├── backups_create ............... [v2] notify_email : Crée une sauvegarde complète du compte dans le dossier personnel (peut prendre du temps et de la place)
│   ├── restore
│   │   ├── backups_restore_list ..... path : Contenu d'un dossier dans les sauvegardes, avant de restaurer
│   │   ├── backups_restore_find ..... path : Sauvegardes qui contiennent un fichier ou un dossier : date, taille, identifiant
│   │   ├── backups_restore_file ..... [v2] path, backup_id, overwrite : Restaure un fichier ou un dossier depuis une sauvegarde ; sans écrasement par défaut (la version actuelle est d'abord copiée dans la corbeille). Confirmation demandée à l'utilisateur dans son client.
│   │   └── backups_restore_test ..... [v2] path, backup_id : Test de restauration dans un dossier isolé (~/.cpanel-mcp-restore-test), comparaison avec la version actuelle, puis suppression du dossier ; écrit des fichiers et consomme de l'espace disque. Confirmation demandée à l'utilisateur dans son client.
│   ├── backups_integrity_get ........ max_age_days : Contrôle des sauvegardes sans restauration : présence, date de la plus récente, archives du dossier personnel et leur taille (archive vide signalée). Vérification des métadonnées, pas un test de restauration
│   ├── backups_contents_check ....... paths, max_age_days : Fichiers importants présents dans les sauvegardes : nombre de sauvegardes qui les contiennent, date et taille de la plus récente ; signale un fichier absent de toutes les sauvegardes ou vide dans la sauvegarde. Contenu listé par le système de sauvegarde, archives non ouvertes
│   └── backups_archives_verify ...... [v2] archive, expect : Vérifie l'intégrité d'une archive de sauvegarde (empreinte, archive lisible jusqu'au bout, fichiers attendus) ; passe par le terminal (SSH), l'API cPanel ne permettant pas d'ouvrir une archive. Confirmation demandée à l'utilisateur dans son client.
├── api
│   └── api_search ................... query, limit : Cherche dans la documentation officielle de l'API cPanel (mots anglais ou français) et renvoie le lien direct de chaque page trouvée
├── logs
│   ├── logs_access_read ............. [idée] domain, lines, search : Dernières lignes du journal d'accès d'un domaine, avec filtre (adresse, page, code HTTP) (à vérifier : journaux bruts compressés, lecture par l'API incertaine)
│   ├── logs_archives_list ........... Archives mensuelles des journaux d'accès gardées dans le compte, avec leur taille
│   ├── logs_settings_get ............ Archivage mensuel des journaux activé ou non, suppression des anciennes archives
│   ├── logs_settings_set ............ [v2] archive, prune : Change ces réglages
│   ├── logs_phperrors_list .......... domain : Fichiers error_log de PHP d'un site, avec taille et date (lecture avec files_read)
│   └── logs_access_analyze .......... domain, max_lines, keep_query : Analyse des dernières lignes du journal d'accès : codes HTTP, pages les plus demandées, erreurs, robots et navigateurs, trafic par heure, attaques (wp-login, xmlrpc, recherche de .env/.git, injection SQL). Adresses IP anonymisées et paramètres d'adresse retirés par défaut (données personnelles, RGPD) ; lignes brutes jamais renvoyées
├── nodejs                        (applications Passenger (« Setup Node.js App ») ; à vérifier : le sélecteur CloudLinux d'o2switch peut ne pas les lister)
│   ├── nodejs_apps_list ............. Applications : nom, dossier, domaine et adresse, mode, état ; variables d'environnement par nom seulement (jamais les valeurs)
│   ├── nodejs_apps_restart .......... [v2] name : Redémarre une application
│   ├── nodejs_apps_enable ........... [v2] name, enabled : Active ou désactive une application
│   ├── nodejs_apps_modify ........... [v2] name, domain, base_uri, mode, env_name : Change le domaine, l'adresse, le mode ou une variable d'environnement (valeur secrète lue dans le fichier de paramétrage, jamais donnée par l'IA)
│   ├── nodejs_apps_deps_install ..... [v2] name : Installe les dépendances (npm install)
│   └── nodejs_apps_versions_list .... [idée] Versions de Node.js et Python disponibles (à vérifier : sélecteur CloudLinux d'o2switch)
├── security
│   ├── security_lastlogin_get ....... Adresse IP de la dernière connexion à cPanel (une adresse inconnue est un signal d'alerte)
│   ├── ipblocker
│   │   ├── security_ipblocker_list ... [idée] Adresses bloquées (à vérifier : pas de fonction de liste dans l'API, lecture des règles .htaccess)
│   │   ├── security_ipblocker_add ... [v2] ip : Bloque une adresse, une plage ou un réseau (CIDR) ; refuse de bloquer l'adresse actuelle de l'utilisateur
│   │   └── security_ipblocker_remove ... [v2] ip : Débloque une adresse
│   ├── privacy
│   │   ├── security_privacy_list .... dir : Sous-dossiers et leur protection
│   │   ├── security_privacy_get ..... dir : Protection d'un dossier : nom affiché, utilisateurs autorisés (jamais leurs mots de passe)
│   │   ├── security_privacy_set ..... [v2] dir, enabled, name : Active ou retire la protection d'un dossier
│   │   ├── security_privacy_users_add ... [v2] dir, user : Ajoute un utilisateur ; mot de passe généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   └── security_privacy_users_delete ... [v2] dir, user : Retire un utilisateur
│   ├── hotlink
│   │   ├── security_hotlink_get ..... Activée ou non, sites autorisés, extensions protégées, redirection
│   │   └── security_hotlink_set ..... [v2] enabled, allowed_urls, extensions, redirect_url : Active, règle ou retire la protection
│   ├── modsecurity
│   │   ├── security_modsecurity_list ... ModSecurity activé ou non pour chaque domaine
│   │   └── security_modsecurity_set ... [v2] domains, enabled : Active ou désactive ModSecurity pour des domaines ; la désactivation est confirmée par l'utilisateur dans son client.
│   ├── security_permissions_list .... path, max_depth : Droits dangereux : modifiable par tous (777, 666…), fichiers au-delà de 644, dossiers au-delà de 755, fichiers de configuration lisibles par tous ; aucun contenu lu
│   └── security_headers_get ......... url : En-têtes de sécurité d'une page : HSTS, CSP, X-Content-Type-Options, protection contre l'intégration, Referrer-Policy, Permissions-Policy, versions de logiciels révélées ; note de A à F. Seuls les domaines du compte sont contactés (jamais d'adresse interne).
├── audit                         (résumé en lecture seule des autres outils)
│   └── audit_security_get ........... Risques classés par gravité : certificats expirés ou proches, AutoSSL, MySQL distant ouvert à tous, ModSecurity désactivé, PHP en fin de vie, FTP anonyme, SPF/DKIM, liste des fichiers visible, dernière connexion. Une vérification impossible est signalée sans bloquer les autres
├── contacts                      (CardDAV, mêmes identifiants que la boîte)
│   ├── contacts_settings_get ........ Adresses CalDAV et CardDAV pour connecter un téléphone ou un logiciel de messagerie, carnet partagé activé ou non (aucun mot de passe affiché)
│   ├── contacts_books_list .......... address : Carnets d'adresses d'une boîte (CardDAV) ; lecture seule
│   ├── contacts_list ................ address, book, search, count : Contacts d'un carnet, triés par nom, avec recherche sur nom, organisation, adresse ou téléphone ; lecture seule
│   ├── contacts_get ................. address, id, book : Fiche complète : adresses, téléphones, organisation, fonction, adresses postales, anniversaire, sites, note (notes traitées comme non fiables)
│   ├── contacts_create .............. [v2] address, name, email, phone, note : Ajoute un contact
│   ├── contacts_modify .............. [v2] address, id, fields : Modifie un contact
│   └── contacts_delete .............. [v2] address, id : Supprime un contact. Confirmation demandée à l'utilisateur dans son client.
├── website
│   ├── website_structure_get ........ domain : Organisation d'un site : dossier, point d'entrée, CMS ou framework probable avec preuves (WordPress, Joomla, Drupal, PrestaShop, Laravel, Symfony, Node.js…), dépendances de composer.json / package.json, .htaccess, application Node.js ; fichiers sensibles non lus
│   ├── website_snapshot_take ........ domains, label : Instantané avant un changement : code HTTP, adresse finale, titre, taille et empreinte de la page, erreurs, version PHP ; gardé sur le serveur MCP (50 au plus), pas dans cPanel. Seuls les domaines du compte sont contactés (jamais d'adresse interne).
│   ├── website_snapshot_compare ..... before, after : Compare avec un instantané et liste les régressions : site en panne ou en erreur, code changé, redirection changée, titre, taille, nouvelles erreurs, version PHP
│   ├── website_checks_run ........... checks, suite, save_as, errors_since : Tests personnalisés après une intervention : code attendu, redirection attendue, texte présent ou absent, temps maximum, nouvelles erreurs depuis une heure donnée ; liste enregistrable sous un nom (sur le serveur MCP, pas dans cPanel). Seuls les domaines du compte sont contactés
│   └── website_checks_list .......... Listes de vérifications enregistrées : nom, nombre de vérifications, adresses
├── wordpress
│   ├── wordpress_sites_list ......... Installations trouvées, version de WordPress, version PHP du site, points à vérifier : readme.html, xmlrpc.php, debug.log laissé dans wp-content, uploads modifiable par tous
│   ├── wordpress_plugins_list ....... path : Extensions : dossier, nom, version, versions PHP et WordPress requises (lues dans l'en-tête des fichiers) ; activée ou non est dans la base, non lue
│   ├── wordpress_themes_list ........ path : Thèmes : dossier, nom, version, thème parent, version PHP requise (en-tête de style.css)
│   └── wordpress_vulnerabilities_check ... [idée] path : Rapproche les versions des extensions et thèmes d'une base de vulnérabilités connues (WPScan…) : à débattre — contact d'un site extérieur (contraire à la règle actuelle), clé d'API à stocker, liste de tes extensions envoyée à un tiers, données à tenir à jour. Alternative sans ces risques : l'assistant cherche lui-même à partir de wordpress_plugins_list
├── http                          (domaines du compte seulement, adresses publiques vérifiées à la connexion, redirections revérifiées, 10 s et 512 Ko au plus)
│   ├── http_sites_check ............. domains : Les sites répondent-ils ? Page d'accueil de chaque domaine : code HTTP, redirections, temps de réponse, problème de certificat ; une redirection qui quitte le compte est signalée, pas suivie
│   └── http_url_get ................. url, method, expect_status, expect_text : Teste une adresse : code, redirections, temps, taille, titre, en-têtes (valeurs des cookies masquées), certificat, texte ou code attendu présent ou non
├── diagnostics
│   ├── diagnostics_scan ............. include_http : Bilan complet en un appel : audit de sécurité, disque, erreurs récentes par site, sauvegardes, réponse de chaque site ; problèmes classés par gravité avec preuve et action conseillée. Résultats séparés : observed (faits constatés, avec preuve), probable_causes (appuyées par une preuve), hypotheses_to_verify (plausibles, non démontrées), not_checked (ce qui n'a pas pu être vu, et pourquoi).
│   ├── diagnostics_site_get ......... domain : Pourquoi un site ne marche pas : croise réponse HTTP, certificat, DNS, dossier et page d'accueil, version PHP, erreurs récentes. Seuls les domaines du compte sont contactés. Résultats séparés : observed (faits constatés, avec preuve), probable_causes (appuyées par une preuve), hypotheses_to_verify (plausibles, non démontrées), not_checked (ce qui n'a pas pu être vu, et pourquoi).
│   ├── diagnostics_performance_get ... domain, samples : Pourquoi un site est lent : mesures répétées, compression et cache, ressources du compte, erreurs de mémoire ou de temps (corrélation, pas causalité). Résultats séparés : observed (faits constatés, avec preuve), probable_causes (appuyées par une preuve), hypotheses_to_verify (plausibles, non démontrées), not_checked (ce qui n'a pas pu être vu, et pourquoi).
│   ├── diagnostics_dependencies_get ... Carte du compte : sites, dossiers partagés ou non, versions PHP, applications Node.js, dépôts Git, bases de données ; le lien site → base est seulement deviné par le nom et marqué incertain (fichiers de configuration non lus)
│   └── diagnostics_impact_get ....... [v2] tool*, args : Ce que ferait une action d'écriture (avant / après), si elle touche le connecteur, comment elle serait approuvée, comment l'annuler, dernière fois qu'elle a été faite ; ne modifie rien. Fait (0.28.0)
├── monitoring                    (à la demande (pas de processus permanent) ; une tâche planifiée de l'assistant peut l'appeler régulièrement)
│   ├── monitoring_status_get ........ État de santé résumé (ok, avertissement, problème), nombre de problèmes constatés par gravité, les 5 plus importants, points à vérifier, heure de la mesure
│   ├── monitoring_disk_get .......... warn_percent : Espace disque par rapport à un seuil, et ce qui prend le plus de place
│   └── monitoring_errors_get ........ domains, max_lines : Erreurs récentes par site : nombre par type (PHP fatal, avertissements, fichiers manquants, accès refusé, ModSecurity, limites…), messages les plus fréquents, évolution sur 24 h
├── history                       (rempli par les actions v2, sans aucun secret)
│   ├── outbox_files_list ............ [v2] limit : Noms, tailles et dates des fichiers en attente dans le dossier d'envoi (seul dossier d'où un fichier peut partir) ; jamais leur contenu. Fait (0.28.0)
│   └── history_changes_list ......... [v2] since, tool : Actions réalisées : date, outil, cible, résultat, qui a confirmé ; mots de passe et jetons jamais enregistrés
├── output
│   └── output_page_get .............. cursor : Page suivante d'un résultat trop long (60 000 caractères par page) ; pages gardées 10 minutes en mémoire, pour le client qui a demandé, jamais sur disque
├── permissions                   (l'IA demande, seul l'utilisateur accepte (fenêtre de confirmation du client) ; proposé seulement quand un profil masque des outils ; désactivable avec "permission_requests": false)
│   ├── permissions_request .......... kind, toolsets, reason, duration_minutes : Demande l'accès à des branches masquées par le profil ; l'utilisateur choisit la durée (par défaut : la session) ou coche « toujours » (enregistré dans le fichier de paramétrage). Raison de l'IA affichée comme non vérifiée ; refus si le client ne sait pas afficher la confirmation ; après 3 refus en 10 minutes, plus de demande pendant 10 minutes
│   ├── permissions_list ............. Autorisations accordées : branches, jusqu'à quand, permanentes ou non, raison donnée
│   ├── permissions_revoke ........... toolsets : Retire des autorisations (session et permanentes), sans confirmation puisque l'accès diminue ; « all » retire tout
│   └── permissions_request (write) ... [v2] Même demande pour débloquer les outils d'écriture (v2) : branchée quand la v2 existera ; chaque action sensible gardera sa propre confirmation
├── connector                     (protège le connecteur quand il est installé sur le compte cPanel qu'il gère : son dossier n'est jamais lisible ; toute modification qui le concerne demande l'accord de l'utilisateur, action par action)
│   ├── connector_protection_get ..... Ce qui appartient au connecteur et est protégé : dossiers (code, paramétrage, connexions, racine de son domaine avec le .htaccess de Passenger), domaine (adresse publique), jetons d'API déclarés. Toujours disponible
│   └── connector_change_confirm (garde-fou) ... [v2] Appliqué par tous les outils d'écriture : une action qui touche un fichier du connecteur, un dossier parent (suppression, déplacement), son domaine (SSL, DNS, redirection, racine, PHP, ModSecurity, suppression), un domaine parent (zone DNS, suppression), son jeton d'API, son application Node.js ou une tâche cron dans son dossier est refusée, sauf accord de l'utilisateur dans la fenêtre de confirmation, pour cette action seulement (ni durée, ni « toujours », permissions_request ne la couvre pas). "ask": false = toujours refusée. Code et tests prêts, branché sur les outils v2
└── admin                         (panneau de gestion (mode distant) sur https://<serveur>/admin, pour le propriétaire, pas pour l'IA : rien n'est visible sans le mot de passe du propriétaire ; session signée de 30 min, jeton anti-falsification dans chaque formulaire, aucun script ; désactivable avec "admin_panel": false)
    ├── admin_session_login .......... [v2] Page de connexion : mot de passe du propriétaire ; sans session, toutes les pages du panneau ne montrent que cette demande. Fait (0.26.0)
    ├── admin_settings_update ........ [v2] Réglages : assistants autorisés, adresses IP, durées des jetons, profils d'outils, pagination, terminal (activation, délai, sortie), protection du connecteur. Valeurs vérifiées, fichier enregistré (droits 600), redémarrage. Non modifiables : jeton cPanel, mot de passe du propriétaire. Fait (0.26.0)
    ├── admin_connections_revoke ..... [v2] Connexions : assistants connectés et clés fixes (dernière utilisation), retrait un par un ou tous ; autorisations du terminal. Fait (0.26.0)
    ├── admin_update_check ........... [v2] Recherche les mises à jour sur le dépôt git : nouveaux changements et lignes ajoutées au CHANGELOG, fichiers modifiés à la main. Fait (0.26.0)
    ├── admin_update_apply ........... [v2] Installe exactement la version affichée (avance rapide seulement), installe les dépendances, compile et redémarre ; si la compilation échoue, remet la version précédente. Lancé par le propriétaire, jamais par l'IA. Fait (0.26.0)
    └── admin_connector_restart ...... [v2] Redémarre le connecteur (Passenger : tmp/restart.txt). Fait (0.26.0)
```

| Outil | API cPanel / protocole |
|---|---|
| `account_info_get` | `Variables`, `Quota`, `ResourceUsage` |
| `domains_list`, `domains_get`, `domains_shared_roots_list` | `DomainInfo`, `SubDomain`, `SSL`, `Mime` |
| `domains_redirects_list` | `Mime::list_redirects` |
| `api_search` | index public de la documentation (api.docs.cpanel.net) |
| `ssl_certificates_list`, `ssl_certificates_get`, `ssl_coverage_get` | `SSL::installed_hosts` |
| `ssl_autossl_problems_get`, `ssl_autossl_exclusions_list` | `SSL::get_autossl_problems`, `SSL::get_autossl_excluded_domains` |
| `mysql_databases_list`, `mysql_privileges_get`, `mysql_remote_list`, `mysql_restrictions_get` | `Mysql` |
| `files_list`, `files_read`, `files_info_get` | `Fileman` |
| `ftp_accounts_list` | `Ftp::list_ftp_with_disk` |
| `git_repositories_list` | `VersionControl`, `VersionControlDeployment` |
| `account_disk_get` | `Quota`, `Email`, `Mysql` |
| `email_accounts_list`, `email_forwarders_list`, `email_autoresponders_list`, `email_autoresponders_get`, `email_lists_list`, `email_filters_list`, `email_filters_get`, `email_spam_get` | `Email` |
| `email_messages_list`, `email_messages_read`, `email_attachments_get` | IMAP (serveur trouvé avec `Email::get_client_settings`) |
| `dns_zone_get` | `DNS::parse_zone` |
| `errorlog_webserver_read`, `errorlog_suexec_read` | `Stats::get_site_errors` |
| `stats_bandwidth_get` | `Stats::get_bandwidth` |
| `php_versions_list`, `php_settings_list` | `LangPHP` |
| `apache_handlers_list` | `Mime::list_handlers` |
| `apache_mime_list` | `Mime::list_mime` |
| `errorpage_list`, `errorpage_get` | `Fileman` (pages `<code>.shtml`, règles `.htaccess`) |
| `backups_list` | `Backup::list_backups` |
| `email_auth_get` | `EmailAuth::validate_current_spfs`, `validate_current_dkims`, `validate_current_dmarcs`, `validate_current_ptrs` |
| `email_routing_get`, `email_default_get`, `email_delivery_trace` | `Email::list_mxs`, `Email::list_default_address`, `Email::trace_delivery` |
| `contacts_settings_get`, `calendars_delegates_list` | `DAV::get_calendar_contacts_config`, `DAV::has_shared_global_addressbook`, `CCS::list_delegates` |
| `security_lastlogin_get` | `LastLogin::get_last_or_current_logged_in_ip` |
| `security_privacy_list`, `security_privacy_get` | `DirectoryPrivacy::list_directories`, `is_directory_protected`, `list_users` |
| `security_hotlink_get` | `Mime::list_hotlinks` |
| `security_modsecurity_list` | `ModSecurity::list_domains` |
| `files_indexes_list`, `files_indexes_get` | `DirectoryIndexes::list_directories`, `get_indexing` |
| `ftp_sessions_list` | `Ftp::list_sessions` |
| `stats_sites_list` | `Stats::list_sites` |
| `logs_archives_list`, `logs_settings_get`, `logs_phperrors_list` | `LogManager::list_archives`, `get_settings`, `list_error_logs` |
| `backups_restore_list`, `backups_restore_find` | `Restore::directory_listing`, `Restore::query_file_info` |
| `nodejs_apps_list` | `PassengerApps::list_applications` |
| `php_compatibility_check` | `Fileman::get_file_content` on composer.json / composer.lock / WordPress headers, `LangPHP::php_get_vhost_versions` |
| `website_checks_run`, `website_checks_list` | HTTPS to the account's own domains, `Stats::get_site_errors` |
| `backups_contents_check` | `Restore::query_file_info`, `Fileman::get_file_information` |
| `email_folders_list` | IMAP `LIST` / `STATUS` (mot de passe de la boîte dans le fichier de paramétrage) |
| `files_trash_list` | `Fileman::list_files` sur `~/.trash` |
| `git_deployments_list` | `VersionControlDeployment::retrieve` |
| `cron_jobs_list`, `cron_email_get` | API 2 `Cron::listcron`, `Cron::get_email` |
| `ssh_keys_list` | API 2 `SSH::listkeys`, `SSH::fetchkey` (clés publiques seulement) |
| `calendars_*`, `contacts_*` | CalDAV / CardDAV `PROPFIND` et `REPORT` sur le serveur d'agenda de cPanel (port 2080) |
| `account_overview_get` | `Variables`, `Quota`, `DomainInfo`, `LangPHP`, `PassengerApps`, `Mysql` |
| `output_page_get` | aucune (pages d'un résultat précédent, gardées 10 minutes en mémoire) |
| `files_search`, `files_compare`, `security_permissions_list`, `website_structure_get`, `wordpress_*` | `Fileman::list_files`, `Fileman::get_file_content` (deny list applied) |
| `backups_integrity_get` | `Backup::list_backups`, `Restore::directory_listing`, `Fileman::list_files` |
| `http_sites_check`, `http_url_get`, `security_headers_get`, `ssl_tls_get` | direct HTTPS/TLS connection from the server to the account's own domains (see Security) |
| `diagnostics_*`, `monitoring_*`, `website_snapshot_*` | combination of the tools above, `Stats::get_site_errors`, `ResourceUsage::get_usages`, `PassengerApps`, `VersionControl` |
| `logs_access_analyze` | `Fileman::get_file_content` on `access-logs/<domain>` (8 MB max) |
| `audit_security_get` | combinaison des appels ci-dessus (plus `SSL`, `Mysql::get_host_notes`, `LangPHP`, `Ftp::allows_anonymous_ftp`) |

## Connecter le serveur, étape par étape

### 1. Vérifier les prérequis

- **Node.js 20.19 ou plus récent** (ou 22.12 ou plus récent) sur l'ordinateur où tourne votre client MCP. Vérifiez avec `node -v` dans un terminal ; sinon, installez-le depuis [nodejs.org](https://nodejs.org).
- **Un accès réseau à votre cPanel** sur le port **2083** (HTTPS). Certains réseaux d'entreprise ou d'école bloquent ce port : si vous ne pouvez pas ouvrir `https://votre-serveur:2083` dans un navigateur depuis cet ordinateur, le serveur MCP n'y arrivera pas non plus.

### 2. Trouver le nom d'hôte et le nom d'utilisateur

- **Hôte** : le nom du serveur dans l'adresse de votre cPanel. Si vous vous connectez à `https://votreserveur.o2switch.net:2083/…`, l'hôte est `votreserveur.o2switch.net`. Utiliser le nom du serveur (plutôt que `votredomaine.fr`) évite les alertes de certificat.
- **Nom d'utilisateur** : votre identifiant cPanel, aussi affiché sur l'accueil de cPanel dans *Informations générales › Utilisateur actuel*.

### 3. Créer un jeton d'API

1. Dans cPanel, ouvrez **Sécurité › Gérer les jetons d'API** (*Manage API Tokens*) et cliquez sur **Créer**.
2. Nommez-le selon son usage (par ex. `mcp-lecture`).
3. Fixez une **date d'expiration** (par ex. 3 à 6 mois). Vous en créerez un nouveau à l'expiration.
4. Si votre cPanel propose de limiter le jeton à certaines fonctions, ne gardez que celles que l'IA doit voir.
5. Cliquez sur **Créer** et copiez le jeton **tout de suite** : cPanel ne l'affiche qu'une fois.

Traitez le jeton comme un mot de passe : ne le collez jamais dans une conversation avec une IA, ne le mettez jamais dans Git. S'il fuite, révoquez-le sur la même page.

### 4. Ajouter le serveur à votre client MCP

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

Les assistants qui fonctionnent dans un navigateur (claude.ai, ChatGPT, Copilot Studio, Le Chat…) ne peuvent pas lancer un programme sur votre ordinateur : ils utilisent le [mode distant](#installer-sur-un-serveur-mode-distant).

**Windows** : si le client indique que `node` est introuvable, donnez son chemin complet comme commande, par exemple `"command": "C:/Program Files/nodejs/node.exe"`.

### 5. (Facultatif) Ajouter vos boîtes mail pour les outils de messages

`email_messages_list`, `email_messages_read` et `email_attachments_get` lisent les boîtes en IMAP, ce qui demande le mot de passe de chaque boîte (le jeton cPanel ne permet pas de lire les e-mails). Les mots de passe vont dans un **fichier de paramétrage local**, jamais dans la conversation :

| Système | Emplacement par défaut |
|---|---|
| macOS / Linux | `~/.config/cpanel-mcp-fr/config.json` |
| Windows | `%APPDATA%\cpanel-mcp-fr\config.json` |

Vous pouvez choisir un autre emplacement avec la variable d'environnement `CPANEL_MCP_CONFIG` (chemin complet du fichier). Un exemple complet se trouve dans [`config.example.json`](config.example.json).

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

### 6. Vérifier que tout fonctionne

Demandez à votre assistant : *« Appelle capabilities_get sur cPanel. »* Vous devez voir :

- `ok: true` et votre domaine principal dans `account` ;
- la liste des outils avec `available` / `unavailable` et la raison ;
- `settings_file.found: true` et vos boîtes mail, si vous en avez configuré (les mots de passe ne sont jamais affichés) ;
- aucun `warnings`.

Essayez ensuite une question simple : *« Lesquels de mes certificats SSL expirent bientôt ? »*

### Dépannage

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

## Installer sur un serveur (mode distant)

Par défaut, le serveur tourne sur votre ordinateur (mode local, `stdio`). En **mode distant**, il tourne sur un serveur web (par exemple votre hébergement o2switch) et votre assistant IA s'y connecte par Internet : Claude, ChatGPT, Copilot, Le Chat, Gemini, ou un outil de développement (Claude Code, Codex, Cursor, VS Code…). Le jeton cPanel reste sur le serveur : il ne passe jamais par l'IA.

**Qui peut s'en servir ?** Seulement un client que vous avez approuvé vous-même. Au moment de la connexion, une page vous demande le **mot de passe du propriétaire**, que vous choisissez à l'installation. Sans lui, aucun accès n'est donné, même à quelqu'un qui connaît l'adresse du serveur.

### Ce qui protège votre cPanel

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

### Recommandé : installer le connecteur dans un compte séparé (Lune o2switch)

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

#### Déplacer une installation existante vers une Lune

1. Installez dans la Lune (étapes ci-dessus) et vérifiez que `https://mcp.<utilisateur>.odns.fr/` répond.
2. Dans votre assistant, supprimez l'ancien connecteur et ajoutez `https://mcp.<utilisateur>.odns.fr/mcp`.
3. Dans le cPanel du compte principal : Manage API Tokens › révoquez l'**ancien** jeton (celui de l'ancienne installation, `cpanel-mcp-fr-…`).
4. Toujours dans le compte principal : Setup Node.js App › supprimez l'application `cpanel-mcp-fr`, puis Sous-domaines › supprimez l'ancien sous-domaine, et enfin, dans le Gestionnaire de fichiers, les dossiers `~/cpanel-mcp-fr`, `~/.config/cpanel-mcp-fr` et celui de l'ancien sous-domaine.

### Installation rapide (un script)

Dans le Terminal cPanel (hébergeurs avec « Setup Node.js App », comme o2switch) :

```sh
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.example.com
```

Le script affiche ce qu'il va faire et attend votre accord, puis : crée le sous-domaine (dossier `~/mcp.example.com`, ou `--dir`), demande un certificat à AutoSSL, crée l'application Node.js, installe et compile le code, crée un jeton d'API cPanel dédié (1 an) et l'enregistre dans le fichier de paramétrage (droits 600) sans jamais l'afficher, lance `remote-setup` où **vous** tapez le mot de passe du propriétaire, redémarre l'application et vérifie l'adresse. Il ne supprime rien et saute ce qui existe déjà : relancez-le pour mettre à jour.

- Si l'hébergeur a désactivé AutoSSL, le script le dit : générez le certificat dans cPanel (Let's Encrypt SSL), puis relancez-le.
- Le jeton créé a un accès complet au compte (cPanel ne permet pas de le limiter) ; le connecteur ne fait pourtant que lire, et ce jeton est protégé (voir Protection du connecteur lui-même).

- À la fin, le script vérifie que l'adresse répond et qu'un assistant peut s'enregistrer (requête POST). En cas de problème, il explique quoi faire et s'arrête : corrigez, puis relancez-le.

### Problèmes rencontrés sur un hébergement mutualisé (o2switch)

Constatés lors d'une vraie installation ; le script les évite ou les signale depuis la version 0.24.4.

| Symptôme | Cause | Solution |
|---|---|---|
| `install-cpanel.sh: ligne …: /dev/fd/62: No such file or directory` | Le Terminal cPanel tourne dans CageFS, sans `/dev/fd`. | Corrigé en 0.24.1 : `git -C ~/cpanel-mcp-fr pull`, puis relancez le script. |
| Let's Encrypt : `acme: error code 403 … Invalid response from http://…/.well-known/acme-challenge/…` | Le dossier du sous-domaine (700) ou son `.htaccess` Passenger (600) ne sont pas lisibles par le serveur web. | Corrigé en 0.24.3 ; sur une installation plus ancienne : `chmod 755 ~/mcp.example.com` et `chmod 644 ~/mcp.example.com/.htaccess`, puis « Générer » à nouveau dans Let's Encrypt SSL. |
| `curl -sI http://mcp.example.com/` répond `403 Forbidden` | Même cause : droits du dossier ou du `.htaccess`. | Mêmes commandes `chmod`. |
| Claude : « Impossible de s'enregistrer auprès du service de connexion » | Le pare-feu web de l'hébergeur (ModSecurity ; chez o2switch, en-tête `server: o2switch-PowerBoost-v3`) bloque toutes les requêtes POST : réponse `406 Not Acceptable` en HTML. | cPanel › ModSecurity : désactivez-le **pour le sous-domaine du connecteur seulement**. Test : `curl -s -i -X POST https://mcp.example.com/register -H 'Content-Type: application/json' -d '{"client_name":"test"}' \| head -3` doit répondre `400` en `application/json`. Sans outil ModSecurity, demandez à l'hébergeur d'autoriser les POST JSON vers ce sous-domaine (`/register`, `/authorize`, `/token`, `/revoke`, `/mcp`). |
| Le script signale l'absence de certificat | AutoSSL désactivé par l'hébergeur. | cPanel › Let's Encrypt SSL › « Générer » pour le sous-domaine, puis relancez le script. |

Le pare-feu n'apporte pas grand-chose à ce sous-domaine : le connecteur impose HTTPS, OAuth avec le mot de passe du propriétaire, des limites d'essais et des jetons courts. Gardez-le actif sur vos autres sites.

### Installation sur o2switch, étape par étape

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
8. **Vérifier les droits et le pare-feu** : `chmod 755 ~/mcp.example.com` et `chmod 644 ~/mcp.example.com/.htaccess` (le serveur web doit pouvoir les lire) ; dans cPanel › ModSecurity, désactivez-le pour ce sous-domaine seulement (sinon les assistants ne peuvent pas s'enregistrer, voir Problèmes rencontrés).
9. **Redémarrer** l'application (Setup Node.js App › Restart). `https://mcp.example.com/` doit afficher une ligne de texte.
10. **Ajouter le connecteur dans votre assistant**, avec l'adresse `https://mcp.example.com/mcp` (voir le tableau ci-dessous). La page d'autorisation s'ouvre : vérifiez que l'adresse de retour correspond à votre assistant, tapez le mot de passe du propriétaire et cliquez sur « Autoriser ».

### Utiliser avec d'autres assistants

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

### Gérer les connexions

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

### Réglages du mode distant (section `remote`)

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

### Dépannage du mode distant

| Symptôme | Cause probable et solution |
|---|---|
| L'assistant n'arrive pas à joindre le serveur (« Couldn't reach the MCP server »…) | Application arrêtée, mauvaise adresse, ou certificat absent. Ouvrez `https://votre-sous-domaine/` dans un navigateur. |
| La page d'autorisation dit « Demande expirée » | Plus de 10 minutes entre l'ouverture et la validation, ou application redémarrée entre-temps. Recommencez depuis Claude. |
| Journal : `refused … from 127.0.0.1 (not in allowed_ips)` | L'adresse réelle n'est pas transmise par le mandataire. Vérifiez `trust_proxy`, ou videz `allowed_ips`. |
| Journal : `registration refused: redirect URI not allowed (…)` | L'adresse de retour de cet assistant n'est pas autorisée. Si c'est bien le vôtre : `remote-allow <adresse>`, puis redémarrez. |
| L'assistant dit que l'émetteur (`iss`) ne correspond pas | `public_url` ne correspond pas à l'adresse réelle du serveur (ex. `www.` en trop ou en moins). |

## Profils d'outils (économiser les tokens)

La liste des outils est envoyée à l'IA au début de chaque conversation. Avec tous les outils, elle pèse environ 15 000 tokens. Pour n'exposer que ce qui sert, choisissez un ou plusieurs profils, ou des branches précises, avec `CPANEL_TOOLSETS` (ou `"toolsets": [...]` dans le fichier de paramétrage) :

| Profil | Branches | Outils | Taille approximative |
|---|---|---|---|
| *(aucun)* | tout | 106 | 15 000 tokens |
| `mail` | email, calendars, contacts | 30 | 4 600 tokens |
| `web` | domains, ssl, files, php, apache, errorpage, http, website, wordpress, nodejs, git | 44 | 6 400 tokens |
| `ops` | diagnostics, monitoring, logs, errorlog, stats, backups, cron | 28 | 3 700 tokens |
| `security` | security, audit, ssl, ftp, ssh | 23 | 2 800 tokens |
| `database` | mysql | 10 | 1 200 tokens |

On peut combiner (`CPANEL_TOOLSETS=mail,ops`) et nommer une branche seule (`CPANEL_TOOLSETS=dns,files`). `capabilities_get`, `account_overview_get`, `api_search`, `output_page_get` et la branche `account` restent toujours disponibles ; `capabilities_get` indique les outils écartés par le profil. Une IA différente peut recevoir un profil différent : par exemple `mail` pour l'assistant du quotidien, tout pour une session de maintenance.

### Demandes d'autorisation

Quand un profil masque des outils, l'IA peut en demander d'autres avec `permissions_request`. Votre client affiche une fenêtre de confirmation avec les branches demandées et la raison donnée par l'IA (indiquée comme non vérifiée). Vous choisissez la durée : jusqu'à la fin de la session (par défaut), de 15 minutes à 24 heures, ou **toujours** si vous cochez la case, ce qui enregistre la branche dans le fichier de paramétrage (`"granted": { "toolsets": [...] }`). Un refus ne débloque rien ; après 3 refus en 10 minutes, l'IA ne peut plus rien demander pendant 10 minutes. `permissions_list` montre ce qui est accordé et `permissions_revoke` le retire, sans confirmation puisque l'accès diminue.

- Seul l'utilisateur peut accepter : aucun paramètre que l'IA pourrait remplir ne vaut accord. Un client qui ne sait pas afficher de fenêtre de confirmation reçoit un refus.
- Désactiver les demandes avec `"permission_requests": false` dans le fichier de paramétrage : `permissions_request` disparaît, `permissions_list` et `permissions_revoke` restent.
- Pas proposé sans profil (rien à débloquer), ni en mode distant pour l'instant.
- Les outils d'écriture (v2) utiliseront la même demande ; chaque action sensible gardera en plus sa propre confirmation.

### Outils d'écriture (v2, désactivés par défaut)

Les outils qui modifient le compte ne sont proposés qu'avec `"write": { "enabled": true }` dans le fichier de paramétrage (ou `CPANEL_MODE=write`, ou la case du panneau de gestion). Même activés, **chaque action est autorisée par vous**, jamais par un paramètre que l'IA remplit :

- **mode local** : fenêtre de confirmation de votre client, avec ce qui change (avant / après) et comment annuler ; un client qui ne sait pas l'afficher reçoit un refus ;
- **mode distant** : la même page que pour le terminal, protégée par le mot de passe du propriétaire ; l'IA relance avec l'identifiant de l'autorisation, et ce sont **les valeurs affichées sur la page** qui sont appliquées, pas d'autres.

Une action qui touche le connecteur lui-même le signale dans la même confirmation (et reste refusée avec `connector_protection.ask = false`). Chaque action — demandée, autorisée, refusée, faite ou échouée — est notée dans `history.log` (droits 600, sans mot de passe ni jeton) ; `history_changes_list` l'affiche.

**Raison et historique.** Chaque modification exige une raison (`reason`) donnée par l'IA, en une phrase. L'historique (`history_changes_list`, et la page **Historique** du panneau) garde la date et l'heure, la connexion, l'action, la cible, la raison et le résultat — jamais de mot de passe ni de jeton ; les longs textes (contenu de fichier) sont raccourcis.

**Modifications simples sans demande (à activer).** Dans Réglages › Règles, ou dans l'espace de travail d'une IA, « Modifications simples » peut passer à *sans demande, sauf si elles touchent le connecteur ou ouvrent un accès*. Les outils du niveau 1 (fichiers, adresse des tâches planifiées) se font alors tout de suite et vont dans l'historique. Restent toujours demandés : ce qui touche le connecteur, les actions qui ouvrent un accès (droits donnés au groupe ou aux autres, liste des fichiers montrée aux visiteurs), le terminal, et tous les outils des niveaux suivants (mots de passe, DNS, suppressions…). Les garde-fous restent (dossier de travail, chemins bloqués, jamais d'écrasement, pas d'écriture pour tous). Risque : un texte piégé lu par l'IA pourrait lui faire modifier des fichiers de son dossier de travail — préfère un dossier de travail restreint.

Premier outil : `cron_email_set`. Depuis la 0.33.0, aussi les outils Apache du niveau 1 (`apache_handlers_*`, `apache_mime_*`) : entrées utilisateur seulement, celles du système refusées. Depuis la 0.31.0, les outils de fichiers du niveau 1 : `files_folder_create`, `files_create`, `files_rename`, `files_trash_restore`, `files_indexes_set`, `files_permissions_set` — les chemins partent du dossier de travail de l'assistant, rien n'est jamais écrasé, l'écriture pour tous est refusée. Les autres arrivent par petits groupes, dans l'ordre du document de planification.

Socle commun des prochains outils (0.28.0) :

- **`diagnostics_impact_get`** : montre ce que ferait une action d'écriture (avant / après, connecteur touché ou non, mode d'approbation, comment l'annuler, dernière fois qu'elle a été faite) **sans rien modifier**. À utiliser avant de demander une action.
- **Mots de passe générés** (boîtes mail, FTP, MySQL… dans les prochaines versions) : créés sur la machine qui fait tourner le connecteur, enregistrés dans le fichier de paramétrage sous `generated_secrets` (droits 600), jamais renvoyés à l'IA. Chaque réponse, erreur et ligne d'historique passe par un filtre qui les remplace par `[masked]` ; le terminal les masque aussi.
- **Écriture sûre du fichier de paramétrage** : résultat vérifié, version précédente gardée dans `config.json.bak`, nouvelle version écrite dans un fichier temporaire puis renommée : une coupure ne laisse jamais un fichier à moitié écrit, et un fichier abîmé n'est jamais écrasé.
- **Dossier d'envoi (outbox)** : seul dossier d'où un fichier peut partir vers le compte (import, pièce jointe, clé SSL). Par défaut : `outbox` à côté du fichier de paramétrage ; à changer avec `"outbox": { "path": "…", "max_mb": 50 }`. Les outils reçoivent **un nom dans ce dossier**, jamais un chemin libre : chemin absolu, `..`, lien qui sort du dossier, dossier ou fichier trop gros sont refusés, et le contenu ne passe jamais par l'IA. En mode distant, le dossier est sur le serveur : on y dépose les fichiers avec le gestionnaire de fichiers ou en FTP. `outbox_files_list` montre ce qui attend.

### Identifiants des pages du connecteur

La page d'autorisation des assistants, les pages de confirmation (terminal, écritures) et le panneau de gestion demandent tous deux champs : **Utilisateur** et **Mot de passe**. L'utilisateur est par défaut l'adresse du connecteur (par exemple `mcp.example.com`) ; il se change dans le panneau (Réglages › Accès) ou avec `"remote": { "owner_username": "…" }`. Le mot de passe est celui du propriétaire, choisi avec `remote-setup` — jamais celui de l'hébergement. Un mauvais utilisateur compte comme un mauvais mot de passe pour le blocage après plusieurs essais. Les deux champs sont reconnus par les gestionnaires de mots de passe.

Les pages reprennent une charte sobre (barre latérale bleu nuit, fond crème, boutons orange), sans logo ni nom de produit, et rappellent en bas de page de ne jamais y taper le mot de passe de l'hébergement.

### Espace de travail de chaque assistant : dossier de travail, droits et règles

Chaque assistant connecté (et chaque clé fixe) peut avoir **ses propres réglages**, dans le panneau (Connexions › Réglages) ou dans le fichier de paramétrage sous `"connections": { "<id du client>": { … } }`. Une valeur absente reprend le réglage général.

- **Paramètres** : nom affiché, découpage en pages, durée maximale d'une commande du terminal.
- **Droits** : un commutateur pour le droit d'écriture et un pour le terminal, puis un commutateur par branche d'outils et par sous-branche (`email`, `email/accounts`…), regroupés par catégorie. Les outils qui ne peuvent pas être proposés sont grisés avec la raison : droit d'écriture coupé, branche coupée, boîte mail non configurée (IMAP, agendas, contacts), API annexe absente du serveur, fonction absente du compte. Les branches coupées dans les réglages généraux (`"branches_off"`) sont verrouillées pour toutes les IA ; celles d'une IA vont dans `connections.<id>.branches_off`. Seul ce qui diffère des réglages généraux est enregistré pour une IA. Des outils peuvent encore être exclus un par un. Chaque action et chaque commande restent soumises à ton accord. Les « commandes sans risque » approuvées une fois ne valent plus que pour cette connexion.
- **Dossier de travail** (partie de l'espace de travail, avec les droits et les règles) : le dossier où l'assistant peut **voir et modifier** des fichiers, choisi sous la racine fixe `/home/<utilisateur>/` avec des dossiers proposés (réglage général `"workspace"`, ou un par connexion). Les chemins relatifs partent de là ; tout appel cPanel qui vise un fichier ou un dossier (outils de fichiers, protection et index des dossiers, sauvegardes) est refusé en dehors, quel que soit l'outil ; une action d'écriture en dehors est refusée avant même la demande ; le terminal y travaille et redemande **à chaque fois** une commande qui peut en sortir (`..`, `~`, chemin absolu, `cd`, variables), jamais couverte par une durée. Une valeur erronée n'élargit jamais l'accès : rien n'est accessible tant qu'elle n'est pas corrigée. Les outils qui concernent tout le compte (domaines, DNS, e-mails…) suivent les droits, pas l'espace de travail. Le garde-fou du terminal n'est pas un bac à sable : un script lancé depuis l'espace de travail peut aller ailleurs, d'où l'accord demandé pour chaque commande.
- **`workspace_info_get`** : l'assistant lit le **chemin absolu** de son espace de travail, son chemin depuis le dossier personnel et ses droits.

```json
"workspace": "public_html",
"connections": {
  "<id du client affiché dans le panneau>": { "label": "Claude (boutique)", "workspace": "public_html/boutique", "toolsets": ["web"], "write": true, "terminal": false }
}
```

### Panneau de gestion

En mode distant, le connecteur a un panneau à l'adresse `https://mcp.example.com/admin`. **Rien n'y est visible sans le mot de passe du propriétaire** : sans session, chaque page n'affiche que la demande de mot de passe (mêmes limites d'essais que la page d'autorisation). La session se termine après 30 minutes sans utilisation (cookie `HttpOnly`, `Secure`, `SameSite=Lax` : le panneau s'ouvre aussi depuis un lien ; les formulaires gardent leur jeton), chaque formulaire porte un jeton anti-falsification, et la page ne contient aucun script.

- **Réglages** : assistants autorisés, adresses IP, durées des jetons, profils d'outils, pagination, terminal (activation, délai, taille de sortie), protection du connecteur. Les valeurs sont vérifiées, le fichier est enregistré avec les droits 600, puis le connecteur redémarre. Le jeton cPanel et le mot de passe du propriétaire ne sont ni affichés ni modifiables ici (commande `remote-setup`).
- **Connexions** : assistants connectés et clés fixes, avec leur dernière utilisation ; retrait un par un ou de tous ; autorisations du terminal.
- **Mise à jour** (installation par `git clone`) : « Rechercher » affiche les nouveaux changements du dépôt et les lignes ajoutées au CHANGELOG. « Installer » met en place **exactement la version affichée** (avance rapide seulement), installe les dépendances, compile et redémarre ; si la compilation échoue, la version précédente est remise. Refusé si des fichiers du connecteur ont été modifiés à la main.
- C'est **vous** qui cliquez : une IA connectée ne peut pas ouvrir ce panneau ni lancer une mise à jour. Lisez les changements avant d'installer.
- Désactiver le panneau : `"admin_panel": false` dans le fichier de paramétrage.

### Terminal (v2, désactivé par défaut)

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

### Protection du connecteur lui-même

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

## Variables d'environnement

| Variable | Obligatoire | Défaut | Description |
|---|---|---|---|
| `CPANEL_HOST` | oui | — | Nom d'hôte du serveur cPanel (port facultatif, ex. `hote:2083`) |
| `CPANEL_USERNAME` | oui | — | Nom d'utilisateur cPanel |
| `CPANEL_API_TOKEN` | oui | — | Jeton d'API |
| `CPANEL_PORT` | non | `2083` | Port HTTPS de cPanel |
| `CPANEL_TIMEOUT_MS` | non | `15000` | Délai maximum par appel |
| `CPANEL_MCP_CONFIG` | non | voir plus haut | Chemin du fichier de paramétrage local |
| `CPANEL_FILE_DENY` | non | — | Motifs supplémentaires, séparés par des virgules, jamais listés ni lus (sous-chaîne du chemin, sans tenir compte de la casse) |
| `CPANEL_MAX_FILE_BYTES` | non | `200000` | Taille maximale d'un fichier lu |
| `CPANEL_DISABLED_TOOLS` | non | — | Noms d'outils à masquer, séparés par des virgules |
| `CPANEL_TOOLSETS` | non | tout | Profils ou branches à exposer, séparés par des virgules (voir Profils d'outils) |
| `CPANEL_SKIP_DETECTION` | non | — | `1` pour exposer tous les outils sans test |

Motifs bloqués d'office : `.env`, `secret`, `.ssh`, `.gnupg`, `.my.cnf`, `.htpasswd`, `.cpanel`, `wp-config.php`, `id_rsa`, `.pem`, `.key`.

## Fonctionnement de la détection

1. `DomainInfo::list_domains` valide le jeton et donne le domaine principal.
2. Chaque outil fait un appel de lecture léger (« sonde »). Si cPanel répond que la fonction, le module ou la fonctionnalité n'est pas disponible, l'outil est masqué. Les autres erreurs ne masquent pas l'outil. Les outils de messages n'apparaissent que si au moins une boîte est configurée dans le fichier de paramétrage.
3. Si le jeton est refusé, seul `capabilities_get` est proposé et explique pourquoi. Si le serveur est injoignable, tous les outils sont proposés et chaque appel signale le problème.

La détection a lieu une fois au démarrage : redémarrez le serveur après un changement de fonctions, de jeton ou du fichier de paramétrage.

## Sécurité

- **Contrôles HTTP** (`http_*`, `security_headers_get`, `ssl_tls_get`, `diagnostics_site_get`, `diagnostics_performance_get`, `website_snapshot_*`) : le serveur ne contacte que les domaines du compte (et leur `www.`), en http/https sur les ports 80/443, jamais une adresse IP ; chaque adresse est vérifiée **au moment de la connexion** et les plages privées, locales, link-local (métadonnées cloud), NAT d'opérateur et réservées sont refusées : un assistant manipulé ne peut pas se servir du serveur pour atteindre des machines internes (SSRF, DNS rebinding). Les redirections sont revérifiées à chaque étape (5 au plus) et une redirection qui quitte le compte n'est pas suivie. Délai de 10 s, 512 Ko lus, nombre de requêtes limité par appel ; valeurs des cookies masquées et aucune donnée envoyée hormis une requête simple.
- **Journaux d'accès** (`logs_access_analyze`) : les adresses IP des visiteurs sont des données personnelles (RGPD). Elles sont anonymisées (dernière partie retirée) avant d'arriver à l'IA, les paramètres d'adresse sont retirés par défaut, et les lignes brutes ne sont jamais renvoyées.
- Le contenu des e-mails n'est pas fiable : un message peut contenir du texte écrit pour manipuler une IA. Les résultats des outils le signalent ; vérifiez ce que l'assistant propose avant d'agir.
- Les boîtes sont ouvertes avec IMAP `EXAMINE` (lecture seule) : aucun changement d'indicateur, aucun déplacement, aucune suppression.
- Utilisez un jeton dédié avec une date d'expiration, et révoquez-le quand vous n'utilisez plus le serveur.
- En mode distant, voir [Ce qui protège votre cPanel](#ce-qui-protège-votre-cpanel).

## Notes par hébergeur

- **o2switch** : les jetons d'API sont disponibles (Sécurité › Manage API Tokens). Certaines fonctions sont personnalisées (pas de bouton AutoSSL ; Let's Encrypt passe par l'outil d'o2switch) ; la détection gère ce qui manque. Constaté sur un compte réel :
  - 92 outils disponibles sur 105 testés ; `ssl_autossl_problems_get` absent (pas de fonction AutoSSL), `calendars_delegates_list` absent (module CCS non installé), `logs_access_analyze` absent (le lien `~/access-logs` sort du compte, l'API ne le suit pas) ;
  - les outils de messagerie, d'agenda et de contacts ne s'activent que si une boîte mail est ajoutée au fichier de paramétrage ;
  - en mode distant : pare-feu web (ModSecurity) à désactiver pour le sous-domaine du connecteur, voir Problèmes rencontrés.

Vous avez testé votre hébergeur ? Ouvrez une issue ou une pull request pour ajouter une note.

## Développement

```bash
npm install
npm test      # compile puis teste contre un faux cPanel et un faux serveur IMAP (sans réseau)
```

## Feuille de route

### v2 — écriture, à activer explicitement

Les outils marqués `[v2]` dans l'arbre ci-dessus ne seront proposés que si vous les activez (par exemple `CPANEL_MODE=write`). Les suppressions et les envois demanderont une confirmation explicite, et les mots de passe générés resteront sur votre machine.

Pour l'envoi d'e-mails, tout passe par un brouillon : il est créé, modifié élément par élément (expéditeur, destinataires, objet, texte, signature, pièces jointes), relu avec `email_drafts_get`, puis envoyé avec `email_drafts_send` et `confirm`. Le brouillon reste visible dans le webmail. Les pièces jointes ajoutées depuis l'ordinateur ne peuvent venir que d'un dossier d'envoi dédié (`outbox.path`), jamais d'un chemin libre : l'IA ne peut pas joindre n'importe quel fichier de votre machine.

Pour SSH, le terminal et les tâches cron, chaque action sensible (autoriser une IP ou une clé, supprimer une clé, exécuter une commande, envoyer une saisie au terminal, créer ou modifier une tâche planifiée) sera confirmée par vous dans votre client MCP, grâce à la demande de confirmation du protocole MCP (*elicitation*) : le serveur affiche l'action exacte et attend votre réponse. Ce n'est pas un paramètre `confirm` que l'IA pourrait remplir elle-même. Si votre client ne sait pas afficher cette demande, ces outils refusent d'agir. Les clés privées restent sur votre ordinateur et ne sont jamais lues par l'IA.

Pour le DNS, chaque modification passera par `DNS::mass_edit_zone` avec le numéro de série actuel de la zone : si la zone a changé entre la lecture et l'écriture, cPanel refuse, ce qui évite d'écraser une autre modification. Le résultat affichera l'enregistrement avant et après.

En mode distant, les accords passent par une page du connecteur protégée par le mot de passe du propriétaire (l'IA rappelle l'outil avec le numéro d'accord) : c'est déjà ainsi que fonctionnent les outils d'écriture et le terminal.

Autres pistes : créer des sous-domaines, bases, utilisateurs MySQL et certificats ; profils d'hébergeurs (o2switch en premier).

## Licence

MIT — projet non officiel, aucunement affilié à cPanel, L.L.C. ni à o2switch, et non approuvé par ces sociétés. cPanel® est une marque déposée de cPanel, L.L.C. Le nom o2switch appartient à son propriétaire. Ces noms ne sont cités que pour indiquer la compatibilité. Le logo « MCP » du dossier `assets/logo/` appartient à l'auteur du projet.
