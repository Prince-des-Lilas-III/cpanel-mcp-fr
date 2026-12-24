[← Retour au README](../README.fr.md) · [🇬🇧 Read in English](../en/tools.md)

# Outils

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
│   │   ├── domains_subdomains_create ... [v2] name*, parent_domain*, document_root* : Crée un sous-domaine ; la racine est toujours celle indiquée, jamais celle proposée par cPanel ; dossiers privés refusés ; un dossier existant pas encore public est toujours demandé ; aucun certificat SSL créé. Fait (0.37.0)
│   │   └── domains_subdomains_delete ... [v2] subdomain, confirm : Supprime un sous-domaine (son dossier reste)
│   ├── redirects
│   │   ├── domains_redirects_list ... Redirections : domaine et chemin d'origine, destination, permanente (301) ou temporaire (302), avec ou sans www
│   │   ├── domains_redirects_set .... [v2] domain*, path, to*, type, www, wildcard : Crée une redirection (302 par défaut, ou 301), ou remplace celle du même chemin ; boucles sans fin refusées ; une destination hors du compte, la page d'accueil et le site entier sont toujours demandés. Fait (0.37.0)
│   │   └── domains_redirects_delete ... [v2] domain*, path : Supprime une redirection ; le retour arrière la redonne. Fait (0.37.0)
│   ├── shared_roots              (multidomaine : pas d'outil ni d'API dans cPanel, le serveur le fait lui-même)
│   │   ├── domains_shared_roots_list ... Groupes de domaines qui pointent vers le même dossier (calculé à partir de la racine de chaque domaine)
│   │   ├── domains_shared_roots_create ... [v2] domains, document_root, confirm : Fait pointer plusieurs domaines ou sous-domaines vers le même dossier : crée ceux qui manquent avec cette racine, change la racine des autres ; montre ce qui va changer avant d'agir
│   │   └── domains_shared_roots_remove ... [v2] domain, document_root, confirm : Sort un domaine d'un groupe en lui donnant son propre dossier
│   ├── aliases
│   │   ├── domains_aliases_create ... [v2] domain* : Ajoute un domaine alias qui affiche le site du domaine principal (il doit pointer vers le serveur). Fait (0.37.0)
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
│       └── ftp_sessions_kill ........ [v2] login* : Ferme les sessions FTP ouvertes d'un identifiant, ou toutes (login = all) ; rien n'est supprimé, le client peut se reconnecter. Fait (0.38.0)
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
│   │   ├── ssh_keys_deauthorize ..... [v2] name* : Retire l'autorisation d'une clé ; son fichier est gardé, les sessions ouvertes ne sont pas coupées. Toujours autorisé par l'utilisateur ; la réautoriser se fait dans cPanel. Fait (0.38.0)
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
│   ├── git_repositories_modify ...... [v2] repository*, name, branch : Change le nom affiché ou la branche ; changer de branche met à jour les fichiers depuis le dépôt distant, et est toujours demandé quand le dossier est (ou contient) un site. Fait (0.39.0)
│   ├── git_repositories_pull ........ [v2] repository* : Met à jour un dépôt cloné depuis le dépôt distant (branche actuelle) ; toujours demandé quand le dossier est (ou contient) un site ; pas de retour au commit précédent proposé. Fait (0.39.0)
│   ├── git_repositories_delete ...... [v2] repository, confirm : Retire le dépôt de la gestion cPanel (les fichiers restent)
│   └── deployments
│       ├── git_deployments_list ..... repository : Historique des déploiements : mis en file, démarré, réussi ou échoué, commit déployé et son message
│       ├── git_deployments_run ...... [v2] repository* : Lance les commandes de .cpanel.yml, affichées dans la demande ; toujours autorisé par l'utilisateur ; tourne en arrière-plan, à suivre avec git_deployments_list. Fait (0.39.0)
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
│   │   ├── email_forwarders_create ... [v2] address*, to* : Crée une redirection d'une adresse du compte vers une autre ; une destination hors du compte est toujours demandée. Fait (0.34.0)
│   │   └── email_forwarders_delete ... [v2] address*, to* : Supprime une redirection ; retour arrière donné. Fait (0.34.0)
│   ├── autoresponders
│   │   ├── email_autoresponders_list ... domain : Réponses automatiques d'un domaine : adresse, objet
│   │   ├── email_autoresponders_get ... address : Détail d'une réponse automatique : nom, objet, texte, HTML ou non, intervalle, dates de début et de fin
│   │   ├── email_autoresponders_set ... [v2] address*, subject*, body*, from_name, html, interval_hours, start, stop : Crée ou remplace une réponse automatique ; les dates non données sont gardées de la réponse remplacée, stop = never retire la date de fin ; l'intervalle 0 (répond à chaque message) est toujours demandé. Fait (0.34.0)
│   │   └── email_autoresponders_delete ... [v2] address* : Supprime une réponse automatique ; ses réglages et son texte sont renvoyés pour le retour arrière. Fait (0.34.0)
│   ├── lists                     (Mailman ; les abonnés se gèrent dans Mailman)
│   │   ├── email_lists_list ......... domain : Listes de diffusion : nom, domaine, publique ou privée, espace utilisé
│   │   ├── email_lists_create ....... [v2] name, domain, private : Crée une liste ; le mot de passe d'administration est généré localement et enregistré dans le fichier de paramétrage
│   │   ├── email_lists_modify ....... [v2] list*, access* (private, public) : Rend une liste privée ou publique (annuaire, archives, inscriptions) ; la rendre publique est toujours demandé. Fait (0.36.0)
│   │   └── email_lists_delete ....... [v2] list, confirm : Supprime une liste et ses archives
│   ├── filters
│   │   ├── email_filters_list ....... address : Filtres d'une boîte ou du compte : nom, actif, règles et actions
│   │   ├── email_filters_get ........ filter_name, address : Règles et actions d'un filtre
│   │   ├── email_filters_set ........ [v2] filter_name*, address, rules*, actions*, enabled : Crée ou remplace un filtre d'une boîte (ou de tout le compte sans address) : règles (field, match, value, join) et actions (move, forward, reject, discard, stop) ; la suppression des messages et l'envoi hors du compte sont toujours demandés ; jamais d'envoi à un programme. Fait (0.36.0)
│   │   └── email_filters_delete ..... [v2] filter_name*, address : Supprime un filtre ; ses règles et actions sont renvoyées pour le retour arrière. Fait (0.36.0)
│   ├── spam
│   │   ├── email_spam_get ........... Réglages anti-spam : actif, seuil de score, dossier spam, suppression automatique et son seuil
│   │   └── email_spam_set ........... [v2] enabled, score_threshold, spam_box, auto_delete, auto_delete_score : Modifie les réglages anti-spam ; couper la protection, activer la suppression automatique ou baisser son seuil sont toujours demandés. Fait (0.34.0)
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
│   │   └── email_default_set ........ [v2] domain*, action* (fail, blackhole, forward), target, message : Change ce comportement (refuser avec un message, supprimer sans prévenir, transférer vers une adresse) ; la suppression et le transfert hors du compte sont toujours demandés. Fait (0.34.0)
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
│   ├── logs_settings_set ............ [v2] archive_logs, prune_archive, retention_days : Change ces réglages (conservation : 0 = sans limite, -1 = réglage de l'hébergeur) ; activer la suppression des archives ou garder les journaux moins longtemps est toujours demandé. Fait (0.38.0)
│   ├── logs_phperrors_list .......... domain : Fichiers error_log de PHP d'un site, avec taille et date (lecture avec files_read)
│   └── logs_access_analyze .......... domain, max_lines, keep_query : Analyse des dernières lignes du journal d'accès : codes HTTP, pages les plus demandées, erreurs, robots et navigateurs, trafic par heure, attaques (wp-login, xmlrpc, recherche de .env/.git, injection SQL). Adresses IP anonymisées et paramètres d'adresse retirés par défaut (données personnelles, RGPD) ; lignes brutes jamais renvoyées
├── nodejs                        (applications Passenger (« Setup Node.js App ») ; à vérifier : le sélecteur CloudLinux d'o2switch peut ne pas les lister)
│   ├── nodejs_apps_list ............. Applications : nom, dossier, domaine et adresse, mode, état ; variables d'environnement par nom seulement (jamais les valeurs)
│   ├── nodejs_apps_restart .......... [v2] app* : Redémarre une application à sa prochaine requête (tmp/restart.txt) ; un nom, ou un dossier de l'espace de travail, donc aussi les applications CloudLinux « Setup Node.js App ». Fait (0.39.0)
│   ├── nodejs_apps_enable ........... [v2] name*, enabled* : Active ou désactive une application du gestionnaire d'applications de cPanel (pas celles de CloudLinux) ; la désactivation est toujours demandée. Fait (0.39.0)
│   ├── nodejs_apps_modify ........... [v2] name, domain, base_uri, mode, env_name : Change le domaine, l'adresse, le mode ou une variable d'environnement (valeur secrète lue dans le fichier de paramétrage, jamais donnée par l'IA)
│   ├── nodejs_apps_deps_install ..... [v2] name*, type (npm, pip, gem) : Installe les dépendances d'une application du gestionnaire d'applications de cPanel, en arrière-plan ; toujours autorisé par l'utilisateur, car des scripts d'installation s'exécutent sur le compte. Fait (0.39.0)
│   └── nodejs_apps_versions_list .... [idée] Versions de Node.js et Python disponibles (à vérifier : sélecteur CloudLinux d'o2switch)
├── security
│   ├── security_lastlogin_get ....... Adresse IP de la dernière connexion à cPanel (une adresse inconnue est un signal d'alerte)
│   ├── ipblocker
│   │   ├── security_ipblocker_list ... Adresses et plages bloquées : entrée, première et dernière adresse
│   │   ├── security_ipblocker_add ... [v2] ip* : Bloque une adresse, une plage ou un réseau (CIDR), IPv4 ou IPv6 ; refuse l'adresse de la dernière connexion à cPanel, la boucle locale et les blocs plus grands qu'un /16 (IPv4) ou un /32 (IPv6) ; plus de 256 adresses : toujours demandé. Fait (0.38.0)
│   │   └── security_ipblocker_remove ... [v2] ip* : Débloque une entrée, telle que security_ipblocker_list l'affiche. Fait (0.38.0)
│   ├── privacy
│   │   ├── security_privacy_list .... dir : Sous-dossiers et leur protection
│   │   ├── security_privacy_get ..... dir : Protection d'un dossier : nom affiché, utilisateurs autorisés (jamais leurs mots de passe)
│   │   ├── security_privacy_set ..... [v2] dir*, enabled*, name : Active ou retire la protection par mot de passe d'un dossier ; les utilisateurs se gèrent dans cPanel pour l'instant ; retirer une protection est toujours demandé. Fait (0.38.0)
│   │   ├── security_privacy_users_add ... [v2] dir, user : Ajoute un utilisateur ; mot de passe généré localement, enregistré dans le fichier de paramétrage, jamais affiché
│   │   └── security_privacy_users_delete ... [v2] dir, user : Retire un utilisateur
│   ├── hotlink
│   │   ├── security_hotlink_get ..... Activée ou non, sites autorisés, extensions protégées, redirection
│   │   └── security_hotlink_set ..... [v2] enabled*, allowed_sites, extensions, redirect_url, allow_direct : Active, règle ou retire la protection ; les domaines du compte restent toujours autorisés. Fait (0.38.0)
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
    ├── admin_update_check ........... [v2] Recherche les mises à jour sur le dépôt git (tous les jours, à l'ouverture de la page de mise à jour, ou avec le bouton) : nouveaux changements et lignes ajoutées au CHANGELOG, fichiers modifiés à la main. Fait (0.26.0)
    ├── admin_update_apply ........... [v2] Installe exactement la version affichée (avance rapide seulement), installe les dépendances, compile et redémarre ; si la compilation échoue, remet la version précédente. Lancé par le propriétaire, ou automatiquement s'il l'a activé (0.35.0), jamais par l'IA. Fait (0.26.0)
    └── admin_connector_restart ...... [v2] Redémarre le connecteur (Passenger : tmp/restart.txt). Fait (0.26.0)
```

| Outil | API cPanel / protocole |
|---|---|
| `account_info_get` | `Variables`, `Quota`, `ResourceUsage` |
| `domains_list`, `domains_get`, `domains_shared_roots_list` | `DomainInfo`, `SubDomain`, `SSL`, `Mime` |
| `domains_redirects_list` | `Mime::list_redirects` |
| `domains_redirects_set`, `domains_redirects_delete` | `Mime::add_redirect`, `Mime::delete_redirect` |
| `domains_subdomains_create` | `SubDomain::addsubdomain` |
| `domains_aliases_create` | `Park::park` (UAPI, sinon API 2) |
| `api_search` | index public de la documentation (api.docs.cpanel.net) |
| `ssl_certificates_list`, `ssl_certificates_get`, `ssl_coverage_get` | `SSL::installed_hosts` |
| `ssl_autossl_problems_get`, `ssl_autossl_exclusions_list` | `SSL::get_autossl_problems`, `SSL::get_autossl_excluded_domains` |
| `mysql_databases_list`, `mysql_privileges_get`, `mysql_remote_list`, `mysql_restrictions_get` | `Mysql` |
| `files_list`, `files_read`, `files_info_get` | `Fileman` |
| `ftp_accounts_list` | `Ftp::list_ftp_with_disk` |
| `git_repositories_list` | `VersionControl`, `VersionControlDeployment` |
| `git_repositories_modify`, `git_repositories_pull` | `VersionControl::update` |
| `account_disk_get` | `Quota`, `Email`, `Mysql` |
| `email_accounts_list`, `email_forwarders_list`, `email_autoresponders_list`, `email_autoresponders_get`, `email_lists_list`, `email_filters_list`, `email_filters_get`, `email_spam_get` | `Email` |
| `email_forwarders_create`, `email_forwarders_delete` | `Email::add_forwarder`, `Email::delete_forwarder` |
| `email_default_set` | `Email::set_default_address` |
| `email_autoresponders_set`, `email_autoresponders_delete` | `Email::add_auto_responder`, `Email::delete_auto_responder` |
| `email_spam_set` | `Email::enable_spam_assassin`, `disable_spam_assassin`, `enable_spam_box`, `disable_spam_box`, `add_spam_filter`, `disable_spam_autodelete`, `SpamAssassin::update_user_preference` |
| `email_filters_set`, `email_filters_delete` | `Email::store_filter`, `enable_filter`, `disable_filter`, `delete_filter` |
| `email_lists_modify` | `Email::set_list_privacy_options` |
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
| `security_privacy_set` | `DirectoryPrivacy::configure_directory_protection` |
| `security_ipblocker_list` | `DenyIp::listdenyips` (UAPI, sinon API 2) |
| `security_ipblocker_add`, `security_ipblocker_remove` | `BlockIP::add_ip`, `BlockIP::remove_ip` |
| `security_hotlink_get` | `Mime::list_hotlinks` |
| `security_hotlink_set` | `Mime::add_hotlink`, `enable_hotlinks`, `disable_hotlinks` |
| `security_modsecurity_list` | `ModSecurity::list_domains` |
| `files_indexes_list`, `files_indexes_get` | `DirectoryIndexes::list_directories`, `get_indexing` |
| `ftp_sessions_list` | `Ftp::list_sessions` |
| `ftp_sessions_kill` | `Ftp::kill_session` |
| `stats_sites_list` | `Stats::list_sites` |
| `logs_archives_list`, `logs_settings_get`, `logs_phperrors_list` | `LogManager::list_archives`, `get_settings`, `list_error_logs` |
| `logs_settings_set` | `LogManager::set_settings` |
| `backups_restore_list`, `backups_restore_find` | `Restore::directory_listing`, `Restore::query_file_info` |
| `nodejs_apps_list` | `PassengerApps::list_applications` |
| `nodejs_apps_enable` | `PassengerApps::enable_application`, `disable_application` |
| `nodejs_apps_restart` | `Fileman::save_file_content` (`tmp/restart.txt`) |
| `nodejs_apps_deps_install` | `PassengerApps::ensure_deps` |
| `php_compatibility_check` | `Fileman::get_file_content` on composer.json / composer.lock / WordPress headers, `LangPHP::php_get_vhost_versions` |
| `website_checks_run`, `website_checks_list` | HTTPS to the account's own domains, `Stats::get_site_errors` |
| `backups_contents_check` | `Restore::query_file_info`, `Fileman::get_file_information` |
| `email_folders_list` | IMAP `LIST` / `STATUS` (mot de passe de la boîte dans le fichier de paramétrage) |
| `files_trash_list` | `Fileman::list_files` sur `~/.trash` |
| `git_deployments_list` | `VersionControlDeployment::retrieve` |
| `git_deployments_run` | `VersionControlDeployment::create` |
| `cron_jobs_list`, `cron_email_get` | API 2 `Cron::listcron`, `Cron::get_email` |
| `ssh_keys_list` | API 2 `SSH::listkeys`, `SSH::fetchkey` (clés publiques seulement) |
| `ssh_keys_deauthorize` | API 2 `SSH::authkey` |
| `calendars_*`, `contacts_*` | CalDAV / CardDAV `PROPFIND` et `REPORT` sur le serveur d'agenda de cPanel (port 2080) |
| `account_overview_get` | `Variables`, `Quota`, `DomainInfo`, `LangPHP`, `PassengerApps`, `Mysql` |
| `output_page_get` | aucune (pages d'un résultat précédent, gardées 10 minutes en mémoire) |
| `files_search`, `files_compare`, `security_permissions_list`, `website_structure_get`, `wordpress_*` | `Fileman::list_files`, `Fileman::get_file_content` (deny list applied) |
| `backups_integrity_get` | `Backup::list_backups`, `Restore::directory_listing`, `Fileman::list_files` |
| `http_sites_check`, `http_url_get`, `security_headers_get`, `ssl_tls_get` | direct HTTPS/TLS connection from the server to the account's own domains (voir [Sécurité](../README.fr.md#sécurité)) |
| `diagnostics_*`, `monitoring_*`, `website_snapshot_*` | combination of the tools above, `Stats::get_site_errors`, `ResourceUsage::get_usages`, `PassengerApps`, `VersionControl` |
| `logs_access_analyze` | `Fileman::get_file_content` on `access-logs/<domain>` (8 MB max) |
| `audit_security_get` | combinaison des appels ci-dessus (plus `SSL`, `Mysql::get_host_notes`, `LangPHP`, `Ftp::allows_anonymous_ftp`) |
