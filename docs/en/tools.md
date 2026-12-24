[← Back to the README](../../README.md) · [🇫🇷 Lire en français](../fr/tools.md)

# Tools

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
│   │   ├── domains_subdomains_create ... [v2] name*, parent_domain*, document_root*: creates a subdomain; the document root is always the one given, never cPanel's suggestion; private folders refused; an existing folder that is not public yet is always asked; no SSL certificate created. Done (0.37.0)
│   │   └── domains_subdomains_delete ... [v2] subdomain, confirm: deletes a subdomain (its folder is kept)
│   ├── redirects
│   │   ├── domains_redirects_list ... redirects: source domain and path, destination, permanent (301) or temporary (302), www handling
│   │   ├── domains_redirects_set .... [v2] domain*, path, to*, type, www, wildcard: creates a redirect (302 by default, or 301), or replaces the one of the same path; endless loops refused; a destination outside the account, the home page and the whole site are always asked. Done (0.37.0)
│   │   └── domains_redirects_delete ... [v2] domain*, path: deletes a redirect; undo gives it back. Done (0.37.0)
│   ├── shared_roots              (multi-domain: cPanel has no tool or API for it, the server does it)
│   │   ├── domains_shared_roots_list ... groups of domains pointing to the same folder (computed from each domain's document root)
│   │   ├── domains_shared_roots_create ... [v2] domains, document_root, confirm: points several domains or subdomains to the same folder: creates missing ones, changes the others; shows the changes first
│   │   └── domains_shared_roots_remove ... [v2] domain, document_root, confirm: takes a domain out of a group by giving it its own folder
│   ├── aliases
│   │   ├── domains_aliases_create ... [v2] domain*: adds an alias (parked) domain showing the site of the main domain (it must point to the server). Done (0.37.0)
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
│       └── ftp_sessions_kill ........ [v2] login*: closes the open FTP sessions of one login, or of all (login = all); nothing is deleted, the client can connect again. Done (0.38.0)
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
│   │   ├── ssh_keys_deauthorize ..... [v2] name*: removes a key's authorisation; the key file is kept, open sessions are not cut. Always approved by the user; authorising it again is done in cPanel. Done (0.38.0)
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
│   ├── git_repositories_modify ...... [v2] repository*, name, branch: changes the display name or the branch; switching the branch updates the files from the remote, and is always asked when the folder is (or holds) a website. Done (0.39.0)
│   ├── git_repositories_pull ........ [v2] repository*: updates a cloned repository from its remote (current branch); always asked when the folder is (or holds) a website; no way back to the previous commit offered. Done (0.39.0)
│   ├── git_repositories_delete ...... [v2] repository, confirm: stops managing the repository in cPanel (files are kept)
│   └── deployments
│       ├── git_deployments_list ..... repository: deployment history: queued, started, succeeded or failed, commit and message
│       ├── git_deployments_run ...... [v2] repository*: runs the commands of .cpanel.yml, shown in the approval; always approved by the user; runs in the background, follow it with git_deployments_list. Done (0.39.0)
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
│   │   ├── email_forwarders_create ... [v2] address*, to*: forwards an address of the account to another one; a destination outside the account is always asked. Done (0.34.0)
│   │   └── email_forwarders_delete ... [v2] address*, to*: deletes a forwarder; undo given. Done (0.34.0)
│   ├── autoresponders
│   │   ├── email_autoresponders_list ... domain: auto-responders of a domain: address, subject
│   │   ├── email_autoresponders_get ... address: sender name, subject, text, HTML or not, interval, start and stop dates
│   │   ├── email_autoresponders_set ... [v2] address*, subject*, body*, from_name, html, interval_hours, start, stop: creates or replaces an auto-responder; dates not given are kept from the reply replaced, stop = never removes the end date; interval 0 (replies to every message) is always asked. Done (0.34.0)
│   │   └── email_autoresponders_delete ... [v2] address*: deletes an auto-responder; its settings and text are returned to undo. Done (0.34.0)
│   ├── lists                     (Mailman; members are managed in Mailman)
│   │   ├── email_lists_list ......... domain: mailing lists: name, domain, public or private, disk usage
│   │   ├── email_lists_create ....... [v2] name, domain, private: creates a list; admin password generated locally, saved in the settings file
│   │   ├── email_lists_modify ....... [v2] list*, access* (private, public): makes a list private or public (directory, archives, subscriptions); making it public is always asked. Done (0.36.0)
│   │   └── email_lists_delete ....... [v2] list, confirm: deletes a list and its archives
│   ├── filters
│   │   ├── email_filters_list ....... address: filters of a mailbox or of the account: name, enabled, rules and actions
│   │   ├── email_filters_get ........ filter_name, address: rules and actions of one filter
│   │   ├── email_filters_set ........ [v2] filter_name*, address, rules*, actions*, enabled: creates or replaces a filter of a mailbox (or of the whole account without address): rules (field, match, value, join) and actions (move, forward, reject, discard, stop); discarding, and forwarding outside the account, are always asked; never a pipe to a program. Done (0.36.0)
│   │   └── email_filters_delete ..... [v2] filter_name*, address: deletes a filter; its rules and actions are returned to undo. Done (0.36.0)
│   ├── spam
│   │   ├── email_spam_get ........... spam protection: enabled, score threshold, spam box, auto-delete and its score
│   │   └── email_spam_set ........... [v2] enabled, score_threshold, spam_box, auto_delete, auto_delete_score: changes the spam protection settings; turning protection off, turning automatic deletion on or lowering its score are always asked. Done (0.34.0)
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
│   │   └── email_default_set ........ [v2] domain*, action* (fail, blackhole, forward), target, message: changes that behaviour (refuse with a message, drop silently, forward to an address); dropping, and forwarding outside the account, are always asked. Done (0.34.0)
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
│   ├── logs_settings_set ............ [v2] archive_logs, prune_archive, retention_days: changes those settings (retention: 0 = forever, -1 = host default); turning on the deletion of archives, or keeping logs for less time, is always asked. Done (0.38.0)
│   ├── logs_phperrors_list .......... domain: PHP error_log files of a website, with size and date (read them with files_read)
│   └── logs_access_analyze .......... domain, max_lines, keep_query: status codes, top pages, errors, robots and browsers, traffic per hour, attacks (wp-login, xmlrpc, .env/.git probes, SQL injection). IPs anonymised, query strings dropped by default (GDPR); raw lines never returned
├── nodejs                        (Passenger applications (« Setup Node.js App »); to check: o2switch's CloudLinux selector may not list them)
│   ├── nodejs_apps_list ............. applications: name, folder, domain and address, mode, state; environment variables by name only (never the values)
│   ├── nodejs_apps_restart .......... [v2] app*: restarts an application at its next request (tmp/restart.txt); a name, or a folder of the workspace, so CloudLinux « Setup Node.js App » applications work too. Done (0.39.0)
│   ├── nodejs_apps_enable ........... [v2] name*, enabled*: turns an application of the Application Manager on or off (not the CloudLinux ones); turning one off is always asked. Done (0.39.0)
│   ├── nodejs_apps_modify ........... [v2] name, domain, base_uri, mode, env_name: changes domain, address, mode or an environment variable (secret values read from the settings file, never given by the AI)
│   ├── nodejs_apps_deps_install ..... [v2] name*, type (npm, pip, gem): installs the dependencies of an Application Manager application, in the background; always approved by the user, since install scripts run on the account. Done (0.39.0)
│   └── nodejs_apps_versions_list .... [idea] available Node.js and Python versions (to check: o2switch's CloudLinux selector)
├── security
│   ├── security_lastlogin_get ....... IP address of the last cPanel login (an unknown address is a warning sign)
│   ├── ipblocker
│   │   ├── security_ipblocker_list ... blocked addresses and ranges: entry, first and last address
│   │   ├── security_ipblocker_add ... [v2] ip*: blocks an address, a range or a network (CIDR), IPv4 or IPv6; refuses the address of the last cPanel login, loopback and blocks larger than a /16 (IPv4) or /32 (IPv6); more than 256 addresses are always asked. Done (0.38.0)
│   │   └── security_ipblocker_remove ... [v2] ip*: unblocks an entry, as security_ipblocker_list shows it. Done (0.38.0)
│   ├── privacy
│   │   ├── security_privacy_list .... dir: sub-folders and their protection
│   │   ├── security_privacy_get ..... dir: protection of a folder: name shown, allowed users (never their passwords)
│   │   ├── security_privacy_set ..... [v2] dir*, enabled*, name: turns a folder's password protection on or off; users are managed in cPanel for now; removing a protection is always asked. Done (0.38.0)
│   │   ├── security_privacy_users_add ... [v2] dir, user: adds a user; password generated locally, saved in the settings file, never shown
│   │   └── security_privacy_users_delete ... [v2] dir, user: removes a user
│   ├── hotlink
│   │   ├── security_hotlink_get ..... on or off, allowed sites, protected extensions, redirect
│   │   └── security_hotlink_set ..... [v2] enabled*, allowed_sites, extensions, redirect_url, allow_direct: turns on, sets or removes the protection; the account's own domains always stay allowed. Done (0.38.0)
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
    ├── admin_update_check ........... [v2] checks the git repository for updates (every day, when the update page is opened, or with the button): new changes and lines added to the CHANGELOG, files changed by hand. Done (0.26.0)
    ├── admin_update_apply ........... [v2] installs exactly the version shown (fast-forward only), installs dependencies, builds and restarts; if the build fails, puts the previous version back. Started by the owner, or automatically if the owner turned it on (0.35.0), never by the AI. Done (0.26.0)
    └── admin_connector_restart ...... [v2] restarts the connector (Passenger: tmp/restart.txt). Done (0.26.0)
```

| Tool | cPanel API / protocol |
|---|---|
| `account_info_get` | `Variables`, `Quota`, `ResourceUsage` |
| `domains_list`, `domains_get`, `domains_shared_roots_list` | `DomainInfo`, `SubDomain`, `SSL`, `Mime` |
| `domains_redirects_list` | `Mime::list_redirects` |
| `domains_redirects_set`, `domains_redirects_delete` | `Mime::add_redirect`, `Mime::delete_redirect` |
| `domains_subdomains_create` | `SubDomain::addsubdomain` |
| `domains_aliases_create` | `Park::park` (UAPI, else API 2) |
| `api_search` | public documentation index (api.docs.cpanel.net) |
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
| `security_privacy_set` | `DirectoryPrivacy::configure_directory_protection` |
| `security_ipblocker_list` | `DenyIp::listdenyips` (UAPI, else API 2) |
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
| `email_folders_list` | IMAP `LIST` / `STATUS` (mailbox password from the settings file) |
| `files_trash_list` | `Fileman::list_files` on `~/.trash` |
| `git_deployments_list` | `VersionControlDeployment::retrieve` |
| `git_deployments_run` | `VersionControlDeployment::create` |
| `cron_jobs_list`, `cron_email_get` | API 2 `Cron::listcron`, `Cron::get_email` |
| `ssh_keys_list` | API 2 `SSH::listkeys`, `SSH::fetchkey` (public keys only) |
| `ssh_keys_deauthorize` | API 2 `SSH::authkey` |
| `calendars_*`, `contacts_*` | CalDAV / CardDAV `PROPFIND` and `REPORT` on the cPanel calendar server (port 2080) |
| `account_overview_get` | `Variables`, `Quota`, `DomainInfo`, `LangPHP`, `PassengerApps`, `Mysql` |
| `output_page_get` | none (pages of a previous result, kept in memory 10 minutes) |
| `files_search`, `files_compare`, `security_permissions_list`, `website_structure_get`, `wordpress_*` | `Fileman::list_files`, `Fileman::get_file_content` (deny list applied) |
| `backups_integrity_get` | `Backup::list_backups`, `Restore::directory_listing`, `Fileman::list_files` |
| `http_sites_check`, `http_url_get`, `security_headers_get`, `ssl_tls_get` | direct HTTPS/TLS connection from the server to the account's own domains (see [Security notes](../../README.md#security-notes)) |
| `diagnostics_*`, `monitoring_*`, `website_snapshot_*` | combination of the tools above, `Stats::get_site_errors`, `ResourceUsage::get_usages`, `PassengerApps`, `VersionControl` |
| `logs_access_analyze` | `Fileman::get_file_content` on `access-logs/<domain>` (8 MB max) |
| `audit_security_get` | combination of the calls above (plus `SSL`, `Mysql::get_host_notes`, `LangPHP`, `Ftp::allows_anonymous_ftp`) |
