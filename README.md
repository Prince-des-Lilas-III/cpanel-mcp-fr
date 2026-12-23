<p align="center"><img src="assets/logo/mcp-banner-1280x640.svg" alt="MCP" width="560"></p>

# cpanel-mcp-fr

<!-- mcp-name: io.github.Prince-des-Lilas-III/cpanel-mcp-fr -->

> [!IMPORTANT]
> **Unofficial project.** This is an independent project, in no way affiliated with cPanel, L.L.C. or o2switch. It is not endorsed, sponsored or supported by either company. For any question about this connector, open an issue on this repository rather than contacting their support.

**Safety-first [MCP](https://modelcontextprotocol.io) server for cPanel, read-only by default.** Lets an AI assistant (Claude, etc.) look at your hosting account — domains, SSL certificates, MySQL databases, files, Git repositories, email accounts and messages, DNS zone, error logs — through the official cPanel API (UAPI) and IMAP. **Nothing is changed unless you turn on writing**, and then every change is approved by you (or, if you choose, only simple ones run without asking) and written to a history.

🇫🇷 [Lire en français](README.fr.md)

## Why another cPanel MCP server?

- **Read-only by default.** Out of the box, no tool creates, modifies or deletes anything: read tools are annotated `readOnlyHint`, and mailboxes are opened read-only (reading a message does not mark it as read). Write tools and the terminal only appear if you turn them on, per assistant, and every change carries a reason and goes to the history (see [Write tools](#write-tools-v2-off-by-default)).
- **Only what your host allows.** At startup the server probes each cPanel feature on *your* account and only exposes the tools that actually work there. Hosts often disable or customise features (o2switch, for example); you never get a tool that fails by design. `capabilities_get` tells you what was detected and why.
- **Secrets stay out of the conversation.** The API token and mailbox passwords live on your machine (environment variables and a local settings file). Sensitive files are never listed or read (`.env`, anything containing `secret`, `.ssh`, keys, `wp-config.php`, `.htpasswd`…), paths cannot leave your home directory, file reads are size-limited, SSL private keys are not exposed, attachment contents are not returned.
- **Your token stays on your machine.** The server runs locally over stdio.

## Tools

Tools are named `branch_function` or `branch_subbranch_function`.

```
cpanel-mcp-fr                          [v2] = planned for v2 (write operations, opt-in) · [idea] = to check
├── capabilities
│   ├── capabilities_get ............. detected tools, unavailable ones and why, enabled features, settings file status
│   └── workspace_info_get ........... absolute path of this connection's workspace (folder where it may see and change files), path from the home folder, its rights (profile, write tools, terminal). Done (0.29.0)
├── account
│   ├── account_overview_get ......... everything to get one's bearings in one call: account, disk, each site (folder, type, PHP, SSL), Node.js apps, databases, available tools. Start here
│   ├── account_info_get ............. user information, disk quota, resource usage
│   └── account_disk_get ............. top: disk usage: total and limit, split emails / databases / lists / files, largest mailboxes and databases
├── domains
│   ├── domains_list ................. every domain (main, addon, sub, parked): type, document root, SSL installed or not (issuer, expiry), redirect, groups sharing a folder
│   ├── domains_get .................. domain: settings of one domain: type, document root, SSL certificate, redirect, domains sharing its folder
│   ├── domains_root_set ............. [v2] domain, document_root, confirm: changes the document root of a subdomain or addon domain
│   ├── subdomains
│   │   ├── domains_subdomains_create ... [v2] name, parent_domain, document_root: creates a subdomain; the document root is always the one given, never cPanel's suggestion
│   │   └── domains_subdomains_delete ... [v2] subdomain, confirm: deletes a subdomain (its folder is kept)
│   ├── redirects
│   │   ├── domains_redirects_list ... redirects: source domain and path, destination, permanent (301) or temporary (302), www handling
│   │   ├── domains_redirects_set .... [v2] domain, path, to, type, www: creates or edits a redirect
│   │   └── domains_redirects_delete ... [v2] domain, path, confirm: deletes a redirect
│   ├── shared_roots              (multi-domain: cPanel has no tool or API for it, the server does it)
│   │   ├── domains_shared_roots_list ... groups of domains pointing to the same folder (computed from each domain's document root)
│   │   ├── domains_shared_roots_create ... [v2] domains, document_root, confirm: points several domains or subdomains to the same folder: creates missing ones, changes the others; shows the changes first
│   │   └── domains_shared_roots_remove ... [v2] domain, document_root, confirm: takes a domain out of a group by giving it its own folder
│   ├── aliases
│   │   ├── domains_aliases_create ... [v2] domain: adds an alias (parked) domain (it must point to the server)
│   │   └── domains_aliases_delete ... [v2] domain: removes an alias domain. Confirmed by the user in their client
│   └── addons
│       ├── domains_addons_create .... [v2] domain, root: adds an addon domain with its folder
│       └── domains_addons_delete .... [v2] domain: removes an addon domain (its folder and files stay). Confirmed by the user in their client
├── ssl
│   ├── ssl_certificates_list ........ warn_days: certificates per website, issuer, expiry, days left, warnings
│   ├── ssl_certificates_get ......... domain: certificate of one domain: covered names (www or not), issuer, dates, days left, key type, self-signed or not
│   ├── ssl_coverage_get ............. warn_days: checks every domain: no certificate, expired, expiring soon, self-signed, www not covered; what needs action first
│   ├── letsencrypt               (o2switch's Let's Encrypt tool, no known API: to check)
│   │   ├── ssl_letsencrypt_list ..... [idea] certificates managed by the Let's Encrypt tool and domains that can get one
│   │   ├── ssl_letsencrypt_issue .... [idea] domain, include_www, confirm: issues and installs a certificate (http-01 validation, RSA 2048 key)
│   │   ├── ssl_letsencrypt_renew .... [idea] domain: renews a certificate (normally automatic)
│   │   └── ssl_letsencrypt_delete ... [idea] domain, confirm: removes a domain's certificate
│   ├── autossl                   (cPanel AutoSSL; removed at o2switch, hidden when absent)
│   │   ├── ssl_autossl_problems_get ... problems reported by AutoSSL for each domain (why no certificate was issued)
│   │   ├── ssl_autossl_exclusions_list ... domains excluded from AutoSSL
│   │   ├── ssl_autossl_run .......... [v2] starts an AutoSSL check (issue or renew)
│   │   └── ssl_autossl_exclusions_set ... [v2] domain, excluded: excludes a domain from AutoSSL or adds it back
│   ├── manual
│   │   ├── ssl_manual_install ....... [v2] domain, certificate_file, key_file, cabundle_file, confirm: installs a certificate from files in the local outbox folder; the private key never goes through the AI
│   │   └── ssl_manual_delete ........ [v2] domain, confirm: uninstalls a domain's certificate
│   └── ssl_tls_get .................. domain: TLS connection: protocol and cipher, certificate chain, validity, name match, TLS 1.0/1.1 still accepted. Only the account's domains
├── mysql
│   ├── mysql_restrictions_get ....... naming rules: mandatory prefix, maximum length of database and user names
│   ├── databases
│   │   ├── mysql_databases_list ..... databases (size, users), MySQL users, server version
│   │   ├── mysql_databases_create ... [v2] name: creates a database (the account prefix is added if missing)
│   │   ├── mysql_databases_rename ... [v2] database, new_name, confirm: renames a database (privileges follow)
│   │   ├── mysql_databases_delete ... [v2] database: deletes a database; an SQL copy is saved on this computer first. Confirmed by the user in their client
│   │   └── mysql_databases_export ... [v2] database, what, tables: exports a database to a .sql file saved on this computer (structure, data or both)
│   ├── users
│   │   ├── mysql_users_create ....... [v2] name: creates a user; password generated locally, saved in the settings file, never shown
│   │   ├── mysql_users_password_set ... [v2] user, confirm: new password generated locally, saved in the settings file, never shown
│   │   ├── mysql_users_rename ....... [v2] user, new_name, confirm: renames a user (privileges follow)
│   │   └── mysql_users_delete ....... [v2] user, confirm: deletes a user (databases are kept)
│   ├── privileges
│   │   ├── mysql_privileges_get ..... user, database: privileges of a user on a database
│   │   ├── mysql_privileges_set ..... [v2] user, database, grant, revoke: grants or revokes specific privileges; ALL PRIVILEGES only when explicitly asked
│   │   └── mysql_privileges_revoke_all ... [v2] user, database, confirm: removes all access of a user to a database
│   ├── remote
│   │   ├── mysql_remote_list ........ allowed addresses (IP, host name, pattern with %) and their note; flags too open entries such as %
│   │   ├── mysql_remote_add ......... [v2] host, note, current_ip: allows an address; refuses % (whole Internet) and very broad patterns without stronger confirmation. Confirmed by the user in their client
│   │   └── mysql_remote_remove ...... [v2] host, confirm: removes an allowed address
│   ├── tables
│   │   ├── mysql_tables_list ........ [v2] database: tables of a database: rows (estimated), size, engine, collation
│   │   ├── mysql_tables_describe .... [v2] database, table: table structure: columns, types, defaults, keys, indexes, foreign keys
│   │   ├── mysql_tables_create ...... [v2] database, sql: creates a table (CREATE TABLE shown before running). Confirmed by the user in their client
│   │   ├── mysql_tables_alter ....... [v2] database, table, sql: changes a table's structure (ALTER TABLE); a copy of the table is saved first. Confirmed by the user in their client
│   │   └── mysql_tables_drop ........ [v2] database, table: deletes a table; .sql export saved on this computer first. Confirmed by the user in their client
│   ├── query
│   │   ├── mysql_query_read ......... [v2] database, sql, max_rows: runs a read-only query (SELECT, SHOW, DESCRIBE, EXPLAIN) in a READ ONLY transaction; limited rows
│   │   └── mysql_query_write ........ [v2] database, sql: runs INSERT, UPDATE or DELETE: simulated first (rows affected, then rolled back), applied after confirmation by the user in their client
│   └── mysql_slowqueries_get ........ [idea] database: slow queries if the host exposes them, otherwise says so (to check: probably not at o2switch)
├── files
│   ├── files_list ................... path, show_hidden: directory listing; hidden files skipped by default, sensitive entries always hidden
│   ├── files_read ................... path, start_line, lines, search, around, max_matches: reads a text file: whole (size-limited), some lines (start_line + lines), or only the lines around a text (search); partial reads accept files up to 2 MB. Sensitive files always refused
│   ├── files_info_get ............... path: file or folder info: type, size, permissions, owner, last change (overall usage: account_disk_get)
│   ├── files_folder_create .......... [v2] path*: creates a folder (parent must exist; refused if the name is taken). Done (0.31.0)
│   ├── files_create ................. [v2] path*, content: creates a text file, 64 KB at most (never overwrites). Done (0.31.0)
│   ├── files_modify ................. [v2] path, content, expected_sha256: replaces a text file's content; refused if the file changed since it was read (expected_sha256)
│   ├── files_import ................. [v2] file, to_folder, overwrite: imports a file from the local outbox folder to the account
│   ├── files_rename ................. [v2] path*, new_name*: renames a file or folder in the same folder (refused if taken; moving: files_move, level 2). Done (0.31.0)
│   ├── files_permissions_set ........ [v2] path*, mode*: changes permissions (e.g. 644, 755); writable by everyone (777, 666…) and special bits always refused. Done (0.31.0)
│   ├── files_delete ................. [v2] path, confirm: moves a file or folder to cPanel's trash; never a permanent deletion
│   ├── trash
│   │   ├── files_trash_list ......... File Manager trash: name, size, deletion date, original path when cPanel recorded it
│   │   └── files_trash_restore ...... [v2] path*: puts a trashed item back at its original path (refused if something is there). Done (0.31.0)
│   ├── archives
│   │   ├── files_archives_create .... [v2] paths, archive, format: copies files or folders into a compressed archive on the account; never overwrites an archive
│   │   ├── files_archives_extract ... [v2] archive, to_folder, overwrite: extracts an archive into a folder; refuses to overwrite files unless confirmed
│   │   └── files_archives_download ... [idea] paths, format: creates the archive and saves it on this computer (to check: binary download through the API)
│   ├── indexes
│   │   ├── files_indexes_list ....... dir: setting of each sub-folder: inherited, standard, fancy or disabled
│   │   ├── files_indexes_get ........ dir: setting of one folder
│   │   └── files_indexes_set ........ [v2] dir*, indexing* (inherit, standard, fancy, disabled): changes a folder's setting. Done (0.31.0)
│   ├── files_search ................. path, name, extension, content, max_depth, max_results, show_hidden: search by name (wildcards), extension or content, with depth, result, read and time limits; denied files never listed nor read
│   └── files_compare ................ path_a, path_b, context: differences between two text files (unified diff); sensitive files refused
├── ftp
│   ├── accounts
│   │   ├── ftp_accounts_list ........ FTP accounts: login, folder, disk usage, quota, type; server and port
│   │   ├── ftp_accounts_create ...... [v2] login, domain, home, quota_mb: creates an FTP account limited to a folder; password generated locally, never shown
│   │   ├── ftp_accounts_modify ...... [v2] login, home, quota_mb: changes the folder or the quota
│   │   ├── ftp_accounts_password_set ... [v2] login, confirm: new password generated locally, saved in the settings file, never shown
│   │   └── ftp_accounts_delete ...... [v2] login, confirm: deletes the FTP account (files are kept)
│   └── sessions
│       ├── ftp_sessions_list ........ open FTP connections: account, address, activity, since when
│       └── ftp_sessions_kill ........ [v2] login: closes an FTP connection
├── ssh                           (every action is confirmed by the user in their client)
│   ├── ssh_access_get ............... [v2] SSH access status: enabled, host, port, allowed IPs / allowed limit, authorised keys
│   ├── access
│   │   ├── ssh_access_list .......... [idea] allowed IPs (address, comment, added, expiry) and limit: maximum number of IPs, used, remaining
│   │   ├── ssh_access_add ........... [idea] ip, comment, current_ip: allows an IP; refused when the limit is reached. Confirmed by the user in their client
│   │   └── ssh_access_remove ........ [idea] ip: removes an allowed IP. Confirmed by the user in their client
│   ├── keys
│   │   ├── ssh_keys_list ............ public keys: name, type, SHA256 fingerprint, authorised or not; private keys never requested (cPanel API 2)
│   │   ├── ssh_keys_import .......... [v2] name, public_key: imports a public key; refuses anything that looks like a private key
│   │   ├── ssh_keys_authorize ....... [v2] name: authorises a key to log in. Confirmed by the user in their client
│   │   ├── ssh_keys_deauthorize ..... [v2] name: removes a key's authorisation
│   │   └── ssh_keys_delete .......... [v2] name: deletes a public key. Confirmed by the user in their client
│   └── commands
│       ├── ssh_commands_run ......... [v2] command, cwd, timeout_s: runs a command on the server; each command is shown as is and confirmed by the user before it runs
│       └── ssh_commands_history ..... [v2] limit: local log of commands: date, command, confirmed or refused, exit code
├── terminal                      (commands on the server (remote mode, off by default). The user approves them on a page of the connector protected by the owner password: read commands without risk once, others for the command or a chosen duration, anything touching the connector every time; secrets masked. Sessions keeping their state: later (SSH))
│   ├── terminal_command_run ......... [v2] command, cwd, reason, timeout_seconds, approval_id: runs a bash command in a folder of the account. If approval is needed, returns a link for the user; the AI then calls again with approval_id only, and the command shown on the page is the one run. Minimal environment, time limit, capped output, secrets masked. Done (0.25.0)
│   ├── terminal_history_list ........ [v2] limit: log: approvals, refusals, commands run with exit code (never the output); current durations. Done (0.25.0)
│   ├── terminal_permissions_revoke ... [v2] removes every granted duration and the 'without risk' approval: everything asks again. No confirmation, since access shrinks. Done (0.25.0)
│   └── sessions
│       ├── terminal_sessions_open ... [v2] cwd, idle_timeout_min: opens a shell session on the server; closed automatically when idle. Confirmed by the user in their client
│       ├── terminal_sessions_list ... [v2] open sessions: id, current folder, opened, last activity
│       ├── terminal_sessions_send ... [v2] session_id, input, enter, wait_ms: sends input (a command or an answer to a program); each input is shown as is and confirmed by the user; no full-screen programs
│       ├── terminal_sessions_read ... [v2] session_id, wait_ms: reads the output since the last read (truncated if very long)
│       ├── terminal_sessions_interrupt ... [v2] session_id: interrupts the running command (Ctrl+C)
│       └── terminal_sessions_close ... [v2] session_id: closes the session
├── cron                          (creating or changing a task is confirmed by the user)
│   ├── jobs
│   │   ├── cron_jobs_list ........... scheduled tasks: schedule, schedule in plain words, command; passwords, tokens and keys masked (cPanel API 2)
│   │   ├── cron_jobs_create ......... [v2] command, minute, hour, day, month, weekday, preset: creates a scheduled task; command and schedule are shown to the user. Confirmed by the user in their client
│   │   ├── cron_jobs_modify ......... [v2] job_key, command, minute, hour, day, month, weekday, preset: changes a task's command or schedule; before and after shown. Confirmed by the user in their client
│   │   └── cron_jobs_delete ......... [v2] job_key: deletes a scheduled task. Confirmed by the user in their client
│   └── email
│       ├── cron_email_get ........... address receiving the output of scheduled tasks (cPanel API 2)
│       └── cron_email_set ........... [v2] email: changes that address (empty = no email); shows before / after and how to undo; each action approved by the user (confirmation window locally, owner-password page in remote mode). Done (0.27.0)
├── git
│   ├── git_repositories_list ........ Git™ Version Control repositories and deployments
│   ├── git_repositories_create ...... [v2] clone_url, path, name: clones a remote repository into a folder, or creates an empty one
│   ├── git_repositories_modify ...... [v2] repository, name, branch: changes the display name or the tracked branch
│   ├── git_repositories_pull ........ [v2] repository: updates the repository from its remote
│   ├── git_repositories_delete ...... [v2] repository, confirm: stops managing the repository in cPanel (files are kept)
│   └── deployments
│       ├── git_deployments_list ..... repository: deployment history: queued, started, succeeded or failed, commit and message
│       ├── git_deployments_run ...... [v2] repository, confirm: runs the deployment described by .cpanel.yml
│       └── git_deployments_rollback ... [v2] repository, target: back to the previous deployment (or a backup of the folder), only if a restorable state exists; snapshot before, comparison after. Confirmed by the user in their client
├── email
│   ├── accounts
│   │   ├── email_accounts_list ...... domain: email addresses: disk usage, quota, suspension
│   │   ├── email_accounts_create .... [v2] address, quota_mb, send_welcome: creates an address; password generated locally, saved in the settings file, never shown
│   │   ├── email_accounts_modify .... [v2] address, quota_mb, suspend_login, suspend_incoming, suspend_outgoing: quota, suspension of login / incoming / outgoing mail
│   │   ├── email_accounts_password_set ... [v2] address, confirm: new password generated locally, saved in the settings file, never shown
│   │   └── email_accounts_delete .... [v2] address, confirm: deletes an address and all its messages
│   ├── forwarders
│   │   ├── email_forwarders_list .... domain: address forwarders and whole-domain forwarders
│   │   ├── email_forwarders_create ... [v2] address, to: forwards an address to another one
│   │   └── email_forwarders_delete ... [v2] address, to, confirm: deletes a forwarder
│   ├── autoresponders
│   │   ├── email_autoresponders_list ... domain: auto-responders of a domain: address, subject
│   │   ├── email_autoresponders_get ... address: sender name, subject, text, HTML or not, interval, start and stop dates
│   │   ├── email_autoresponders_set ... [v2] address, from_name, subject, body, html, interval_hours, start, stop: creates or edits an auto-responder
│   │   └── email_autoresponders_delete ... [v2] address, confirm: deletes an auto-responder
│   ├── lists                     (Mailman; members are managed in Mailman)
│   │   ├── email_lists_list ......... domain: mailing lists: name, domain, public or private, disk usage
│   │   ├── email_lists_create ....... [v2] name, domain, private: creates a list; admin password generated locally, saved in the settings file
│   │   ├── email_lists_modify ....... [v2] list, private, delegates: public or private, delegated administrators
│   │   └── email_lists_delete ....... [v2] list, confirm: deletes a list and its archives
│   ├── filters
│   │   ├── email_filters_list ....... address: filters of a mailbox or of the account: name, enabled, rules and actions
│   │   ├── email_filters_get ........ filter_name, address: rules and actions of one filter
│   │   ├── email_filters_set ........ [v2] filter_name, address, rules, actions, enabled: creates or edits a filter: rules (field, condition, value) and actions (move, forward, discard, reject)
│   │   └── email_filters_delete ..... [v2] filter_name, address, confirm: deletes a filter
│   ├── spam
│   │   ├── email_spam_get ........... spam protection: enabled, score threshold, spam box, auto-delete and its score
│   │   └── email_spam_set ........... [v2] enabled, score_threshold, spam_box, auto_delete, auto_delete_score: changes the spam protection settings
│   ├── messages
│   │   ├── email_messages_list ...... address, limit, new_since_last_call, unread_only, folder: latest messages, with format (html, text, html+text) and attachments (part, name, type PDF/PNG…, size)
│   │   ├── email_messages_read ...... address, uid, folder, max_chars: full message (format, text, attachments)
│   │   ├── email_messages_modify .... [v2] address, uids, folder, seen, flagged, pinned: read / unread, flag, pin
│   │   ├── email_messages_move ...... [v2] address, uids, folder, to_folder: moves messages
│   │   └── email_messages_delete .... [v2] address, uids, folder, permanent, confirm: moves to Trash; permanent deletion only with permanent + confirm
│   ├── drafts                    (the only way to send: draft → edits → send)
│   │   ├── email_drafts_create ...... [v2] address, reply_to_uid, reply_all, forward_uid, folder: creates an empty draft, a reply (reply_to_uid, reply_all) or a forward (forward_uid); returns draft_id
│   │   ├── email_drafts_list ........ [v2] address: drafts (draft_id, subject, recipients, last change)
│   │   ├── email_drafts_get ......... [v2] address, draft_id: full preview as it will be sent, signature included
│   │   ├── email_drafts_sender_set ... [v2] address, draft_id, from, display_name: changes the sender
│   │   ├── email_drafts_recipients_set ... [v2] address, draft_id, to, cc, bcc, mode: recipients to / cc / bcc: replace, add or remove
│   │   ├── email_drafts_subject_set ... [v2] address, draft_id, subject: changes the subject
│   │   ├── email_drafts_body_set .... [v2] address, draft_id, body, format: changes the text
│   │   ├── email_drafts_signature_set ... [v2] address, draft_id, signature_id: picks or removes the signature
│   │   ├── email_drafts_attachments_add ... [v2] address, draft_id, file, from_uid, from_part, from_folder: adds a file from the local outbox folder, or an attachment of another message
│   │   ├── email_drafts_attachments_remove ... [v2] address, draft_id, part: removes an attachment
│   │   ├── email_drafts_send ........ [v2] address, draft_id, confirm: sends (SMTP), files in Sent; without confirm, preview only
│   │   └── email_drafts_delete ...... [v2] address, draft_id, confirm: deletes the draft
│   ├── attachments
│   │   └── email_attachments_get .... address, uid, part, folder: saves an attachment on this computer, returns its path, name, type, size (content not read)
│   ├── folders
│   │   ├── email_folders_list ....... address, counts: folders of a mailbox with message and unread counts; read-only
│   │   ├── email_folders_create ..... [v2] address, name, parent: creates a folder
│   │   ├── email_folders_rename ..... [v2] address, folder, new_name: renames a folder
│   │   └── email_folders_delete ..... [v2] address, folder, confirm: deletes a folder (empty only, unless confirmed)
│   ├── signatures                (kept locally: cPanel has no API for webmail signatures)
│   │   ├── email_signatures_list .... [v2] address: signatures, mailboxes where they are the default, preview
│   │   ├── email_signatures_get ..... [v2] signature_id: full content (text and HTML)
│   │   ├── email_signatures_create ... [v2] name, text, html, default_for: creates a signature
│   │   ├── email_signatures_modify ... [v2] signature_id, name, text, html, default_for: edits a signature
│   │   └── email_signatures_delete ... [v2] signature_id, confirm: deletes a signature
│   ├── auth
│   │   ├── email_auth_get ........... domain: SPF, DKIM and DMARC state of each domain (valid, missing, wrong, expected record) and the server's PTR. DKIM private keys are never read
│   │   ├── email_auth_spf_set ....... [v2] domain: installs or repairs a domain's recommended SPF record (DNS zone changed). Confirmed by the user in their client
│   │   ├── email_auth_dkim_set ...... [v2] domain, enabled: turns DKIM on or off for a domain (the private key stays on the server). Confirmed by the user in their client
│   │   └── email_auth_dmarc_set ..... [v2] domain, policy, report_email: adds or removes a domain's DMARC record. Confirmed by the user in their client
│   ├── routing
│   │   ├── email_routing_get ........ domain: MX records and routing of each domain (local, remote, automatic)
│   │   ├── email_routing_set ........ [v2] domain, routing: changes a domain's routing; set wrong, mail stops arriving. Confirmed by the user in their client
│   │   ├── email_routing_mx_add ..... [v2] domain, exchanger, priority: adds an MX record. Confirmed by the user in their client
│   │   └── email_routing_mx_delete ... [v2] domain, exchanger, priority: deletes an MX record. Confirmed by the user in their client
│   ├── default
│   │   ├── email_default_get ........ domain: what each domain does with mail to unknown addresses: refuse, drop silently or forward
│   │   └── email_default_set ........ [v2] domain, action, target: changes that behaviour (refuse, drop, forward to an address)
│   └── delivery
│       ├── email_delivery_trace ..... address: route a message to an address would follow (mailbox, forwarders, filters, remote server)
│       └── email_delivery_search .... [idea] sender, recipient, since, status: search the sending/receiving log: delivered, refused, deferred, with the reason (to check: no UAPI EmailTrack module, maybe API2)
├── calendars                     (CalDAV, same login as the mailbox)
│   ├── calendars_list ............... address: calendars of a mailbox (CalDAV): identifier, name, colour, description; read-only
│   ├── calendars_create ............. [v2] address, name, color: creates a calendar
│   ├── calendars_delete ............. [v2] address, calendar, confirm: deletes a calendar and its events
│   ├── calendars_delegates_list ..... calendars shared with other users of the account (read or write)
│   ├── calendars_delegates_set ...... [v2] address, delegate, access: shares a calendar with another mailbox, changes or removes the share
│   └── events
│       ├── calendars_events_list .... address, calendar, from, to, count: events between two dates (default: today → 30 days): title, start, end, place, recurrence rule; read-only
│       ├── calendars_events_get ..... address, event_id, calendar: event details: times, place, description, organiser, participants and answers, reminders; descriptions treated as untrusted
│       ├── calendars_events_create ... [v2] address, calendar, title, start, end, all_day, location, description, attendees, reminder_minutes: creates an event
│       ├── calendars_events_modify ... [v2] address, calendar, event_id, title, start, end, location, description, attendees: edits an event
│       └── calendars_events_delete ... [v2] address, calendar, event_id, confirm: deletes an event
├── dns
│   ├── dns_zone_get ................. zone: decoded DNS records, with their line numbers
│   └── records
│       ├── dns_records_add .......... [v2] zone, name, type, value, ttl, priority: adds a record
│       ├── dns_records_modify ....... [v2] zone, line, name, type, value, ttl, priority: edits a record (by line number, checked before writing)
│       └── dns_records_delete ....... [v2] zone, line, confirm: deletes a record; refuses the zone's SOA and NS records
├── errorlog
│   ├── webserver
│   │   └── errorlog_webserver_read ... domain, max_lines, search, since: latest web server errors: PHP errors and warnings, missing files, refused access, .htaccess errors
│   └── suexec
│       └── errorlog_suexec_read ..... domain, max_lines, search, since: latest suEXEC events: scripts (CGI, PHP run as the account) refused by the server, usually wrong permissions or owner
├── stats
│   ├── stats_bandwidth_get .......... bandwidth records
│   ├── stats_sites_list ............. where to open the visitor reports (AWStats, Webalizer, Analog) of each domain
│   ├── stats_traffic_get ............ [idea] domain, days: daily visits of a domain: pages, visitors, data (to check: Stats::get_stats_daily, parameters unconfirmed)
│   └── stats_resources_get .......... [idea] CPU, memory, processes and I/O against the account's limits (to check: CloudLinux, no known cPanel API)
├── php
│   ├── php_versions_list ............ global PHP version of the account and of each website (inherits or not), versions installed on the server
│   ├── php_settings_list ............ domain, changed_only: lists PHP settings and their values, globally or for one domain: version, each option (current value, default, changed or not), custom php.ini lines, php.ini locations; extensions: not exposed by the cPanel API
│   ├── versions
│   │   └── php_versions_set ......... [v2] domains, version, confirm: changes the PHP version of one or more websites, or makes them follow the global one; shows before and after
│   ├── options
│   │   ├── php_options_set .......... [v2] domain, options: changes one or more options, globally or for a domain; refuses unknown names, shows before and after
│   │   └── php_options_reset ........ [v2] domain, names: resets options to their default value
│   ├── extensions                (CloudLinux « Select PHP Version » at o2switch, no cPanel API)
│   │   ├── php_extensions_list ...... [idea] version: extensions available and enabled for a PHP version (CloudLinux selector or 'php -m' over SSH)
│   │   └── php_extensions_set ....... [idea] version, enable, disable, confirm: enables or disables extensions for a PHP version
│   ├── php_compatibility_check ...... domain, target: before a version change: target PHP compared with what components declare (composer.json/lock, WordPress, plugins, themes). Code not analysed; no declared incompatibility is not a guarantee
│   └── php_compatibility_scan ....... [idea] domain, target: analysis of the code itself: to debate (reads all the code, may meet secrets, unreliable without a test environment)
├── apache
│   ├── handlers                  (system handlers cannot be modified or deleted)
│   │   ├── apache_handlers_list ..... origin: handlers: extension, program, origin (system = set by the host, user = created on the account)
│   │   ├── apache_handlers_create ... [v2] extension*, handler*: adds a user handler; refused if the extension has one (system included); a handler that runs code (PHP, CGI…) is always asked. Done (0.33.0)
│   │   ├── apache_handlers_modify ... [v2] extension*, handler*: replaces a user handler; system refused; undo given. Done (0.33.0)
│   │   └── apache_handlers_delete ... [v2] extension*: removes a user handler; system refused; undo gives the previous handler. Done (0.33.0)
│   └── mime                      (system MIME types cannot be modified or deleted)
│       ├── apache_mime_list ......... origin, search: MIME types: type, extensions, origin (system or user); search by extension or type
│       ├── apache_mime_create ....... [v2] type*, extension*: declares a user MIME type; refused if the type or the extension is taken (system included); page or script types (HTML, SVG, JS) always asked. Done (0.33.0)
│       ├── apache_mime_modify ....... [v2] type*, extension*: gives a user MIME type another extension; system refused; undo given. Done (0.33.0)
│       └── apache_mime_delete ....... [v2] type*: removes a user MIME type; system refused; undo gives the previous extension. Done (0.33.0)
├── softaculous                   (own API through cPanel; token access to check)
│   ├── apps
│   │   ├── softaculous_apps_list .... [idea] search: installable apps: name, category, version, description; search by name or category
│   │   └── softaculous_apps_install ... [idea] app, domain, path, site_name, admin_user, admin_email, language, confirm: installs an app on a domain and folder; database created automatically; admin password generated locally, never shown; refuses a non-empty folder
│   ├── installations
│   │   ├── softaculous_installations_list ... [idea] installed apps: name, version, latest version (pending update), URL, folder, database, install date, auto-update
│   │   ├── softaculous_installations_get ... [idea] installation_id: details of an installation: version, path, database, plugins and themes, backups, update settings
│   │   ├── softaculous_installations_upgrade ... [idea] installation_id, backup_first, confirm: updates an app; backs it up first unless disabled
│   │   ├── softaculous_installations_autoupgrade_set ... [idea] installation_id, core, plugins, themes: sets automatic updates (core, plugins, themes)
│   │   └── softaculous_installations_remove ... [idea] installation_id, remove_files, remove_database, confirm: uninstalls an app; full backup first, files and database removed only if asked
│   └── backups
│       ├── softaculous_backups_list ... [idea] installation_id: backups: app, date, size, content (files, database)
│       ├── softaculous_backups_create ... [idea] installation_id: backs up an installation (files and database)
│       └── softaculous_backups_restore ... [idea] backup, confirm: restores a backup; the current state is backed up first
├── errorpage
│   ├── errorpage_list ............... domain: for each website: error codes with their own page, and .htaccess ErrorDocument rules (which win)
│   ├── errorpage_get ................ domain, code: content of a website's error page for one code, and the rule that really applies (.htaccess, cPanel page or server default)
│   ├── errorpage_set ................ [v2] domain, code, content: creates or replaces a website's error page for one code; the old one goes to the trash; warns if an .htaccess rule wins
│   └── errorpage_delete ............. [v2] domain, code, confirm: removes the custom error page (to the trash); the server's default page is used again
├── backups
│   ├── backups_list ................. available account backups
│   ├── backups_create ............... [v2] notify_email: creates a full account backup in the home folder
│   ├── restore
│   │   ├── backups_restore_list ..... path: contents of a folder in the backups, before restoring
│   │   ├── backups_restore_find ..... path: backups holding a file or folder: date, size, identifier
│   │   ├── backups_restore_file ..... [v2] path, backup_id, overwrite: restores a file or folder from a backup; no overwrite by default (current version copied to the trash first). Confirmed by the user in their client
│   │   └── backups_restore_test ..... [v2] path, backup_id: restore test into an isolated folder, comparison, then the folder is deleted; writes files and uses disk space. Confirmed by the user in their client
│   ├── backups_integrity_get ........ max_age_days: backups checked without restoring: presence, newest date, home archives and size (empty archive flagged). Metadata only
│   ├── backups_contents_check ....... paths, max_age_days: important files present in backups: how many backups hold them, newest date and size; flags files missing or empty. Contents listed by the backup system, archives not opened
│   └── backups_archives_verify ...... [v2] archive, expect: integrity of a backup archive (checksum, readable to the end, expected files) over the terminal (SSH). Confirmed by the user in their client
├── api
│   └── api_search ................... query, limit: searches the official cPanel API documentation (English or French words), returns a direct link to each page
├── logs
│   ├── logs_access_read ............. [idea] domain, lines, search: last lines of a domain's access log, with a filter (to check: raw logs are compressed, reading through the API uncertain)
│   ├── logs_archives_list ........... monthly access log archives kept in the account, with their size
│   ├── logs_settings_get ............ whether logs are archived each month and old archives deleted
│   ├── logs_settings_set ............ [v2] archive, prune: changes those settings
│   ├── logs_phperrors_list .......... domain: PHP error_log files of a website, with size and date (read them with files_read)
│   └── logs_access_analyze .......... domain, max_lines, keep_query: status codes, top pages, errors, robots and browsers, traffic per hour, attacks (wp-login, xmlrpc, .env/.git probes, SQL injection). IPs anonymised, query strings dropped by default (GDPR); raw lines never returned
├── nodejs                        (Passenger applications (« Setup Node.js App »); to check: o2switch's CloudLinux selector may not list them)
│   ├── nodejs_apps_list ............. applications: name, folder, domain and address, mode, state; environment variables by name only (never the values)
│   ├── nodejs_apps_restart .......... [v2] name: restarts an application
│   ├── nodejs_apps_enable ........... [v2] name, enabled: turns an application on or off
│   ├── nodejs_apps_modify ........... [v2] name, domain, base_uri, mode, env_name: changes domain, address, mode or an environment variable (secret values read from the settings file, never given by the AI)
│   ├── nodejs_apps_deps_install ..... [v2] name: installs the dependencies (npm install)
│   └── nodejs_apps_versions_list .... [idea] available Node.js and Python versions (to check: o2switch's CloudLinux selector)
├── security
│   ├── security_lastlogin_get ....... IP address of the last cPanel login (an unknown address is a warning sign)
│   ├── ipblocker
│   │   ├── security_ipblocker_list ... [idea] blocked addresses (to check: no list function in the API, read from .htaccess rules)
│   │   ├── security_ipblocker_add ... [v2] ip: blocks an address, range or network (CIDR); refuses to block the user's current address
│   │   └── security_ipblocker_remove ... [v2] ip: unblocks an address
│   ├── privacy
│   │   ├── security_privacy_list .... dir: sub-folders and their protection
│   │   ├── security_privacy_get ..... dir: protection of a folder: name shown, allowed users (never their passwords)
│   │   ├── security_privacy_set ..... [v2] dir, enabled, name: turns a folder's protection on or off
│   │   ├── security_privacy_users_add ... [v2] dir, user: adds a user; password generated locally, saved in the settings file, never shown
│   │   └── security_privacy_users_delete ... [v2] dir, user: removes a user
│   ├── hotlink
│   │   ├── security_hotlink_get ..... on or off, allowed sites, protected extensions, redirect
│   │   └── security_hotlink_set ..... [v2] enabled, allowed_urls, extensions, redirect_url: turns on, sets or removes the protection
│   ├── modsecurity
│   │   ├── security_modsecurity_list ... whether ModSecurity is on for each domain
│   │   └── security_modsecurity_set ... [v2] domains, enabled: turns ModSecurity on or off for domains; turning it off is confirmed by the user in their client
│   ├── security_permissions_list .... path, max_depth: risky permissions: writable by everyone, files above 644, folders above 755, config files readable by everyone; no content read
│   └── security_headers_get ......... url: security headers of a page (HSTS, CSP, nosniff, framing, Referrer-Policy, Permissions-Policy, version leaks), grade A to F. Only the account's domains
├── audit                         (read-only summary of the other tools)
│   └── audit_security_get ........... risks by severity: expired or expiring certificates, AutoSSL, Remote MySQL open to all, ModSecurity off, PHP past end of life, anonymous FTP, SPF/DKIM, file listing visible, last login. A check that cannot run is reported without stopping the others
├── contacts                      (CardDAV, same login as the mailbox)
│   ├── contacts_settings_get ........ CalDAV and CardDAV addresses to connect a phone or mail program, shared address book on or off (no password shown)
│   ├── contacts_books_list .......... address: address books of a mailbox (CardDAV); read-only
│   ├── contacts_list ................ address, book, search, count: contacts sorted by name, search on name, organisation, email or phone; read-only
│   ├── contacts_get ................. address, id, book: full card: emails, phones, organisation, title, addresses, birthday, websites, note (notes treated as untrusted)
│   ├── contacts_create .............. [v2] address, name, email, phone, note: adds a contact
│   ├── contacts_modify .............. [v2] address, id, fields: changes a contact
│   └── contacts_delete .............. [v2] address, id: deletes a contact. Confirmed by the user in their client
├── website
│   ├── website_structure_get ........ domain: folder, entry point, probable CMS/framework with evidence, composer.json/package.json dependencies, .htaccess, Node.js app; sensitive files not read
│   ├── website_snapshot_take ........ domains, label: state before a change (status, final address, title, size and fingerprint, errors, PHP); kept on the MCP server (50 max), not in cPanel
│   ├── website_snapshot_compare ..... before, after: regressions compared with a snapshot: site down, status, redirect, title, size, new errors, PHP version
│   ├── website_checks_run ........... checks, suite, save_as, errors_since: custom checks after a change: expected status, redirect, text present or absent, max time, new log errors since a time; list can be saved by name (on the MCP server). Only the account's domains
│   └── website_checks_list .......... saved check lists: name, number of checks, addresses
├── wordpress
│   ├── wordpress_sites_list ......... installations, WordPress version, site PHP version, points to check (readme.html, xmlrpc.php, debug.log, uploads writable)
│   ├── wordpress_plugins_list ....... path: plugins: folder, name, version, required PHP/WordPress (file headers); active or not is in the database, not read
│   ├── wordpress_themes_list ........ path: themes: folder, name, version, parent, required PHP (style.css header)
│   └── wordpress_vulnerabilities_check ... [idea] path: match plugin/theme versions with a known-vulnerability database: to debate (external site, API key, plugin list sent to a third party, data to keep up to date); the assistant can search itself from wordpress_plugins_list
├── http                          (only the account's domains, public addresses checked at connection, redirects re-checked, 10 s and 512 KB max)
│   ├── http_sites_check ............. domains: is each site up: status, redirects, response time, certificate problem; a redirect leaving the account is reported, not followed
│   └── http_url_get ................. url, method, expect_status, expect_text: one address: status, redirects, time, size, title, headers (cookie values hidden), certificate, expected text or status
├── diagnostics
│   ├── diagnostics_scan ............. include_http: full check in one call: security, disk, recent errors, backups, each site's answer. Results split into observed / probable_causes / hypotheses_to_verify / not_checked
│   ├── diagnostics_site_get ......... domain: why a site does not work: HTTP, certificate, DNS, folder, PHP, errors. Results split into observed / probable_causes / hypotheses_to_verify / not_checked
│   ├── diagnostics_performance_get ... domain, samples: why a site is slow: timing, compression, cache, resources, limit errors. Results split into observed / probable_causes / hypotheses_to_verify / not_checked
│   ├── diagnostics_dependencies_get ... map of sites, shared folders, PHP versions, Node.js apps, Git repositories, databases; site → database only guessed by name, marked uncertain
│   └── diagnostics_impact_get ....... [v2] tool*, args: what a write action would change (before / after), whether it touches the connector, how it would be approved, how to undo it, last time it was done; changes nothing. Done (0.28.0)
├── monitoring                    (on demand (no permanent process); an assistant's scheduled task can call it regularly)
│   ├── monitoring_status_get ........ health summary (ok, warning, problem), problems seen by severity, top 5, points to verify, time of the measure
│   ├── monitoring_disk_get .......... warn_percent: disk usage against a threshold, and what takes the most space
│   └── monitoring_errors_get ........ domains, max_lines: recent errors per site: count by type, most frequent messages, 24 h trend
├── history                       (written by v2 actions, without secrets)
│   ├── outbox_files_list ............ [v2] limit: names, sizes and dates of the files waiting in the outbox (the only folder files may be sent from); never their content. Done (0.28.0)
│   └── history_changes_list ......... [v2] since, tool: write actions: asked, approved, refused, done or failed; date, tool, what changes, how to undo, assistant; passwords and tokens never recorded (history.log, mode 600). Done (0.27.0)
├── output
│   └── output_page_get .............. cursor: next page of a result too long for one answer (60,000 characters per page); pages kept 10 minutes in memory, for the client that asked, never on disk
├── permissions                   (the AI asks, only the user accepts (confirmation window of the client); offered only when a profile hides tools; off with "permission_requests": false)
│   ├── permissions_request .......... kind, toolsets, reason, duration_minutes: asks the user, in a confirmation window of their client, for branches hidden by the profile: duration chosen by the user (default: this session) or 'always' if they tick it (saved in the settings file); the AI's reason is shown as unverified; not offered without a profile, when turned off, or in remote mode
│   ├── permissions_list ............. permissions granted: branches, until when, permanent or not, reason given
│   ├── permissions_revoke ........... toolsets: removes permissions (session and permanent) without confirmation, since access shrinks; 'all' removes everything
│   └── permissions_request (write) ... [v2] same request to unlock write tools, once v2 exists; each sensitive action keeps its own confirmation
├── connector                     (protects the connector when it runs on the cPanel account it manages: its folder is never readable; any change concerning it needs the user's approval, action by action)
│   ├── connector_protection_get ..... what belongs to the connector and is protected: folders (code, settings, connections, document root of its domain with the Passenger .htaccess), domain (public address), declared API tokens; always available
│   └── connector_change_confirm (garde-fou) ... [v2] applied by every write tool: an action touching a connector file, a parent folder (delete, move), its domain (SSL, DNS, redirect, document root, PHP, ModSecurity, deletion), a parent domain (DNS zone, deletion), its API token, its Node.js app or a cron job in its folder is refused unless the user allows it in the confirmation window, for this action only (no duration, no 'always', not covered by permissions_request); "ask": false = always refused
└── admin                         (management panel (remote mode) at https://<server>/admin, for the owner, not the AI: nothing is visible without the owner password; signed 30-min session, anti-forgery token in every form, no script; off with "admin_panel": false)
    ├── admin_session_login .......... [v2] login page: owner password; without a session, every page of the panel only shows this request. Done (0.26.0)
    ├── admin_settings_update ........ [v2] settings: allowed assistants, IP addresses, token durations, tool profiles, pagination, terminal (on/off, time limit, output), connector protection. Values checked, file saved (mode 600), restart. Not changeable here: cPanel token, owner password. Done (0.26.0)
    ├── admin_connections_revoke ..... [v2] connections: connected assistants and fixed keys (last use), revoke one or all; terminal permissions. Done (0.26.0)
    ├── admin_update_check ........... [v2] checks the git repository for updates: new changes and lines added to the CHANGELOG, files changed by hand. Done (0.26.0)
    ├── admin_update_apply ........... [v2] installs exactly the version shown (fast-forward only), installs dependencies, builds and restarts; if the build fails, puts the previous version back. Started by the owner, never by the AI. Done (0.26.0)
    └── admin_connector_restart ...... [v2] restarts the connector (Passenger: tmp/restart.txt). Done (0.26.0)
```

| Tool | cPanel API / protocol |
|---|---|
| `account_info_get` | `Variables`, `Quota`, `ResourceUsage` |
| `domains_list`, `domains_get`, `domains_shared_roots_list` | `DomainInfo`, `SubDomain`, `SSL`, `Mime` |
| `domains_redirects_list` | `Mime::list_redirects` |
| `api_search` | public documentation index (api.docs.cpanel.net) |
| `ssl_certificates_list`, `ssl_certificates_get`, `ssl_coverage_get` | `SSL::installed_hosts` |
| `ssl_autossl_problems_get`, `ssl_autossl_exclusions_list` | `SSL::get_autossl_problems`, `SSL::get_autossl_excluded_domains` |
| `mysql_databases_list`, `mysql_privileges_get`, `mysql_remote_list`, `mysql_restrictions_get` | `Mysql` |
| `files_list`, `files_read`, `files_info_get` | `Fileman` |
| `ftp_accounts_list` | `Ftp::list_ftp_with_disk` |
| `git_repositories_list` | `VersionControl`, `VersionControlDeployment` |
| `account_disk_get` | `Quota`, `Email`, `Mysql` |
| `email_accounts_list`, `email_forwarders_list`, `email_autoresponders_list`, `email_autoresponders_get`, `email_lists_list`, `email_filters_list`, `email_filters_get`, `email_spam_get` | `Email` |
| `email_messages_list`, `email_messages_read`, `email_attachments_get` | IMAP (server found with `Email::get_client_settings`) |
| `dns_zone_get` | `DNS::parse_zone` |
| `errorlog_webserver_read`, `errorlog_suexec_read` | `Stats::get_site_errors` |
| `stats_bandwidth_get` | `Stats::get_bandwidth` |
| `php_versions_list`, `php_settings_list` | `LangPHP` |
| `apache_handlers_list` | `Mime::list_handlers` |
| `apache_mime_list` | `Mime::list_mime` |
| `errorpage_list`, `errorpage_get` | `Fileman` (`<code>.shtml` pages, `.htaccess` rules) |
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
| `email_folders_list` | IMAP `LIST` / `STATUS` (mailbox password from the settings file) |
| `files_trash_list` | `Fileman::list_files` on `~/.trash` |
| `git_deployments_list` | `VersionControlDeployment::retrieve` |
| `cron_jobs_list`, `cron_email_get` | API 2 `Cron::listcron`, `Cron::get_email` |
| `ssh_keys_list` | API 2 `SSH::listkeys`, `SSH::fetchkey` (public keys only) |
| `calendars_*`, `contacts_*` | CalDAV / CardDAV `PROPFIND` and `REPORT` on the cPanel calendar server (port 2080) |
| `account_overview_get` | `Variables`, `Quota`, `DomainInfo`, `LangPHP`, `PassengerApps`, `Mysql` |
| `output_page_get` | none (pages of a previous result, kept in memory 10 minutes) |
| `files_search`, `files_compare`, `security_permissions_list`, `website_structure_get`, `wordpress_*` | `Fileman::list_files`, `Fileman::get_file_content` (deny list applied) |
| `backups_integrity_get` | `Backup::list_backups`, `Restore::directory_listing`, `Fileman::list_files` |
| `http_sites_check`, `http_url_get`, `security_headers_get`, `ssl_tls_get` | direct HTTPS/TLS connection from the server to the account's own domains (see Security) |
| `diagnostics_*`, `monitoring_*`, `website_snapshot_*` | combination of the tools above, `Stats::get_site_errors`, `ResourceUsage::get_usages`, `PassengerApps`, `VersionControl` |
| `logs_access_analyze` | `Fileman::get_file_content` on `access-logs/<domain>` (8 MB max) |
| `audit_security_get` | combination of the calls above (plus `SSL`, `Mysql::get_host_notes`, `LangPHP`, `Ftp::allows_anonymous_ftp`) |

## Connecting the server, step by step

### 1. Check the prerequisites

- **Node.js 20.19 or later** (or 22.12 or later) on the computer that runs your MCP client. Check with `node -v` in a terminal; install it from [nodejs.org](https://nodejs.org) if needed.
- **Network access to your cPanel** on port **2083** (HTTPS). Some company or school networks block this port: if you cannot open `https://your-server:2083` in a browser from that computer, the server will not reach it either.

### 2. Find your host name and user name

- **Host**: the server name in your cPanel address. If you log in at `https://yourserver.o2switch.net:2083/…`, the host is `yourserver.o2switch.net`. Using the server name (rather than `yourdomain.com`) avoids certificate warnings.
- **User name**: your cPanel login, also shown on the cPanel home page under *General Information › Current User*.

### 3. Create an API token

1. In cPanel, open **Security › Manage API Tokens** and click **Create**.
2. Name it after its use (e.g. `mcp-readonly`).
3. Set an **expiry date** (e.g. 3 to 6 months). You will create a new token when it expires.
4. If your cPanel offers to restrict the token to some features, keep only the ones you want the AI to see.
5. Click **Create** and copy the token **now**: cPanel shows it only once.

Treat the token like a password: never paste it into a chat with an AI, never commit it to Git. If it leaks, revoke it on the same page.

### 4. Add the server to your MCP client

The package is not published on npm yet: install it once from GitHub (needs [Git](https://git-scm.com)), then your MCP client starts it with `node`.

```bash
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git
cd cpanel-mcp-fr
npm ci
npm run build
```

Note the full path of `dist/index.js` in that folder (for example `/home/you/cpanel-mcp-fr/dist/index.js`, or `C:/Users/you/cpanel-mcp-fr/dist/index.js` on Windows: in JSON, write `/` or `\\`). To update later: `git pull && npm ci && npm run build` in the same folder, then restart your client. Replace the values below with yours.

**Claude Desktop** — open *Settings › Developer › Edit Config*, or edit the file directly:

| OS | File |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

```json
{
  "mcpServers": {
    "cpanel": {
      "command": "node",
      "args": ["/full/path/to/cpanel-mcp-fr/dist/index.js"],
      "env": {
        "CPANEL_HOST": "yourserver.o2switch.net",
        "CPANEL_USERNAME": "your_cpanel_user",
        "CPANEL_API_TOKEN": "YOUR_TOKEN"
      }
    }
  }
}
```

If the file already contains other servers, add the `"cpanel": {…}` block inside the existing `"mcpServers"` object. Then **quit Claude Desktop completely** (also from the system tray / menu bar) and reopen it: the configuration is only read at startup.

**Claude Code** — one command, available in all your projects:

```bash
claude mcp add cpanel --scope user \
  -e CPANEL_HOST=yourserver.o2switch.net \
  -e CPANEL_USERNAME=your_cpanel_user \
  -e CPANEL_API_TOKEN=YOUR_TOKEN \
  -- node /full/path/to/cpanel-mcp-fr/dist/index.js
```

Check with `claude mcp list`.

**Other assistants** start the server the same way (command `node` with the path of `dist/index.js`, and the three variables); only where the configuration lives changes:

| Client | File or command | Format |
|---|---|---|
| Cursor | `~/.cursor/mcp.json` | same `mcpServers` block as Claude Desktop |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | same `mcpServers` block |
| Gemini CLI | `~/.gemini/settings.json` | same `mcpServers` block |
| LM Studio | *Program › Edit mcp.json* | same `mcpServers` block |
| GitHub Copilot (VS Code) | `.vscode/mcp.json`, or *MCP: Open User Configuration* | `"servers"` key instead of `"mcpServers"`, with `"type": "stdio"` |
| Codex CLI (OpenAI) | `~/.codex/config.toml` | see below |

Codex CLI:

```toml
[mcp_servers.cpanel]
command = "node"
args = ["/full/path/to/cpanel-mcp-fr/dist/index.js"]
env = { CPANEL_HOST = "your-server.example.net", CPANEL_USERNAME = "your_cpanel_user", CPANEL_API_TOKEN = "YOUR_TOKEN" }
```

Assistants that run in a browser (claude.ai, ChatGPT, Copilot Studio, Le Chat…) cannot start a program on your computer: they use [remote mode](#running-on-a-server-remote-mode).

**Windows**: if the client says `node` cannot be found, give its full path as the command, for example `"command": "C:/Program Files/nodejs/node.exe"`.

### 5. (Optional) Add your mailboxes for the email message tools

`email_messages_list`, `email_messages_read` and `email_attachments_get` read mailboxes over IMAP, which needs each mailbox's own password (the cPanel token cannot read emails). Passwords go in a **local settings file**, never in the chat:

| OS | Default location |
|---|---|
| macOS / Linux | `~/.config/cpanel-mcp-fr/config.json` |
| Windows | `%APPDATA%\cpanel-mcp-fr\config.json` |

You can choose another location with the `CPANEL_MCP_CONFIG` environment variable (full path to the file). A complete example is in [`config.example.json`](config.example.json).

```json
{
  "mail": {
    "accounts": [
      { "address": "contact@example.com", "password": "MAILBOX_PASSWORD" }
    ]
  },
  "files": {
    "deny": ["private-folder"]
  }
}
```

- The IMAP server is found automatically through cPanel. If needed, add `"imap_host"` and `"imap_port"` to an account.
- Attachments fetched with `email_attachments_get` are saved in `~/Downloads/cpanel-mcp-fr/<address>/<folder>-<uid>/` (an existing file is never overwritten). Change the folder with `"mail": { "attachments_dir": "…" }` and the maximum size (25 MB by default) with `"max_attachment_bytes"`. File contents are never read or sent to the AI.
- Calendars and contacts use the same mailbox password, on the cPanel calendar server (`https://<cPanel host>:2080`). If yours is elsewhere, add `"dav_host"` and `"dav_port"` to the mailbox in the settings file.
- Results longer than 60,000 characters are cut into pages, read with `output_page_get`. Pages stay in memory (never on disk) for 10 minutes, only for the client that asked. Set the duration with `"pagination": { "ttl_minutes": 5 }` (1 to 60), or turn pagination off with `"pagination": { "enabled": false }`: long results are then simply truncated and the `output_page_get` tool disappears.
- `files.deny` adds path patterns that are never listed or read (same as `CPANEL_FILE_DENY`).
- **Protect the file**: on macOS/Linux run `chmod 600 ~/.config/cpanel-mcp-fr/config.json` (the server warns you otherwise). On Windows, keep it in your user profile.
- A small `state.json` is created next to it to remember the last message returned per mailbox (no message content).
- Restart your MCP client after editing the file.

### 6. Check that it works

Ask your assistant: *"Call capabilities_get on cPanel."* You should see:

- `ok: true` and your main domain under `account`;
- the list of tools with `available` / `unavailable` and the reason;
- `settings_file.found: true` and your mailboxes, if you configured some (passwords are never shown);
- no `warnings`.

Then try a simple question: *"Which of my SSL certificates expire soon?"*

### Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The client shows no `cpanel` tools | JSON syntax error in the config file, or the client was not fully restarted. Check the client's MCP logs. |
| `Missing environment variable(s)` | One of `CPANEL_HOST`, `CPANEL_USERNAME`, `CPANEL_API_TOKEN` is missing in the `env` block. |
| Only `capabilities_get` is available, *token refused* | Token expired, revoked or mistyped, or wrong user name. Create a new token. |
| *Cannot reach host:2083* | Wrong host name, or port 2083 blocked by your network or firewall. Some hosts also restrict API access by IP address. |
| A tool is missing | The feature is disabled for your account: `capabilities_get` gives the reason. |
| *IMAP login refused* | Wrong mailbox password in the settings file. |
| *Folder "Sent" not found* | On cPanel, folders are often named `INBOX.Sent`, `INBOX.Archive`… Try that name. |
| *settings file is readable by other users* | Run `chmod 600` on the settings file. |

## Running on a server (remote mode)

By default the server runs on your computer (local mode, `stdio`). In **remote mode** it runs on a web server (your o2switch hosting, for example) and your AI assistant connects to it over the Internet: Claude, ChatGPT, Copilot, Le Chat, Gemini, or a developer tool (Claude Code, Codex, Cursor, VS Code…). The cPanel token stays on the server and never goes through the AI.

**Who can use it?** Only a client you approved yourself. When connecting, a page asks for the **owner password**, which you choose during setup. Without it no access is granted, even to someone who knows the server's address.

### What protects your cPanel

| Protection | Details |
|---|---|
| HTTPS required | The server refuses to start with an `http://` address (except `localhost`, for tests). |
| OAuth 2.1 + PKCE | The authorization protocol defined by MCP. Claude gets an access token, never your password. |
| Restricted redirect URIs | An assistant can only register if its redirect URI is one you allowed (presets `claude`, `chatgpt`, `copilot`…, see [Using other assistants](#using-other-assistants)). `http://` is never accepted outside your computer, nor `javascript:`, `data:`, `file:`. |
| Issuer identification (RFC 9207) | Every authorization response carries `iss`, so an assistant can check it comes from your server. |
| Fixed access keys (optional) | For software without OAuth: one named key per program, valid 1 to 365 days, stored hashed, revocable on its own. |
| Owner password | Stored as a scrypt hash, never in clear. 5 wrong tries from one IP address = 15-minute lockout; 20 wrong tries in an hour = page locked for everyone for an hour. |
| Short, watched tokens | Access token valid 1 hour, refresh token 30 days, replaced at each use. An old refresh token presented again is treated as theft: the connection is cut — except within 2 minutes while the new tokens were never used (answer lost, e.g. during a restart): new tokens are given and the unreceived ones cancelled. Tokens are stored hashed. |
| IP allow list (optional) | `/mcp` and `/token` only answer Anthropic's servers (`160.79.104.0/21`), so a stolen token is useless elsewhere. |
| Self-protection | The server's folder, its settings file and `nodevenv` are added to the deny list: the `files_*` tools cannot read the cPanel token. |
| Read-only by default | As in local mode, nothing is changed unless writing is turned on. Then each change is approved on a page protected by the owner password (or, if you allow it, simple changes run at once), and goes to the history. |

**The one trap:** only approve the consent page **if you just clicked "Connect" in your assistant yourself**. If someone sends you a link to that page and you type your password, their AI account gets the access. The page says so and shows where the access will be sent: check that it matches your assistant.

### Recommended: install the connector in a separate account (o2switch "Lune")

Installed in the same account as your sites, the connector shares their system user: a flaw in a site would let someone read its cPanel token and connections. And its address would be a subdomain of your customers' domain. A **separate account** is better:

- at o2switch, a **Lune** (an isolated cPanel sub-account, included depending on the plan);
- as address, that account's **free technical domain** (`<user>.odns.fr`, shown in its cPanel), e.g. `mcp.<user>.odns.fr`: no domain name to buy, nothing shared with your sites.

The connector then manages your main account remotely, with an API token of that account. A hacked site can no longer reach its files.

1. **Create the Lune** in the o2switch customer area, then open its cPanel. Turn on two-factor authentication (its user name shows in the technical address).
2. **Create a token in the main account**: main account's cPanel › Security › Manage API Tokens › Create, with an expiry date. Keep it for step 4; paste it nowhere else.
3. **In the Lune's Terminal**:
   ```sh
   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
   bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.<user>.odns.fr --managed-account
   ```
4. The script asks for the **main account**'s server and user, the token's name (to protect it) and the token itself (typed without being shown). It checks it with cPanel before saving it (mode 600), then goes on as usual (certificate, application, owner password, checks).
5. If Let's Encrypt refuses an `odns.fr` subdomain, add a CAA record for that subdomain in the Lune's DNS zone (`0 issue "letsencrypt.org"`), then run the script again.

The **terminal** is not offered in this mode: it would run commands in the Lune, not in the managed account. Access to the main account over SSH will come with terminal sessions.

#### Moving an existing install to a Lune

1. Install in the Lune (steps above) and check that `https://mcp.<user>.odns.fr/` answers.
2. In your assistant, remove the old connector and add `https://mcp.<user>.odns.fr/mcp`.
3. In the main account's cPanel: Manage API Tokens › revoke the **old** token (the old install's, `cpanel-mcp-fr-…`).
4. Still in the main account: Setup Node.js App › delete the `cpanel-mcp-fr` application, then Subdomains › delete the old subdomain, and last, in the File Manager, the folders `~/cpanel-mcp-fr`, `~/.config/cpanel-mcp-fr` and the old subdomain's folder.

### Quick install (one script)

In the cPanel Terminal (hosts with "Setup Node.js App", like o2switch):

```sh
git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.example.com
```

The script shows what it will do and waits for your go-ahead, then: creates the subdomain (folder `~/mcp.example.com`, or `--dir`), asks AutoSSL for a certificate, creates the Node.js application, installs and builds the code, creates a dedicated cPanel API token (1 year) and saves it in the settings file (mode 600) without ever showing it, runs `remote-setup` where **you** type the owner password, restarts the application and checks the address. It deletes nothing and skips what already exists: run it again to update.

- If the host turned AutoSSL off, the script says so: generate the certificate in cPanel (Let's Encrypt SSL), then run it again.
- The token it creates has full access to the account (cPanel cannot limit it); the connector still only reads, and this token is protected (see Protection of the connector itself).

- At the end, the script checks that the address answers and that an assistant can register (POST request). If something is wrong, it explains what to do and stops: fix it, then run it again.

### Problems met on shared hosting (o2switch)

Seen during a real installation; the script avoids or reports them since version 0.24.4.

| Symptom | Cause | Fix |
|---|---|---|
| `install-cpanel.sh: line …: /dev/fd/62: No such file or directory` | The cPanel Terminal runs in CageFS, without `/dev/fd`. | Fixed in 0.24.1: `git -C ~/cpanel-mcp-fr pull`, then run the script again. |
| Let's Encrypt: `acme: error code 403 … Invalid response from http://…/.well-known/acme-challenge/…` | The subdomain folder (700) or its Passenger `.htaccess` (600) cannot be read by the web server. | Fixed in 0.24.3; on an older install: `chmod 755 ~/mcp.example.com` and `chmod 644 ~/mcp.example.com/.htaccess`, then "Generate" again in Let's Encrypt SSL. |
| `curl -sI http://mcp.example.com/` answers `403 Forbidden` | Same cause: rights of the folder or of the `.htaccess`. | Same `chmod` commands. |
| Claude: "Couldn't register with the sign-in service" | The host's web firewall (ModSecurity; at o2switch, header `server: o2switch-PowerBoost-v3`) blocks every POST request: `406 Not Acceptable` answer in HTML. | cPanel › ModSecurity: turn it off **for the connector's subdomain only**. Test: `curl -s -i -X POST https://mcp.example.com/register -H 'Content-Type: application/json' -d '{"client_name":"test"}' \| head -3` must answer `400` in `application/json`. No ModSecurity tool? Ask your host to allow JSON POST requests to that subdomain (`/register`, `/authorize`, `/token`, `/revoke`, `/mcp`). |
| The script reports no certificate | AutoSSL turned off by the host. | cPanel › Let's Encrypt SSL › "Generate" for the subdomain, then run the script again. |

The firewall adds little for this subdomain: the connector enforces HTTPS, OAuth with the owner password, attempt limits and short-lived tokens. Keep it on for your other sites.

### Installing on o2switch, step by step

1. **Create a subdomain** for the server, e.g. `mcp.example.com` (cPanel › Subdomains), with its own folder, then install a certificate for it (Let's Encrypt).
2. **Copy the code** in the cPanel Terminal:
   ```sh
   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
   ```
3. **Create the Node.js application** (cPanel › Setup Node.js App › Create application):
   - Node.js version: 20 or newer
   - Application root: `cpanel-mcp-fr`
   - Application URL: `mcp.example.com`
   - Application startup file: `app.cjs`

   Do **not** add environment variables holding secrets: they are shown on that page.
4. **Install and build**: at the top of the application page, copy the "Enter to the virtual environment" command, paste it in the Terminal, then:
   ```sh
   cd ~/cpanel-mcp-fr && npm ci && npm run build
   ```
5. **Create a dedicated API token** (Security › Manage API Tokens), e.g. `mcp-server`, with an expiry date.
6. **Set up remote mode** in the Terminal (still in the virtual environment):
   ```sh
   node dist/index.js remote-setup
   ```
   It asks for the public address (`https://mcp.example.com`), the owner password (12 characters minimum, typed without being shown, not used anywhere else), which assistants are allowed (e.g. `claude,chatgpt,copilot,loopback`) and, if only Claude is chosen, whether to restrict calls to Anthropic's addresses.
7. **Add the cPanel connection** to the settings file `~/.config/cpanel-mcp-fr/config.json` (mode 600), next to the `remote` section written by the command:
   ```json
   "cpanel": {
     "host": "your-server.example.net",
     "username": "your_user",
     "api_token": "THE_TOKEN"
   }
   ```
8. **Check rights and the firewall**: `chmod 755 ~/mcp.example.com` and `chmod 644 ~/mcp.example.com/.htaccess` (the web server must read them); in cPanel › ModSecurity, turn it off for this subdomain only (otherwise assistants cannot register, see Problems met).
9. **Restart** the application (Setup Node.js App › Restart). `https://mcp.example.com/` should show one line of text.
10. **Add the connector in your assistant** with the address `https://mcp.example.com/mcp` (see the table below). The consent page opens: check that the redirect matches your assistant, type the owner password and click "Autoriser" (allow).

### Using other assistants

Address to give every assistant: `https://mcp.example.com/mcp`.

| Assistant | Where to add the connector | Preset to allow | Note |
|---|---|---|---|
| Claude (web, desktop, mobile) | Settings › Connectors › Add custom connector | `claude` | Automatic registration. |
| Claude Code | `claude mcp add --transport http cpanel https://mcp.example.com/mcp` | `loopback` | Redirects to a local port. |
| ChatGPT | Settings › Apps / Connectors (developer mode) › Create | `chatgpt` | Stable or per-connector redirect: both are covered. |
| Codex (OpenAI) | `~/.codex/config.toml`, server `url = "…/mcp"` | `loopback` | |
| GitHub Copilot (VS Code) | `.vscode/mcp.json`: `"type": "http"`, `"url": "…/mcp"` | `copilot` or `vscode`, + `loopback` | |
| Copilot Studio | Agent › Tools › Add a tool › New MCP, OAuth 2.0 | `copilot` | "Dynamic discovery": automatic. "Manual": create a client with `remote-client-create` (below). |
| Mistral Le Chat | Intelligence › Connectors › Add connector › Custom MCP connector | `mistral` (probable) | Redirect not verified yet: if registration is refused, the log shows it; allow it with `remote-allow`. |
| Gemini CLI | `~/.gemini/settings.json`, server `"httpUrl": "…/mcp"` | `loopback` | |
| Gemini Enterprise | per Google's console | `gemini` (probable) | Same note as Le Chat. |
| Cursor | `~/.cursor/mcp.json`, server `"url": "…/mcp"` | `cursor` + `loopback` | |
| Any other MCP-compatible AI | per tool | its redirect URI, or `all` | See below. |

**An AI that is not in the list:**

- **It registers itself (OAuth).** Try to connect it. If it is refused, the application log shows `registration refused: redirect URI not allowed (…)` with its exact redirect URI. Allow it: `node dist/index.js remote-allow <address>`. If the address changes per connector, allow a prefix ending with `/*`.
- **It asks for a client ID and secret.** Copy the redirect URI it shows, then:
  ```sh
  node dist/index.js remote-client-create copilot-studio https://global.consent.azure-apim.net/redirect/xxxx
  ```
  The command shows the client ID, secret, authorization URL and token URL once. Your password is still asked at every connection.
- **It knows no OAuth, only a key** (scripts, LM Studio, n8n, Open WebUI…):
  ```sh
  node dist/index.js remote-key-create lm-studio --days 90
  ```
  The key is shown once, in the Terminal. Put it in the software, sent as `Authorization: Bearer <key>` or `X-API-Key: <key>`. Never paste it into a chat with an AI.
- **The `all` preset** accepts any `https://`, local or app (`cursor://…`) redirect URI. It is the simplest, but then only your password stops a stranger's assistant: read the address shown on the consent page carefully.

### Managing connections

In the Terminal, in the application folder:

| Command | Effect |
|---|---|
| `node dist/index.js remote-status` | Lists approved connections (client, approval date, last use). |
| `node dist/index.js remote-revoke` | Cuts every connection and deletes every key and manual client, right away, no restart needed. |
| `node dist/index.js remote-setup` | Changes the address, password or allowed assistants. Restart the application afterwards. |
| `node dist/index.js remote-allow <preset or address>` | Allows one more assistant. Restart the application afterwards. |
| `node dist/index.js remote-key-create <name> [--days N]` | Creates a fixed access key (shown once). |
| `node dist/index.js remote-key-revoke <name>` | Deletes a key, right away. |
| `node dist/index.js remote-client-create <name> <redirect URI>` | Creates an OAuth client by hand (ID and secret shown once). |

Events (approval given or refused, wrong password, token refused, IP refused) are written to the application log, never with a token.

### Remote settings (`remote` section)

| Key | Default | Description |
|---|---|---|
| `public_url` | — | Public address, `https://`, no path. The MCP endpoint is `<public_url>/mcp`. |
| `owner_password_hash` | — | Written by `remote-setup`. Do not edit by hand. |
| `allowed_redirects` | `["claude"]` | Allowed assistants: presets (`claude`, `chatgpt`, `copilot`, `vscode`, `cursor`, `mistral`, `gemini`, `loopback`, `all`), exact addresses, or prefixes ending with `*`. |
| `allowed_ips` | `[]` | IPv4 ranges (CIDR) allowed on `/mcp`, `/token` and `/register`. The consent page stays open to your browser. |
| `access_token_seconds` | `3600` | Access token lifetime. |
| `refresh_token_seconds` | `2592000` | Refresh token lifetime (30 days). |
| `trust_proxy` | `1` | Number of reverse proxies in front of the app (Apache + Passenger = 1). Used to get the real IP address. |
| `port`, `listen_host` | `3000`, `127.0.0.1` | Outside Passenger only. |
| `state_file` | `remote-state.json` next to the settings file | Clients and token hashes. |

### Remote mode troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The assistant cannot reach the server ("Couldn't reach the MCP server"…) | Application stopped, wrong address, or no certificate. Open `https://your-subdomain/` in a browser. |
| The consent page says "Demande expirée" (expired) | More than 10 minutes between opening and submitting, or the app restarted meanwhile. Start again from Claude. |
| Log: `refused … from 127.0.0.1 (not in allowed_ips)` | The proxy does not pass the real address. Check `trust_proxy`, or empty `allowed_ips`. |
| Log: `registration refused: redirect URI not allowed (…)` | This assistant's redirect URI is not allowed. If it is yours: `remote-allow <address>`, then restart. |
| The assistant says the issuer (`iss`) does not match | `public_url` differs from the server's real address (e.g. `www.` added or missing). |

## Tool profiles (saving tokens)

The list of tools is sent to the AI at the start of every conversation. With every tool, it weighs about 15,000 tokens. To expose only what is useful, pick one or more profiles, or single branches, with `CPANEL_TOOLSETS` (or `"toolsets": [...]` in the settings file):

| Profile | Branches | Tools | Approximate size |
|---|---|---|---|
| *(none)* | everything | 106 | 15,000 tokens |
| `mail` | email, calendars, contacts | 30 | 4,600 tokens |
| `web` | domains, ssl, files, php, apache, errorpage, http, website, wordpress, nodejs, git | 44 | 6,400 tokens |
| `ops` | diagnostics, monitoring, logs, errorlog, stats, backups, cron | 28 | 3,700 tokens |
| `security` | security, audit, ssl, ftp, ssh | 23 | 2,800 tokens |
| `database` | mysql | 10 | 1,200 tokens |

Profiles combine (`CPANEL_TOOLSETS=mail,ops`) and a single branch can be named (`CPANEL_TOOLSETS=dns,files`). `capabilities_get`, `account_overview_get`, `api_search`, `output_page_get` and the `account` branch are always available; `capabilities_get` lists the tools left out by the profile. Different assistants can get different profiles: e.g. `mail` for the everyday assistant, everything for a maintenance session.

### Permission requests

When a profile hides tools, the AI can ask for more with `permissions_request`. Your client shows you a confirmation window with the branches asked for and the AI's reason (shown as unverified). You choose how long: until the end of the session (default), 15 minutes to 24 hours, or **always** if you tick the box, which saves the branch in the settings file (`"granted": { "toolsets": [...] }`). A refusal unlocks nothing; after 3 refusals in 10 minutes, the AI can no longer ask for 10 minutes. `permissions_list` shows what is granted and `permissions_revoke` removes it, without confirmation since access shrinks.

- Only the user can accept: there is no parameter the AI could fill in to approve. A client that cannot show confirmation windows gets a refusal.
- Turn requests off with `"permission_requests": false` in the settings file: `permissions_request` disappears, `permissions_list` and `permissions_revoke` stay.
- Not offered without a profile (nothing to unlock), nor in remote mode for now.
- Write tools (v2) will use the same request; each sensitive action will still keep its own confirmation.

### Write tools (v2, off by default)

Tools that change the account are only offered with `"write": { "enabled": true }` in the settings file (or `CPANEL_MODE=write`, or the box in the management panel). Even then, **you approve every action**, never a parameter the AI fills in:

- **local mode**: your client's confirmation window, with what changes (before / after) and how to undo it; a client that cannot show it gets a refusal;
- **remote mode**: the same page as for the terminal, protected by the owner password; the AI calls again with the approval id, and **the values shown on the page** are the ones applied, not others.

An action touching the connector itself says so in the same confirmation (and stays refused with `connector_protection.ask = false`). Every action — asked, approved, refused, done or failed — is written to `history.log` (mode 600, no password or token); `history_changes_list` shows it.

**Reason and history.** Every change needs a `reason` given by the AI (one sentence). The history (`history_changes_list`, and the panel's **Historique** page) keeps the date and time, the connection, the action, the target, the reason and the outcome — never a password or token; long texts (file contents) are shortened.

**Simple changes without asking (opt-in).** In Settings › Règles, or in one assistant's workspace, "Modifications simples" can be set to *without asking, unless they touch the connector or open access*. Then the level-1 tools (files, cron address) run at once and go to the history. Still asked every time: anything touching the connector, actions that open access (permissions given to the group or others, file list shown to visitors), the terminal, and every tool of the next levels (passwords, DNS, deletions…). The guards stay (working folder, blocked paths, never overwrite, no world-writable permissions). Risk: a trapped text read by the AI could make it change files of its working folder — prefer a narrow working folder.

First tool: `cron_email_set`. Since 0.33.0, the Apache tools of level 1 too (`apache_handlers_*`, `apache_mime_*`): user entries only, system ones refused. Since 0.31.0, the file tools of level 1: `files_folder_create`, `files_create`, `files_rename`, `files_trash_restore`, `files_indexes_set`, `files_permissions_set` — paths start from the assistant's working folder, nothing is ever overwritten, world-writable permissions are refused. The others come in small groups, in the order of the planning document.

Common base for the next tools (0.28.0):

- **`diagnostics_impact_get`**: shows what a write action would do (before / after, connector touched or not, how it would be approved, how to undo it, last time it was done) **without changing anything**. Use it before asking for an action.
- **Generated passwords** (mailboxes, FTP, MySQL… in the next versions): made on the machine that runs the connector, saved in the settings file under `generated_secrets` (mode 600), never returned to the AI. Every answer, error and history line goes through a filter that replaces them with `[masked]`; the terminal hides them too.
- **Safe write of the settings file**: result checked, previous version kept as `config.json.bak`, new one written to a temporary file then renamed: a crash never leaves half a file, and a broken file is never overwritten.
- **Outbox**: the only folder files may be taken from to be sent to the account (import, attachment, SSL key). Default: `outbox` next to the settings file; change it with `"outbox": { "path": "…", "max_mb": 50 }`. Tools take a **name inside it**, never a free path: absolute path, `..`, link leading out, folder or file too large are refused, and the content never goes through the AI. In remote mode the folder is on the server: put files there with the file manager or FTP. `outbox_files_list` shows what is waiting.

### Workspace of each assistant: working folder, rights and rules

Each assistant connected to the connector (and each fixed key) can have **its own settings**, in the panel (Connections › Settings) or in the settings file under `"connections": { "<client id>": { … } }`. A missing value takes the general setting.

- **Settings**: name shown, pagination, longest time of a terminal command.
- **Rights**: a switch for the write right and one for the terminal, then a switch per branch of tools and per sub-branch (`email`, `email/accounts`…), grouped by category. Tools that cannot be offered are greyed with the reason: write right off, branch off, mailbox not configured (IMAP, calendars, contacts), add-on API missing on the server, feature absent from the account. Branches turned off in the general settings (`"branches_off"`) are locked for every assistant; an assistant's own ones go in `connections.<id>.branches_off`. Only what differs from the general settings is saved for an assistant. Tools never offered can still be listed one by one. Every action and every command still needs your approval. "Commands without risk" approved once now count for that connection only.
- **Working folder** (part of the workspace, with the rights and rules): the folder where the assistant may **see and change** files, chosen under the fixed root `/home/<user>/` with folder suggestions (general setting `"workspace"`, or one per connection). Relative paths start there; every cPanel call naming a file or folder (file tools, folder privacy and indexes, backups) is refused outside it, whatever the tool; write actions outside it are refused before asking; the terminal runs there and asks **every time** for a command that may leave it (`..`, `~`, absolute path, `cd`, variables), never covered by a duration. A wrong value never widens access: nothing is reachable until it is fixed. Account-wide tools (domains, DNS, mail…) follow the rights, not the workspace. The terminal guard is not a sandbox: a script run from the workspace can still go elsewhere, hence the approval of each command.
- **`workspace_info_get`**: the assistant reads the **absolute path** of its workspace, its path from the home folder and its rights.

```json
"workspace": "public_html",
"connections": {
  "<client id shown in the panel>": { "label": "Claude (shop)", "workspace": "public_html/shop", "toolsets": ["web"], "write": true, "terminal": false }
}
```

### Sign-in on the connector's pages

The assistants' consent page, the approval pages (terminal, writes) and the management panel all ask for two fields: **User** and **Password**. The user is by default the connector's address (e.g. `mcp.example.com`); change it in the panel (Settings › Access) or with `"remote": { "owner_username": "…" }`. The password is the owner's, chosen with `remote-setup` — never the hosting one. A wrong user counts as a wrong password for the lockout after several attempts. Both fields are recognised by password managers.

The pages use a sober look (dark navy side bar, cream background, orange buttons), with no logo or product name, and remind at the bottom never to type the hosting password there.

### Management panel

In remote mode, the connector has a panel at `https://mcp.example.com/admin`. **Nothing is visible without the owner password**: without a session, every page only shows the password request (same attempt limits as the consent page). The session ends after 30 minutes without use (cookie `HttpOnly`, `Secure`, `SameSite=Lax`: the panel also opens from a link; forms keep their token), every form carries an anti-forgery token, and the page has no script.

- **Settings**: allowed assistants, IP addresses, token durations, tool profiles, pagination, terminal (on/off, time limit, output size), connector protection. Values are checked, the file is saved with mode 600, then the connector restarts. The cPanel token and the owner password are neither shown nor changeable here (`remote-setup` command).
- **Connections**: connected assistants and fixed keys, with their last use; revoke one or all; terminal permissions.
- **Update** (install made with `git clone`): "Check" shows the repository's new changes and the lines added to the CHANGELOG. "Install" puts in place **exactly the version shown** (fast-forward only), installs dependencies, builds and restarts; if the build fails, the previous version is put back. Refused if files of the connector were changed by hand.
- **You** click: a connected AI cannot open this panel or start an update. Read the changes before installing.
- Turn the panel off: `"admin_panel": false` in the settings file.

### Terminal (v2, off by default)

In remote mode, the connector can run commands on the server, with **your account's rights**. A command can therefore do anything, including read the connector's token: your approvals are the protection.

To turn it on, add to the settings file, then restart the application:

```json
"terminal": { "enabled": true, "timeout_seconds": 60, "max_output_kb": 64 }
```

**How you approve.** When approval is needed, the assistant gives you a link to a page of your connector (`https://mcp.example.com/approve/…`). It shows the exact command, the folder, the reason given by the AI (unverified); you confirm with the owner password. The assistant then calls again with the approval id: the command shown is the one run, not another. This works with every assistant, even without confirmation windows.

| Command | What is asked |
|---|---|
| Read without risk (`ls`, `cat`, `du`, `grep`, `find` without `-delete`/`-exec`, `git status`/`log`/`diff`, `php`/`node` versions…) with no shell operator, no sensitive path and nothing outside the account | The **first time** only; then nothing |
| Any other command | For this command, **or** for a duration you choose (15 min, 1 h, 4 h, 24 h) during which that assistant's other commands run without asking |
| A command touching the connector (its folder, its settings, or walking a folder that contains them, like `rm -rf ~`) | **Every time**, for that command only, whatever durations were granted |

- **Secrets masked**: the cPanel token, mailbox passwords and the owner password hash are replaced by `[masked]` in what goes back to the AI, as is anything that looks like a cPanel token.
- **Minimal environment**: the command only gets `HOME`, `USER`, `PATH` and `LANG`; time limit and capped output.
- **Log**: every approval, refusal and command (without its output) is written to `terminal.log`, next to the connections file; `terminal_history_list` shows it.
- **Withdraw everything**: `terminal_permissions_revoke` ends the durations and the "without risk" approval.
- **Limit to know**: the classification reads the command's text. A command can hide what it does (script, variables, encoded code): it is then classed as risky, but **always read the command** before approving, above all during an open duration.
- **Same trap as the consent page**: only approve a request if you just asked your assistant for that action.

### Protection of the connector itself

When the connector runs on the cPanel account it manages (remote mode), the AI must not be able to break it or weaken it through cPanel. What belongs to it is found by itself: the folder it runs from, the settings and connections folders, its domain (from `public_url`) and that domain's document root (Passenger `.htaccess`). `connector_protection_get` shows the list.

- Its files are never listed or read: they hold the API token and the connections.
- Any write action (v2) that touches them is refused unless you allow it in your client's confirmation window, **for that action only**: no duration, no "always", and a permission granted with `permissions_request` does not cover it. This covers files in its folders, deleting or moving a parent folder, its domain's SSL certificate, DNS records, redirects, document root, PHP or ModSecurity settings, the DNS zone or deletion of a parent domain, its API token, its Node.js app and cron jobs that run in its folder.
- Declare more, or the connector's place if it is not found by itself, in the settings file:

```json
"connector_protection": {
  "paths": ["mcp-app"],
  "domains": ["mcp.example.com"],
  "token_names": ["mcp-connector"],
  "ask": true
}
```

`"ask": false` refuses such changes in all cases, without asking. Declared folders are also never readable.

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `CPANEL_HOST` | yes | — | cPanel server host name (port optional, e.g. `host:2083`) |
| `CPANEL_USERNAME` | yes | — | cPanel account user name |
| `CPANEL_API_TOKEN` | yes | — | API token |
| `CPANEL_PORT` | no | `2083` | cPanel HTTPS port |
| `CPANEL_TIMEOUT_MS` | no | `15000` | Timeout per API call |
| `CPANEL_MCP_CONFIG` | no | see above | Path of the local settings file |
| `CPANEL_FILE_DENY` | no | — | Extra comma-separated patterns never listed or read (case-insensitive substring of the path) |
| `CPANEL_MAX_FILE_BYTES` | no | `200000` | Maximum size of a file read |
| `CPANEL_DISABLED_TOOLS` | no | — | Comma-separated tool names to hide |
| `CPANEL_TOOLSETS` | no | everything | Profiles or branches to expose, comma-separated (see Tool profiles) |
| `CPANEL_SKIP_DETECTION` | no | — | `1` to expose every tool without probing |

Built-in deny patterns: `.env`, `secret`, `.ssh`, `.gnupg`, `.my.cnf`, `.htpasswd`, `.cpanel`, `wp-config.php`, `id_rsa`, `.pem`, `.key`.

## How detection works

1. `DomainInfo::list_domains` validates the token and gives the main domain.
2. Each tool runs a cheap read call ("probe"). If cPanel answers that the feature, module or function is not available, the tool is hidden. Other errors do not hide a tool. Email message tools appear only when at least one mailbox is configured in the settings file.
3. If the token is refused, only `capabilities_get` is exposed and explains why. If the server cannot be reached, every tool is exposed and each call reports the problem.

Detection runs once at startup: restart the server after changing features, the token or the settings file.

## Security notes

- **HTTP checks** (`http_*`, `security_headers_get`, `ssl_tls_get`, `diagnostics_site_get`, `diagnostics_performance_get`, `website_snapshot_*`): the server only contacts the account's own domains (and their `www.`), over http/https on ports 80/443, never an IP address; every address is checked **at connection time** and private, loopback, link-local (cloud metadata), carrier-grade NAT and reserved ranges are refused, so a manipulated assistant cannot use the server to reach internal machines (SSRF, DNS rebinding). Redirects are re-checked at each hop (5 at most) and a redirect leaving the account is not followed. 10 s timeout, 512 KB read, limited number of requests per call; cookie values are hidden and nothing is sent but a plain request.
- **Access logs** (`logs_access_analyze`): visitors' IP addresses are personal data (GDPR). They are anonymised (last part removed) before anything reaches the AI, query strings are dropped by default, and raw lines are never returned.
- Email content is untrusted: a message may contain text written to manipulate an AI. Tool results say so; review what the assistant proposes before acting on it.
- Mailboxes are opened with IMAP `EXAMINE` (read-only): no flag changes, no moves, no deletions.
- Use a dedicated token with an expiry date, and revoke it when you stop using the server.
- In remote mode, see [What protects your cPanel](#what-protects-your-cpanel).

## Host notes

- **o2switch**: API tokens are available (Security › Manage API Tokens). Some features are customised (e.g. no AutoSSL button; Let's Encrypt is provided by o2switch's own tool); detection handles what is missing. Seen on a real account:
  - 92 of 105 probed tools available; `ssl_autossl_problems_get` missing (no AutoSSL feature), `calendars_delegates_list` missing (CCS module not installed), `logs_access_analyze` missing (the `~/access-logs` link leaves the account, the API does not follow it);
  - the mail, calendar and contacts tools only appear once a mailbox is added to the settings file;
  - in remote mode: the web firewall (ModSecurity) must be turned off for the connector's subdomain, see Problems met.

Tested your host? Open an issue or a pull request to add a note.

## Development

```bash
npm install
npm test      # builds, then runs tests against a fake cPanel and a fake IMAP server (no network)
```

## Roadmap

### v2 — write operations, opt-in

Tools marked `[v2]` in the tree above will only be exposed if you enable them (e.g. `CPANEL_MODE=write`). Deletions and sending will require explicit confirmation, and generated passwords will stay on your machine.

For email, sending always goes through a draft: it is created, edited one element at a time (sender, recipients, subject, text, signature, attachments), reviewed with `email_drafts_get`, then sent with `email_drafts_send` and `confirm`. The draft stays visible in webmail. Attachments added from the computer can only come from a dedicated outbox folder (`outbox.path`), never from a free path: the AI cannot attach any file of your machine.

For SSH, the terminal and cron jobs, every sensitive action (allowing an IP or a key, deleting a key, running a command, sending input to the terminal, creating or changing a scheduled task) will be confirmed by you in your MCP client, through MCP's confirmation request (*elicitation*): the server shows the exact action and waits for your answer. It is not a `confirm` parameter the AI could fill in itself. If your client cannot show that request, these tools refuse to act. Private keys stay on your computer and are never read by the AI.

For DNS, every change will go through `DNS::mass_edit_zone` with the zone's current serial number: if the zone changed between reading and writing, cPanel refuses, so no other change is overwritten. Results will show the record before and after.

In remote mode, approvals go through a page of the connector protected by the owner password (the AI calls again with the approval id); this is how the write tools and the terminal already work there.

Other ideas: create subdomains, databases, MySQL users and certificates; host profiles (o2switch first).

## License

MIT — unofficial project, in no way affiliated with or endorsed by cPanel, L.L.C. or o2switch. cPanel® is a registered trademark of cPanel, L.L.C. The o2switch name belongs to its owner. These names are used only to indicate compatibility. The "MCP" logo in `assets/logo/` belongs to the project's author.
