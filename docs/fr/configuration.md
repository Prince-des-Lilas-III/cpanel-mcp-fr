[← Retour au README](../README.fr.md) · [🇬🇧 Read in English](../en/configuration.md)

# Configuration

## Profils d'outils (économiser les tokens)

La liste des outils est envoyée à l'IA au début de chaque conversation. Avec tous les outils, elle pèse environ 15 000 tokens. Pour n'exposer que ce qui sert, choisissez un ou plusieurs profils, ou des branches précises, avec `CPANEL_TOOLSETS` (ou `"toolsets": [...]` dans le fichier de paramétrage) :

| Profil | Branches | Outils | Taille approximative |
|---|---|---|---|
| *(aucun)* | tout | 107 | 15 000 tokens |
| `mail` | email, calendars, contacts | 30 | 4 600 tokens |
| `web` | domains, ssl, files, php, apache, errorpage, http, website, wordpress, nodejs, git | 44 | 6 400 tokens |
| `ops` | diagnostics, monitoring, logs, errorlog, stats, backups, cron | 28 | 3 700 tokens |
| `security` | security, audit, ssl, ftp, ssh | 24 | 2 800 tokens |
| `database` | mysql | 10 | 1 200 tokens |

On peut combiner (`CPANEL_TOOLSETS=mail,ops`) et nommer une branche seule (`CPANEL_TOOLSETS=dns,files`). `capabilities_get`, `account_overview_get`, `api_search`, `output_page_get` et la branche `account` restent toujours disponibles ; `capabilities_get` indique les outils écartés par le profil. Une IA différente peut recevoir un profil différent : par exemple `mail` pour l'assistant du quotidien, tout pour une session de maintenance.

## Variables d'environnement

| Variable | Obligatoire | Défaut | Description |
|---|---|---|---|
| `CPANEL_HOST` | oui | — | Nom d'hôte du serveur cPanel (port facultatif, ex. `hote:2083`) |
| `CPANEL_USERNAME` | oui | — | Nom d'utilisateur cPanel |
| `CPANEL_API_TOKEN` | oui | — | Jeton d'API |
| `CPANEL_PORT` | non | `2083` | Port HTTPS de cPanel |
| `CPANEL_TIMEOUT_MS` | non | `15000` | Délai maximum par appel |
| `CPANEL_MCP_CONFIG` | non | voir [Installation](installation.md#5-facultatif-ajouter-vos-boîtes-mail-pour-les-outils-de-messages) | Chemin du fichier de paramétrage local |
| `CPANEL_FILE_DENY` | non | — | Motifs supplémentaires, séparés par des virgules, jamais listés ni lus (sous-chaîne du chemin, sans tenir compte de la casse) |
| `CPANEL_MAX_FILE_BYTES` | non | `200000` | Taille maximale d'un fichier lu |
| `CPANEL_DISABLED_TOOLS` | non | — | Noms d'outils à masquer, séparés par des virgules |
| `CPANEL_TOOLSETS` | non | tout | Profils ou branches à exposer, séparés par des virgules (voir [Profils d'outils](#profils-doutils-économiser-les-tokens)) |
| `CPANEL_SKIP_DETECTION` | non | — | `1` pour exposer tous les outils sans test |

Motifs bloqués d'office : `.env`, `secret`, `.ssh`, `.gnupg`, `.my.cnf`, `.htpasswd`, `.cpanel`, `wp-config.php`, `id_rsa`, `.pem`, `.key`.

## Fonctionnement de la détection

1. `DomainInfo::list_domains` valide le jeton et donne le domaine principal.
2. Chaque outil fait un appel de lecture léger (« sonde »). Si cPanel répond que la fonction, le module ou la fonctionnalité n'est pas disponible (en français ou en anglais), l'outil est masqué. Les autres erreurs ne masquent pas l'outil. Les outils de messages n'apparaissent que si au moins une boîte est configurée dans le fichier de paramétrage.
3. Si le jeton est refusé, seul `capabilities_get` est proposé et explique pourquoi. Si le serveur est injoignable, tous les outils sont proposés et chaque appel signale le problème.

La détection a lieu une fois au démarrage : redémarrez le serveur après un changement de fonctions, de jeton ou du fichier de paramétrage.

## Notes par hébergeur

- **o2switch** : les jetons d'API sont disponibles (Sécurité › Manage API Tokens). Certaines fonctions sont personnalisées (pas de bouton AutoSSL ; Let's Encrypt passe par l'outil d'o2switch) ; la détection gère ce qui manque. Constaté sur un compte réel :
  - 92 outils disponibles sur 105 testés ; `ssl_autossl_problems_get` absent (pas de fonction AutoSSL), `calendars_delegates_list` absent (module CCS non installé), `logs_access_analyze` absent (le lien `~/access-logs` sort du compte, l'API ne le suit pas) ;
  - les outils de messagerie, d'agenda et de contacts ne s'activent que si une boîte mail est ajoutée au fichier de paramétrage ;
  - en mode distant : pare-feu web (ModSecurity) à désactiver pour le sous-domaine du connecteur, voir [Problèmes rencontrés](remote.md#problèmes-rencontrés-sur-un-hébergement-mutualisé-o2switch).

Vous avez testé votre hébergeur ? Ouvrez une issue ou une pull request pour ajouter une note.
