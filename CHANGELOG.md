# Changelog

All notable changes to cpanel-mcp-fr. Versions follow [semantic versioning](https://semver.org/); before 1.0, a minor version may add tools or change behaviour.
The Git history was rewritten on 2026-12-22 to remove personal data, so this file is the reference for what changed.

## Unreleased

### Changed
- Documentation split into pages in `docs/en` and `docs/fr`; the README keeps the presentation, a quick start and the security notes.
- Moved: `README.fr.md` and `config.example.json` to `docs/`, `SECURITY.md` to `.github/`. No change in the code.

### Added
- The GitHub wiki is a copy of `README.md` and `docs/`, updated at each change on `main` (`.github/workflows/wiki.yml`). Edit `docs/`, not the wiki.

### Checked on the real server (0.37.0)
- `domains_redirects_set` / `domains_redirects_delete` on the main domain, on an unused path: temporary redirect to the home page created without asking (the address answered 302 to the home page), replaced by another destination of the account with `www = without` (`previous` and undo returned), loop refused, destination outside the account stopped at the approval (`why_asked` given, not approved), deleted (the address answers 404 again). The two redirects already on the account were not touched. Subdomains and aliases were not created: no tool can remove them yet (level 2).

## 0.39.0 — 2026-12-24

Level 1, group 6 of the planning document: Git and Node.js.

### Added
- `git_repositories_modify` (repository\*, name, branch): display name or branch of a repository of cPanel's Git Version Control (`VersionControl::update`). The repository is found by name or folder. Switching the branch checks it out and pulls it from the remote, so the files of the folder change. Refused: nothing to change, unknown repository (the repositories are listed), a branch that is not in `available_branches`. *Always asked*: switching the branch of a folder that is, holds, or is inside a website's document root. Undo: the previous name and branch. The folder is checked against the connector's protection.
- `git_repositories_pull` (repository\*): pulls the current branch of a cloned repository from its remote (`VersionControl::update` with the same branch, which is how cPanel pulls). Refused: a repository not cloned from a remote. *Always asked* when the folder is (or holds) a website: code from outside the account changes what the site runs. The answer gives the commit before and after; going back to the previous commit is not offered (command line).
- `git_deployments_run` (repository\*): runs the deployment (`VersionControlDeployment::create`), that is the commands of the repository's `.cpanel.yml`, which the approval shows (up to 30 lines, secrets masked). Not a simple action: *always approved by the user*. Refused when cPanel says the repository is not deployable (no `.cpanel.yml`, no branch, or uncommitted changes). The deployment runs in the background (`deploy_id`, log path; follow it with `git_deployments_list`).
- `nodejs_apps_enable` (name\*, enabled\*): turns an application of cPanel's Application Manager (Passenger) on or off (`PassengerApps::enable_application` / `disable_application`). Refused: unknown application, already in that state; the message says when the Application Manager has none (applications made with CloudLinux "Setup Node.js App", as on o2switch, are not managed by this API). *Always asked*: turning one off (it stops answering). Undo: the other state.
- `nodejs_apps_restart` (app\*): restarts an application at its next request by writing `tmp/restart.txt` in its folder (`tmp` created if missing). `app` is an Application Manager name, or a folder of the workspace holding `package.json`, `passenger_wsgi.py`, `app.js`, `server.js` or `config.ru`, so CloudLinux applications can be restarted too. The connector's own folder is asked every time (connector protection).
- `nodejs_apps_deps_install` (name\*, type = npm | pip | gem): installs the dependencies of an Application Manager application (`PassengerApps::ensure_deps`); refused if the matching file (package.json, requirements.txt, Gemfile) is missing. Not a simple action: *always approved by the user* (package install scripts run on the account). Runs in the background (`task_id`).

### Not checked on the real server yet
- The test account has no repository in cPanel's Git Version Control and no application in the Application Manager (the connector itself is a CloudLinux application), so only `nodejs_apps_restart` on a folder can be tried there.

### Tests
- New `test/git-node-writes.test.mjs` (4 tests, fake cPanel keeping repositories, applications and files): tools offered; rename and branch switch of a repository outside any site without asking, branch switch of a site asked, unknown branch, nothing to change, unknown repository, pull of a site asked with the new commit, pull of a repository not cloned refused; deploy always asked with the `.cpanel.yml` lines shown, not deployable refused; application off asked, on not asked, already on, unknown; restart by name (tmp created) and by CloudLinux folder, folder without application files, unknown; dependencies always asked with the exact path, missing requirements.txt. 162 tests.

## 0.38.1 — 2026-12-24

Messages corrected after the real-server check of 0.38.0.

### Fixed
- `security_privacy_set`: removing a protection always said the directory "becomes readable by anyone", also for a directory that is in no website (such as a folder at the root of the home folder). It now says which site's visitors can open it without a password (the directory is inside that domain's document root), or that it is in no website for now, or that this could not be checked. Removing a protection is still always asked.
- `security_ipblocker_add`: refusing the address of the last cPanel login said "203.0.113.50 includes 203.0.113.50" for a single address; it now says the address is the one of the last cPanel login (a block or range still says which address it includes).

### Checked on the real server (0.38.0, French cPanel of o2switch)
- Detection: the features turned off for this account (backup, filerestoration, multiphp, multiphp_ini_editor, autossl, hotlink) are now recognised as unavailable from their French message; 7 read tools that were offered but always failed (`backups_list`, `backups_restore_list`, `backups_restore_find`, `backups_contents_check`, `php_versions_list`, `php_settings_list`, `ssl_autossl_exclusions_list`) are hidden, with `security_hotlink_get` and `security_hotlink_set`.
- IP blocker: list read; one documentation address (203.0.113.x) and a /29 blocked without asking (cPanel wrote them as given); an address inside the /29 refused as already blocked; a /23 (512 addresses) stopped at the approval (not approved); a /8 refused; the address of the last cPanel login refused; both entries unblocked, the list is empty again.
- `logs_settings_set`: archiving turned off then back on without asking; a 30-day retention stopped at the approval (not approved); settings back as before.
- `security_privacy_set` on a test folder: protected without asking (name shown), protection removed after the owner's approval; the folder is back to unprotected.
- Not tried: `ftp_sessions_kill` (no FTP session open), `ssh_keys_deauthorize` (the only key is the owner's working key).

### Tests
- `test/security-writes.test.mjs`: the refusal message for a single address and for a block; removing a protection inside a site names the domain, outside any site says so. 158 tests.

## 0.38.0 — 2026-12-24

Level 1, group 5 of the planning document: security, logs, FTP and SSH. Also a detection fix found on the real server.

### Added
- `security_ipblocker_list` (read): addresses and ranges the IP Blocker denies (UAPI `DenyIp::listdenyips` on recent cPanel, API 2 `DenyIp::listdenyips` otherwise): entry as written in `public_html/.htaccess`, first and last address. Needed to see and check the two tools below.
- `security_ipblocker_add` (ip\*): blocks one address, a CIDR block or a range `a-b`, IPv4 or IPv6 (`BlockIP::add_ip`). Refused: the address of the last cPanel login (`LastLogin::get_last_or_current_logged_in_ip`, probably the owner's), the loopback addresses, blocks larger than a /16 (IPv4) or a /32 (IPv6), an entry already blocked or an address inside a block already there, any other form (hostname, `203.0.113.`, `all`, wrong prefix or reversed range). *Always asked*: more than 256 addresses at once. Undo: `security_ipblocker_remove`.
- `security_ipblocker_remove` (ip\*): unblocks one entry, written as `security_ipblocker_list` shows it (or as its `start-end` range) (`BlockIP::remove_ip`); refused if it is not there (the blocked entries are listed). Undo: `security_ipblocker_add`.
- `security_hotlink_set` (enabled\*, allowed_sites, extensions, redirect_url, allow_direct): hotlink protection on (`Mime::add_hotlink`, then `Mime::enable_hotlinks` if it is still off) or off (`Mime::disable_hotlinks`). The account's own domains (http and https, with and without www) are always kept in the allowed sites, so the account's pages keep showing their images. Values not given are kept (defaults: jpg,jpeg,gif,png,bmp,webp; no redirect; direct access allowed). Refused: already off, nothing to change, extensions or addresses in another form. Undo: the previous settings, or off.
- `security_privacy_set` (dir\*, enabled\*, name): password protection of a directory of the workspace on, with the name shown in the login box (default kept, else « Accès restreint »), or off (`DirectoryPrivacy::configure_directory_protection`). Users and passwords are not managed here (level 2): turning it on with no user says that nobody can enter until one is added in cPanel. Refused: not a directory, already in that state, outside the workspace; the directory is checked against the connector's protection. *Always asked*: removing a protection (the directory becomes readable by anyone). Undo: the previous state and name.
- `logs_settings_set` (archive_logs, prune_archive, retention_days): log archiving settings (`LogManager::set_settings`); only the values that differ are sent; refused if nothing differs. `retention_days`: 0 = forever, -1 = host default, else days (up to 3650). *Always asked*: turning on the deletion of the previous month's archive, and keeping logs for less time than now. Undo: the previous values.
- `ftp_sessions_kill` (login\*): closes the open FTP sessions of one FTP login, or all of them with `login = all` (`Ftp::kill_session`); refused if no session is open for it (the open logins are listed). Nothing is deleted; the client can connect again (a transfer in progress is cut).
- `ssh_keys_deauthorize` (name\*): stops a public SSH key from opening sessions (API 2 `SSH::authkey`, `action=deauthorize`); the key file is kept and open sessions are not cut. Not a simple action: *always approved by the user*, even with "simple changes without asking". Refused: unknown key (the keys are listed), key already not authorised. Authorising a key again is not offered (the undo says where to do it in cPanel).
- Exported helpers `parseIpEntry` and `ipDenyList`.

### Fixed
- Detection on a French cPanel: a feature turned off for the account answers « Vous ne disposez pas de la fonctionnalité « hotlink » » and was not recognised as "unavailable", so `security_hotlink_get` was offered and failed (seen on the real server). French messages are now recognised (fonctionnalité, ne disposez pas, désactivé, accès refusé, module/fonction inconnu, impossible de charger le module, n'existe pas, non pris en charge / disponible / installé).

### Not checked on the real server yet
- The group 5 tools (published before the install). On the test account the hotlink feature is off, so `security_hotlink_set` will be hidden there.

### Tests
- New `test/security-writes.test.mjs` (5 tests, fake cPanel with UAPI and API 2): IP forms (address, block, range, IPv6, bad forms); IP blocker list by UAPI and by API 2, block without asking, last-login address, loopback and too-large refusals, already blocked (also inside a block), 512 addresses asked, unblock and its refusal; hotlink on with the account's domains added and direct access kept, nothing to change, off with its undo, already off, tools hidden when the feature is off (French message); privacy on without asking, off always asked, already protected, not a directory, outside home, warning when no user; logs (harmless change without asking, deletion of archives and shorter retention asked, nothing to change); FTP (one login, unknown login, all, none open); SSH (always asked even with simple changes without asking, already not authorised, unknown key). `test/server.test.mjs`: a feature turned off on a French cPanel is unavailable. 158 tests.

## 0.37.1 — 2026-12-23

Fix found during the real-server check of 0.37.0.

### Fixed
- `diagnostics_impact_get`: `would_be` always said the user approves the action, even for a simple action that runs without asking when the user chose so (`write.approval = "connector_only"`). It now says "done at once, without asking" in that case. New field `always_asked`: the reason why an action is asked even with that setting. The actions themselves already followed the setting.

### Checked on the real server (0.37.0)
- `email_filters_set`: a filter that is off, changed without `enabled`, stays off, and the undo gives `enabled = false`; deleted afterwards.
- Group 4 through `diagnostics_impact_get` only (real reads and checks, nothing changed): redirects made in cPanel read back with their undo (301, with and without www), endless loop refused, connector's domain and folder recognised, new subdomain under a subdomain, private folder and existing name refused, alias under a domain of the account refused.

### Not checked on the real server yet
- Really creating, replacing and deleting a redirect; creating a subdomain or an alias.

### Tests
- `test/domains-writes.test.mjs`: 1 new test (would run at once, always asked with its reason, asked without the setting). 152 tests.

## 0.37.0 — 2026-12-23

Level 1, group 4 of the planning document: redirects, subdomains and aliases. Also a fix found while testing the email filters of 0.36.0 on a real server.

### Added
- `domains_redirects_set` (domain\*, path, to\*, type, www, wildcard): creates a redirect, or replaces the one of the same domain and path (`Mime::add_redirect`, after `Mime::delete_redirect` when one exists; if the new one is refused, the previous one is put back, and the answer says so or gives the call to make). `path` starts with `/` (default `/`), without `?`, `#`, quotes or spaces; `to` is a full `http(s)://` address without user name or password; `type` = temporary (302, default) or permanent (301); `www` = both (default), without, only (`redirect_www` 0, 1, 2); `wildcard` = also everything below the path (default false). Refused: a rule that would redirect its own destination (endless loop), the same redirect again, a domain that is not on the account, a redirect the tool could not write back (not made by cPanel's rewrite form, or a code other than 301/302). *Always asked*: a destination outside the account's domains, and path `/` (home page, or the whole site with `wildcard`).
- `domains_redirects_delete` (domain\*, path): removes one redirect; it is returned under `previous` and given as undo. Same refusal for a redirect that cannot be written back; a redirect set for "all domains" is never treated as the domain's own.
- `domains_subdomains_create` (name\*, parent_domain\*, document_root\*): `SubDomain::addsubdomain` with the folder always given by the caller, inside its workspace. A name under a subdomain is sent to cPanel as a dotted name on the real domain (`fr` on `blog.example.com` → `fr.blog` on `example.com`). Refused: existing name, names cPanel keeps (www, mail, webmail, cpanel…), the home folder itself, private folders (mail, etc, ssl, logs, tmp, any hidden folder…), a file. *Always asked*: a folder that already exists and is not public yet (its content becomes visible). The answer warns when cPanel used another folder, and that there is no certificate yet.
- `domains_aliases_create` (domain\*): adds a domain showing the site of the main domain (`Park::park`, a recent UAPI function; API 2 `Park::park` when the server does not have it, including the refusals API 2 hides inside its data). Refused: a domain already there, a name under a domain of the account (use `domains_subdomains_create`), `www.`.
- For the four tools, the domain and the folder (or its `.htaccess`) are checked against the connector's protection and the connection's workspace: a connection limited to a folder cannot redirect a site outside it.
- Exported helpers `redirectBack` (a cPanel redirect back into the tool's own words) and `redirectLoops`; `formatRedirect` is exported.

### Fixed
- `email_filters_set`: changing a filter that was off, without giving `enabled`, turned it back on (cPanel does so when it stores a filter), although the tool said the state was kept. It now stays off. The undo of a change always gives the previous state (`enabled = true` or `false`).
- `domains_redirects_list`: a redirect with the wildcard option was shown as `www: "any"`; it is now `wildcard: true`, and `www` says only whether www is included.

### Checked on the real server (0.36.0)
- `email_filters_set` / `email_filters_delete` on a mailbox, with a rule that matches nothing (`stop` action): created, read back, replaced by two rules and turned off (`previous` returned), undone with the call given, deleted; the account is back to no filter. Moving, forwarding, rejecting and discarding were not tried.

### Not checked on the real server yet
- The four tools of group 4. There is no tool yet to remove a subdomain or an alias (level 2): their undo is done in cPanel.

### Tests
- `test/domains-writes.test.mjs`, 6 new tests (fake cPanel keeping redirects, subdomains and aliases): exact parameters; create, replace, delete and undo; always-asked cases; loops and bad values; previous redirect put back after a failure; folders refused or asked; connector's domain and folder; limited workspace; alias by UAPI, by API 2, refused by API 2. `test/email-writes.test.mjs`: state kept and undo with `enabled`. 151 tests.

## 0.36.0 — 2026-12-23

Level 1, group 3 of the planning document (second part): email filters and mailing list privacy. Group 3 is now complete in code.

### Added
- `email_filters_set` (filter_name\*, address, rules\*, actions\*, enabled): creates or replaces a filter of a mailbox, or of the whole account without `address` (`Email::store_filter`; a filter of the same name is replaced with `oldfiltername`, as cPanel's own editor does). Rules (1 to 10): `field` = from, to, subject, reply_to, body, headers, any_recipient, spam_score, spam_bar, spam_status, list_id (mapped to cPanel's `$header_from:`, `foranyaddress $h_to:,$h_cc:`, `$h_x-Spam-Score:`…); `match` = contains, not_contains, is, begins, not_begins, ends, not_ends, matches, not_matches, above, not_above, below, not_below (numbers only for the last four); `value` up to 200 characters; `join` = and / or with the next rule. Actions (1 to 5): `move` into a folder of the mailbox (`save` into `~/mail/<domain>/<user>/.<folder>`; mailbox filters only; folder name without `/`), `forward` to one address (`deliver`), `reject` with a one-line message to the sender (`fail`), `discard` (`save` to `/dev/null`, as cPanel's "Discard Message"), `stop` (`finish`). Piping to a program is never offered. `enabled = false` turns it off after storing (`Email::disable_filter`), `true` turns a disabled one back on (`Email::enable_filter`). *Always asked*: `discard` (mail deleted unread) and forwarding to an address outside the account's domains. When a filter is replaced, its previous rules and actions are returned under `previous` and the undo repeats them in the tool's own words; a previous filter holding something the tool does not write (pipe, unknown folder path) is described and returned as cPanel gave it.
- `email_filters_delete` (filter_name\*, address): deletes one filter (`Email::delete_filter`); refused if it does not exist; its rules, actions and enabled state are returned under `previous` and given as undo.
- `email_lists_modify` (list\*, access\* = private | public): privacy of a Mailman list (`Email::set_list_privacy_options`). private = hidden from the list directory, private archive, subscriptions approved by the administrator with a confirmation email (advertised 0, archive_private 1, subscribe_policy 3); public = shown, public archive, anyone can subscribe with a confirmation email (1, 0, 1). The list is found by name, list id or name@domain; refused if unknown or already in that state. cPanel cannot read the three settings separately, so all three are set and the undo gives back the previous access (public or private). *Always asked*: making a list public. The planned `delegates` parameter is not offered: the cPanel API (UAPI) has no function to manage list administrators.
- Exported helper `filterBack` (a cPanel filter back into the tool's own words).

### Not checked on the real server yet
- The test account has no filter and no mailing list (creating a list needs a password: level 2), so `email_lists_modify` can only be tried on an account that has one.

### Tests
- `test/email-writes.test.mjs`: 2 new tests (fake cPanel keeping filters and lists): filter with two rules joined by "or", move into a folder (exact path) and stop; replace with forward inside the account (not asked), `previous` and undo, disable; discard and forward outside always asked; account-level discard = `/dev/null`; refusals (folder with `..`, move without mailbox, forward to a pipe, target on stop, number expected, foreign domain, unknown field, pipe action); delete with `previous` and `enabled = false` in the undo; `filterBack` on a pipe (null) and on cPanel's "any recipient with bcc" form. List: private without asking (exact parameters), already private, public asked (exact parameters), unknown list. 145 tests.

## 0.35.1 — 2026-12-23

Fixes found during the real-server check of level 1, groups 2 and 3 (part 1).

### Fixed
- `email_autoresponders_set`: replacing an existing reply without giving `start` or `stop` restarted it now and removed its end date. A holiday reply planned for next week would have started at once and never stopped. Dates not given are now kept from the reply being replaced (a new reply still starts now with no end); `stop = "never"` removes the end date on purpose. If the end date kept is in the past or not after the start, the change is refused with a message asking for `stop` (a date, or never). The confirmation says when dates were kept. New exported helper `responderDates`.
- The answer given to the AI when an approval is needed (remote mode, `approval_required`) did not say why the action is asked; it now has `why_asked` (the reason it is always asked, or "touches the connector itself"), as the approval page already showed.

### Checked on the real server (0.35.0, French cPanel of o2switch)
- Apache: `apache_handlers_create` refused `.pl` (inside the grouped system entry, fix of 0.34.1); `.testmcp` → `text-plain` created without asking, changed to `default-handler`, duplicate refused, deleted; `apache_mime_create` refused `application/json` (system); `text/x-testmcp` created, moved to `.testmcp2`, deleted. Lists back to 0 user entries.
- Email: forwarder `testmcp@<main domain>` → a mailbox of the account created without asking, duplicate refused, foreign domain refused, deleted; forwarder to an outside address stopped at the approval (`approval_required`, not approved); auto-responder created (dates right), replaced (`previous` returned with the full text; `get_auto_responder` accepts the full address), deleted; spam box turned off then back on without asking; automatic deletion stopped at the approval (not approved). `email_default_set` not tried on the real account (it acts on real mail).
- History: every action with its reason, target, connection and how it was approved. On this server `SpamAssassin::get_user_preferences` gives no `required_score`, so the previous spam threshold is shown as unknown and cannot be offered as undo.

### Tests
- `test/email-writes.test.mjs`: new test (planned dates kept on replace, new reply now/no end, `never`, given start used, end kept in the past refused, `stop` must be a date or never); the replace check also verifies the start is kept. 143 tests.

## 0.35.0 — 2026-12-23

Updates of the connector: daily check, check on each reload of the update page, and an optional automatic install.

### Added
- **Daily check for updates**: the connector runs the same check as the "Rechercher les mises à jour" button (`git fetch`, commits and CHANGELOG of the waiting version, files changed by hand) when the last check is more than 24 hours old. It is woken by an hourly timer while the process runs, one minute after start, and by any request to the connector (MCP, sign-in, panel), through a middleware placed before every route, because Passenger stops an idle application. The check runs in the background and never delays a request; only one check runs at a time, and none while an update is being installed.
- **Check on each opening or reload of the update page** (`GET /admin/update`), at most every 30 seconds (the page reloads itself every 3 seconds during an install: those reloads do not check).
- **Automatic install (off by default)**, in a new "Réglages des mises à jour" card of the update page (`POST /admin/update/auto`, owner session and anti-forgery token required): a switch, and a delay after a version is published (none, 6 hours, 1 day, 3 days, 7 days; default 1 day, any other value becomes 1 day). Saved in the settings file as `"updates": { "auto": true|false, "delay_hours": n }` (safe write, mode 600); the AI cannot change it (the settings file is protected).
- When it is on, the waiting version is installed by the same steps as the button (exact version, put back the lock file, fast-forward only, npm install, build, start check, restart, back to the previous version on failure) only if: a version is waiting, no file was changed by hand, no update is running, the delay since the date of its newest commit has passed, and that same version did not fail before (a failed version is never retried automatically; the owner can still install it). The check of the page or of the timer starts it.
- The page shows when the automatic install will happen ("Installation automatique prévue le …", Paris time, or "au prochain passage"), and an install started automatically is marked "(automatique)" (`auto: true` in `update-job.json`).
- A warning on the page: with the automatic install, code published on the GitHub repository is installed without being read by the owner, and that code has access to the hosting account; the delay leaves time to read the changes and turn it off.
- `UpdateCheck.target_time`: date of the newest available commit (`git log -1 --format=%ct @{u}`).
- Exports for tests: `updatePolicy`, `UPDATE_DELAYS`, `CHECK_EVERY_MS`, `PAGE_CHECK_MS`, `Updater.autoTarget`, `Updater.autoAt`; `mountAdmin` returns `{ wake }`; admin option `backgroundChecks` (default on; off in tests).

### Tests
- `test/admin.test.mjs`, 2 new tests with real git repositories: policy defaults and invalid values; date of the newest commit kept; off → nothing; delay not passed → nothing, and the expected time; delay passed → the version; a version that failed is not retried; files changed by hand → never automatic. Update page: a plain reload finds the waiting version without the button; the switch is off by default; turning it on (delay 0) saves `updates` and the next reload installs the version automatically, restarts once and shows "(automatique)"; turning it off with an unknown delay saves `auto: false, delay_hours: 24`. 142 tests.

## 0.34.1 — 2026-12-23

Fix found during the real-server check of the Apache tools.

### Fixed
- `apache_handlers_create` / `apache_handlers_modify` / `apache_handlers_delete`: a real cPanel groups several extensions in one handler entry (for example `.cgi .pl .plx .ppl .perl` → `cgi-script`, from `Mime::list_handlers`). The tools compared the whole entry with the extension, so an extension inside such a group was not seen: a user handler could have been added on top of a system one (for example on `.pl`). Each extension of the entry is now compared (separated by spaces or commas, with or without the dot, any case). MIME types already split their extensions.

### Checked on the real server (0.34.0)
- `apache_handlers_list` and `apache_mime_list` now return the host's entries (2 system handlers, 788 system MIME types) instead of an empty list (fix of 0.33.0).

### Tests
- The fake cPanel of `test/apache-writes.test.mjs` now returns handlers grouped like the real one; a new check refuses a handler on `PERL`, found inside the grouped system entry. 140 tests.

## 0.34.0 — 2026-12-23

Level 1, group 3 of the planning document (first part): email settings that hold no secret. One `Email` call per action (the spam settings may need several, done in order). All these tools are "simple" (they can run without asking if the user chose so), except the cases marked *always asked*.

### Added
- `email_forwarders_create` (address\*, to\*): forwards an address of the account to another address (`Email::add_forwarder`, `fwdopt=fwd`). The address must belong to one of the account's domains (main, addon, subdomain, parked); a forwarder that already exists, or an address forwarded to itself, is refused; only plain email addresses are accepted (no pipe to a program, no system user). *Always asked* when the destination is outside the account's domains (mail would leave the account). Undo: `email_forwarders_delete`.
- `email_forwarders_delete` (address\*, to\*): stops forwarding an address to one destination (`Email::delete_forwarder`); the address and its mailbox are not touched; refused if that forwarder does not exist (the existing destinations are listed). Undo: `email_forwarders_create`.
- `email_default_set` (domain\*, action\* = fail | blackhole | forward, target, message): what a domain does with mail sent to an unknown address (`Email::set_default_address`): refuse with a message (default text "No such person at this address"), drop silently, or forward to an address. `target` only with forward (required), `message` only with fail; refused if nothing changes. *Always asked*: drop silently (mail lost without telling anyone), and forward to an address outside the account. The undo is built from the previous value (fail with its message, blackhole, or forward); a previous value that is a pipe to a program is shown so it can be put back in cPanel.
- `email_autoresponders_set` (address\*, subject\*, body\*, from_name, html, interval_hours, start, stop): creates or replaces the automatic reply of an address (`Email::add_auto_responder`, UTF-8). Dates in ISO format; no start = now, no stop = no end date; `stop` must be after `start` and not in the past. Subject up to 200 characters, text up to 8,000, sender name up to 100 (kept from the existing reply, else the part before @). When a reply already existed, its settings and full text are returned under `previous`, and the undo repeats them. *Always asked*: `interval_hours = 0` (replies to every message: risk of a loop with another auto-responder).
- `email_autoresponders_delete` (address\*): removes the automatic reply of an address (`Email::delete_auto_responder`); refused if there is none; its settings and full text are returned under `previous` for the undo.
- `email_spam_set` (enabled, score_threshold, spam_box, auto_delete, auto_delete_score): SpamAssassin settings of the account: protection on or off (`Email::enable_spam_assassin` / `disable_spam_assassin`), score from which a message is marked as spam (`SpamAssassin::update_user_preference`, `required_score`), spam box (`Email::enable_spam_box` / `disable_spam_box`), automatic deletion and its score (`Email::add_spam_filter` / `disable_spam_autodelete`). Only the settings that differ are changed; refused if nothing differs, if the host does not let the account change them (`spam_status_changeable = 0`), or if `auto_delete_score` is given while automatic deletion is off. *Always asked*: turning protection off, turning automatic deletion on, and lowering its score (more mail deleted). If a step fails, the answer says which steps were already done. The undo gives the previous values.
- Helper `accountDomains` (all the account's domains, from `DomainInfo::list_domains`), used to check that an address belongs to the account.

### Changed
- The confirmation window (local mode) now shows why an action is always asked ("⚠️ Attention : …"), and the approval page (remote mode) shows it in every approval mode, not only with "simple changes without asking".

### Fixed
- The change history kept no target for tools whose target is a text rather than a path or a domain (Apache handlers and MIME types since 0.33.0, and the new email tools): the target is now recorded.

### Tests
- New `test/email-writes.test.mjs` (5 tests, fake cPanel keeping forwarders, default addresses, auto-responders and spam settings): tools offered, forwarding inside the account without asking and outside asked, refusals (foreign domain, duplicate, itself, pipe), undo and history target; default address (blackhole and outside asked, undo from the previous value, missing target, nothing to change); auto-responders (create, replace with `previous`, sender name kept, no stop = 0, interval 0 asked, date checks, delete); spam (harmless changes without asking, auto-delete and its lower score asked, higher score not asked, turning off asked, partial failure message, host refusal). 140 tests in all.

## 0.33.1 — 2026-12-23

Documentation and CI fixes (no change in behaviour).

### Fixed
- Local install: the package is not on npm yet, so `npx -y cpanel-mcp-fr` failed (404). The READMEs now install from GitHub (`git clone`, `npm ci`, `npm run build`) and start the server with `node …/dist/index.js`, for every client.
- The READMEs, `SECURITY.md`, `server.json` and `package.json` still said the server never changes anything and that writing stays off in remote mode. They now describe the real behaviour: read-only by default, writing and terminal turned on per connection, every change approved (or simple ones without asking, if allowed), with a reason and a history.
- CI tested Node 18, below the required 20.19: it now tests 20.19, 22 and 24.

## 0.33.0 — 2026-12-23

Level 1, group 2 of the planning document: Apache handlers and MIME types.

### Added
- `apache_handlers_create` / `apache_handlers_modify` / `apache_handlers_delete` (extension*, handler*): user handlers only; an extension with a system handler is refused; modify and delete give the undo. A handler that makes Apache run files as a program (PHP, CGI, Perl, Python…) is always asked, even with simple changes without asking.
- `apache_mime_create` / `apache_mime_modify` / `apache_mime_delete` (type*, extension*): user types only; a type or an extension already declared (system included) is refused; page or script types (HTML, XHTML, SVG, JavaScript, XML) are always asked.

### Fixed
- `apache_handlers_list` and `apache_mime_list` returned nothing: cPanel requires `type` (system or user); both lists are now read and merged.

## 0.32.1 — 2026-12-23

### Fixed
- `files_indexes_set`: going back to "inherit" from "disabled" is always asked, even with simple changes without asking, as it may show the file list to visitors when the parent folder does (found during the real-server test of level 1, group 1).

## 0.32.0 — 2026-12-23

### Added
- Every write action needs a `reason` from the AI (one sentence), shown on the approval page with the target, and kept in the history.
- History entries keep date and time, connection, action, target, reason, outcome; new panel page **Historique** (Paris time, newest first, filter by connection, everything escaped).
- Setting "Modifications simples" (`"write": { "approval": "connector_only" }`, or `connections.<id>.write_approval`): simple actions (level 1) run without asking, unless they touch the connector or open access (permissions given to the group or others, file list shown to visitors). The terminal and every other tool keep asking. Default: always ask. `workspace_info_get` tells the AI which rule applies.

### Fixed
- `files_indexes_set`: the current setting is read when cPanel gives it as a plain string (the approval page showed "comme le dossier parent" instead of "aucune liste"; fourth real-server test).
- History: long text arguments (file contents) are shortened (start and size) instead of copied whole.

## 0.31.4 — 2026-12-23

### Fixed
- `files_rename` on a cPanel without `Fileman::rename_file` (older version): its error "The system could not find the function…" is now recognised and the rename goes through API2 `Fileman::fileop`, as intended (third real-server test). Same for `files_trash_restore`, which then says clearly to use the File Manager.

## 0.31.3 — 2026-12-23

### Fixed
- `files_folder_create` and `files_create` right in the home folder: cPanel gives no information on the home folder itself, which was read as "the parent folder does not exist" (second real-server test).

## 0.31.2 — 2026-12-23

### Security
- `domutils` (pulled by `html-to-text` → `htmlparser2`, used to turn HTML e-mails into text) forced to 4.1.2 with `overrides`: fixes GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr (high), GHSA-qx47-vpjg-465w, GHSA-f3vc-4w2g-4762, GHSA-5pwf-qwq7-cwxj, GHSA-pvqx-4ghw-x6gp (moderate) — slow or crashing parsing of deeply nested HTML. `npm audit`: 0 vulnerabilities.
- HTML e-mails: size capped (2 MB) and, if the converter gives up on a hostile message (thousands of nested levels), a rough text conversion is used instead of failing.
- Requires Node.js 20.19 or newer (`engines`), as the fixed `domutils` does.

### Added
- Panel › Update: new step "Essai de démarrage de la nouvelle version" after the build: the new code and its dependencies are loaded with the Node.js that runs the connector; a version that would not start is put back before the restart.

## 0.31.1 — 2026-12-23

### Fixed
- File write tools on a cPanel in French: "Le fichier « … » n’est pas disponible." is now understood as "nothing there" (it stopped `files_folder_create`, `files_create`, `files_rename` and `files_trash_restore` on the first real test).

## 0.31.0 — 2026-12-23

Level 1, group 1 of the planning document: file write tools (each action approved by the user, written to the history, refused before asking when outside the working folder or touching the connector).

### Added
- `files_folder_create` (path*): creates a folder; its parent must exist; refused if the name is taken.
- `files_create` (path*, content): creates a text file of 64 KB at most; never overwrites (checked before asking and again just before writing).
- `files_rename` (path*, new_name*): renames in the same folder; refused if the new name is taken; undo given. Uses `Fileman::rename_file`, or API2 `fileop` on older cPanel.
- `files_trash_restore` (path*): puts a trashed item back at its original path (`Fileman::restore_from_trash`); refused if something is there.
- `files_indexes_set` (dir*, indexing*): inherit, standard, fancy or disabled, with before / after and undo.
- `files_permissions_set` (path*, mode*): three octal digits; writable by everyone (777, 666, 757…) and special bits always refused; warns when the owner would lose access; undo gives the previous mode.
- Blocked names (deny list, connector's files) stay unreachable for these tools; each has its own branch switch in the panel.

## 0.30.2 — 2026-12-23

### Fixed
- Remote mode: an assistant no longer has to sign in again after an update. When the connector restarted while an assistant was renewing its token, the answer was lost; the assistant sent the old refresh token again and it was refused as "already used". Now, within 2 minutes and while the new tokens were never used, the old refresh token gives new tokens and those never received are cancelled. Later, or once the new tokens were used, it is still treated as theft and the connection is revoked.

## 0.30.1 — 2026-12-23

### Added
- Panel › Update: progress bar while installing (weighted steps: the dependencies take the longest), list of steps done / running / waiting / failed in French, rollback steps shown apart; the page refreshes itself while it runs and for a short while after (the connector restarts). No script.

## 0.30.0 — 2026-12-23

### Added
- Logo of the project ("MCP", by the project's author) in the pages and as the browser tab icon; files in `assets/logo/` (logo, white logo, 512 px icon, 1280×640 banners for the repository's social preview). Under the logo and at the bottom of every page: independent open-source project, not affiliated with cPanel, L.L.C. or o2switch.
- Rights by branch: in the panel (Settings, and each assistant's workspace), a switch for the write right and for the terminal, then a switch per branch and per sub-branch of tools, grouped by category; tools that cannot be offered are greyed with the reason (write right off, branch off, mailbox not configured, add-on API missing, feature absent from the account), live while switching (CSS only, no script). Settings `branches_off` (general, locked for every assistant) and `connections.<id>.branches_off`; the old `toolsets` profile is turned into switches when saved. The connector applies them to every tool (read, write, history, outbox, terminal); `workspace_info_get` lists the branches turned off.
- Working folder field: fixed root `/home/<user>/`, folder suggestions while typing, clickable list of sub-folders under the field (nothing saved until "Enregistrer"); hidden folders, dependencies, mail and blocked folders are not offered.

### Changed
- The workspace of an assistant = its working folder, its rights and its rules: one page per assistant (Assistant, Dossier de travail, Droits, Règles with the rules always applied), opened from an icon in Connexions (orange dot = own settings). `workspace_info_get` answers `workspace.folder`, `workspace.rights`, `workspace.rules`.
- Panel session: ends after 30 minutes without use (pushed back at each page) instead of 30 minutes after signing in; back to the same page after signing in; cookie `SameSite=Lax` so the panel also opens from a link (forms keep their anti-forgery token); an old duplicate cookie no longer locks the owner out.

## 0.29.0 — 2026-12-23

### Added
- Settings, rights and workspace of each connection (`"connections": { "<client id>": { label, workspace, toolsets, disabled_tools, write, terminal, terminal_timeout_seconds, pagination } }`), in the settings file or in the panel (Connections › Settings, "Revenir aux réglages généraux" to drop them). Remote mode builds each request's server for the calling connection (OAuth client, or `key:<name>` for a fixed key).
- Workspace (general `"workspace"`, or per connection): folder where the AI may see and change files. Relative paths start there; every cPanel call naming a file or folder (Fileman, DirectoryIndexes, DirectoryPrivacy, Restore) is refused outside it; write actions outside it are refused before asking (also shown by `diagnostics_impact_get`); the terminal runs there and asks every time for a command that may leave it (new kind "outside", never covered by a duration). A wrong value gives an empty workspace, never a wider one.
- `workspace_info_get`: absolute path of the workspace, path from the home folder, rights of the connection.
- Panel › Settings: general workspace field.

### Changed
- Terminal: "commands without risk" approved once count for that connection only (the old shared approval is kept until withdrawn).
- Panel › Connections: name chosen for each connection, link to its settings, per-connection "without risk" approvals.

## 0.28.0 — 2026-12-23

End of the v2 base (planning document), before the first group of write tools.

### Added
- `diagnostics_impact_get` (tool*, args): what a write action would change (before / after), whether it touches the connector, how it would be approved, how to undo it and the last time it was done, without changing anything. Offered with the write tools.
- Local password generator (`src/secrets.ts`): crypto random, 24 characters, upper and lower case, digits and shell-safe symbols, no look-alike characters. Passwords are saved in the settings file under `generated_secrets` and never returned.
- Secret filter: every answer of the write tools, every error and every history line replaces generated passwords with `[masked]`; the terminal hides them too, also in a later process.
- Outbox (`src/outbox.ts`, `"outbox": { "path", "max_mb" }`): the only folder files may be sent from. A tool gets a name inside it; absolute paths, `..`, links leading out, folders and too large files are refused; content never returned. `outbox_files_list` shows names, sizes and dates.

### Changed
- Safe write of the settings file (panel, permissions, generated passwords): result checked, previous version kept as `.bak` (mode 600), temporary file flushed then renamed; a broken file is left untouched.
- README: `mail.outbox_dir` replaced by `outbox.path`.

## 0.27.6 — 2026-12-23

### Changed
- Panel › Update: the CHANGELOG lines of the new version are shown rendered (headings, lists, `code`, **bold**) before installing, in a "Version disponible" block. The text is escaped first and links stay plain text, so nothing in the file can add a tag or a script.

## 0.27.5 — 2026-12-23

### Changed
- New look for every page of the connector (consent, approvals, management panel, messages): dark navy side bar or top bar, cream background, white blocks with dark headers, orange buttons; no logo or product name; a reminder never to type the hosting password there. Shared in `src/ui.ts`, still without any script.
- Sign-in now asks for a **user name** with the owner password on all those pages. Default: the connector's host name; set `remote.owner_username` (or in the panel) to change it. A wrong user name counts towards the lockout.
- Change history: the assistant is named (e.g. "Claude") instead of its technical id.

## 0.27.4 — 2026-12-23

### Fixed
- `install-cpanel.sh`: a real `node_modules` folder left in the code folder (after deleting the application in Setup Node.js App) blocked the install on CloudLinux. The script removes it (dependencies only) and lets Setup Node.js App link `node_modules` to the application's environment again before installing.

## 0.27.3 — 2026-12-23

### Fixed
- `install-cpanel.sh` now asks Setup Node.js App whether the application exists (a deleted application can leave its environment folder behind): it creates it when missing, and stops with what to do when it points to another address.

## 0.27.2 — 2026-12-23

### Added
- `install-cpanel.sh --managed-account`: install the connector in a separate account (an o2switch "Lune", reachable on its free technical domain) that manages your main account. The script asks for the main account's server, user, token name and token (typed without being shown), checks the token with cPanel before saving it (mode 600) and protects it.
- README: recommended separate-account install and how to move an existing install.

### Changed
- The terminal is not offered when the connector runs as another system user than the managed account (commands would not reach it).
- Terminal: one reason per connector folder in approval requests (no more near-duplicates).

## 0.27.1 — 2026-12-22

### Fixed
- Panel update refused with "M package-lock.json": npm install rewrites that file itself (other npm version). It is no longer counted as a change made by hand, and is put back before an update; the install script also puts it back after installing.

## 0.27.0 — 2026-12-22

### Added
- Write tools (v2), common base: off by default (`"write": { "enabled": true }`, `CPANEL_MODE=write`, or the panel). Each action approved by the user: confirmation window in local mode (refused without one), owner-password page in remote mode (shared with the terminal; the stored values are applied, once, for the same assistant). Actions touching the connector say so; refused with `connector_protection.ask = false`. Change history `history.log` (mode 600, secrets masked) and `history_changes_list`.
- First write tool: `cron_email_set` (before / after, how to undo).
- Panel: write tools on/off.

## 0.26.0 — 2026-12-22

### Added
- Management panel at `/admin` (remote mode, `"admin_panel": false` to turn it off). Nothing is visible without the owner password (shared attempt limits); signed 30-min session cookie (HttpOnly, Secure, SameSite=Strict), CSRF token in every form, no script. Settings (checked, saved with mode 600, restart), connections and fixed keys (revoke), terminal permissions, restart, and update from git: shows new commits and CHANGELOG lines, installs exactly that version (fast-forward only), builds, puts the previous version back if the build fails; refused if files were changed by hand.
- The panel's session secret is masked in terminal output.

## 0.25.0 — 2026-12-22

### Added
- Terminal (v2, remote mode, off by default: `"terminal": { "enabled": true }`): `terminal_command_run`, `terminal_history_list`, `terminal_permissions_revoke`. The user approves on a page of the connector (`/approve/…`) protected by the owner password, with the same attempt limits as the consent page; works with every assistant. Read commands without risk: asked the first time only. Other commands: for the command or a chosen duration (15 min to 24 h) per assistant. Commands touching the connector: every time. The approved command is the one run (the AI only sends the approval id). Secrets masked in the output, minimal environment, time limit, capped output, log without output (mode 600).

## 0.24.5 — 2026-12-22

### Fixed
- Detection reasons are kept short: cPanel could return a whole Perl stack trace (module search paths) for a missing module.
- `logs_access_analyze`: clear reason when the host does not let the API follow `~/access-logs` (CageFS), with the tools to use instead.

### Documentation
- Host notes for o2switch, from a first test on a real account.

## 0.24.4 — 2026-12-22

### Added
- `install-cpanel.sh` now checks, at the end, that the address answers and that an assistant can register (test POST). A 403 (folder or `.htaccess` not readable) or a 406 (host web firewall, ModSecurity) is explained, and the script stops with what to do.
- README: "Problems met on shared hosting" (CageFS `/dev/fd`, Let's Encrypt 403, ModSecurity 406, AutoSSL off) and a rights/firewall step in the manual install.

## 0.24.3 — 2026-12-22

### Fixed
- Installs made with 0.24.0–0.24.1 could leave the Passenger `.htaccess` of the subdomain with rights 600: Apache could not read it and answered 403 to every request. Running the script again sets it to 644.

## 0.24.2 — 2026-12-22

### Fixed
- `install-cpanel.sh` created the subdomain folder with rights 700 (umask 077), so the web server answered 403 and Let's Encrypt could not validate the domain. The script now uses umask 022 (secrets keep 600/700) and sets the folder back to 755 when run again.

## 0.24.1 — 2026-12-22

### Fixed
- `install-cpanel.sh` stopped at once in the cPanel Terminal ("/dev/fd/62: No such file or directory"): the Terminal runs in CageFS, without `/dev/fd`, so the script no longer uses process substitution.

## 0.24.0 — 2026-12-22

### Added
- `scripts/install-cpanel.sh`: installs or updates remote mode on a cPanel account with "Setup Node.js App" (CloudLinux) in one command: subdomain, AutoSSL certificate, Node.js application, install and build, dedicated API token saved without being shown (and added to `connector_protection.token_names`), `remote-setup`, restart and check. Shows its plan and waits for a go-ahead; deletes nothing; skips what exists.
- `remote-setup --url=https://…` skips the address question.

## 0.23.0 — 2026-12-22

### Added
- Protection of the connector itself: `connector_protection_get` lists what belongs to the connector on the account (its folders, the document root and domain of its public address, declared API tokens). A guard, `confirmConnectorChange`, ready for the v2 write tools, refuses any change touching it unless the user allows it in the confirmation window, for that action only; `permissions_request` never covers it. New settings section `connector_protection` (`paths`, `domains`, `token_names`, `ask`); declared folders are also never readable.

## 0.22.0 — 2026-12-22

### Added
- Permission requests: `permissions_request`, `permissions_list`, `permissions_revoke`. When a profile hides tools, the AI can ask for more branches; only the user can accept, in their client's confirmation window (MCP elicitation). Duration chosen by the user: end of session (default), 15 min to 24 h, or "always" if ticked (saved in the settings file under `granted.toolsets`, mode 600). Requests stop for 10 minutes after 3 refusals. Turned off with `"permission_requests": false`. Not offered without a profile or in remote mode.

## 0.21.0 — 2026-12-22

### Added
- Tool profiles: `CPANEL_TOOLSETS` (or `toolsets` in the settings file) exposes only some profiles (`mail`, `web`, `ops`, `security`, `database`) or branches. The tool list sent to the AI goes from about 15,000 tokens to 1,200–6,400 tokens for one profile.

### Changed
- Shorter tool descriptions (−30 %), safety notes kept; tool annotations reduced to `readOnlyHint`.

## 0.20.1 — 2026-12-22

### Security
- `zod` updated from 3.25 to 4.6.7: fixes a memory exhaustion when validating very large arrays (GHSA-mrhx-c7xc-m3w5, availability only). The MCP SDK supports both versions; no change in tool behaviour.

## 0.20.0 — 2026-12-22

### Changed
- `diagnostics_scan`, `diagnostics_site_get`, `diagnostics_performance_get` (and `monitoring_status_get`) now always separate `observed` (facts seen, with evidence), `probable_causes` (supported by evidence), `hypotheses_to_verify` (plausible, not shown) and `not_checked` (what could not be seen, and why). Breaking for clients reading the former `findings`, `observations` and `hypotheses` fields.

### Added
- `php_compatibility_check`: target PHP version compared with the requirements declared by composer.json, composer.lock, WordPress, plugins and themes. The code is not analysed.
- `website_checks_run`, `website_checks_list`: custom checks after a change (status, redirect, text present or absent, response time, new log errors), savable by name.
- `backups_contents_check`: important files present (or missing, or empty) in the server backups.

## 0.19.0 — 2026-12-22

### Added (read-only, moved from the v2 plan to v1)
- `email_folders_list`: folders of a mailbox with message and unread counts (IMAP `LIST`/`STATUS`).
- `files_trash_list`: File Manager trash with the original path of each item.
- `git_deployments_list`: deployment history of the cPanel Git repositories.
- `cron_jobs_list`, `cron_email_get`: scheduled tasks and the address receiving their output. Passwords, tokens and keys in commands are masked.
- `ssh_keys_list`: public SSH keys with their SHA256 fingerprint; private keys are never requested.
- `calendars_list`, `calendars_events_list`, `calendars_events_get`, `contacts_books_list`, `contacts_list`, `contacts_get`: calendars and contacts over CalDAV/CardDAV, read-only (`PROPFIND`/`REPORT` only), with the mailbox password from the settings file.
- cPanel API 2 support in the client (read calls only), needed for cron jobs and SSH keys.
- Settings: `dav_host` / `dav_port` per mailbox.
- `CHANGELOG.md` and `SECURITY.md`.

## 0.18.1 — 2026-12-22
### Added
- Settings `pagination.enabled` and `pagination.ttl_minutes`.

## 0.18.0 — 2026-12-22
### Added
- `account_overview_get`: the whole account in one call.
- `files_read`: line ranges (`start_line`, `lines`) and search with context (`search`, `around`); partial reads accept files up to 2 MB.
- `since` for `errorlog_webserver_read` and `errorlog_suexec_read`.
- Long results are cut into pages read with `output_page_get` (kept in memory only, bound to the client that asked).

## 0.17.0 — 2026-12-22
### Added
- HTTP checks of the account's own websites with SSRF safeguards: `http_sites_check`, `http_url_get`, `security_headers_get`, `ssl_tls_get`.
- Diagnostics: `diagnostics_scan`, `diagnostics_site_get`, `diagnostics_performance_get`, `diagnostics_dependencies_get`.
- Monitoring on demand: `monitoring_status_get`, `monitoring_disk_get`, `monitoring_errors_get`.
- `website_structure_get`, `website_snapshot_take`, `website_snapshot_compare`.
- WordPress inventory: `wordpress_sites_list`, `wordpress_plugins_list`, `wordpress_themes_list`.
- `files_search`, `files_compare`, `security_permissions_list`, `backups_integrity_get`.
- `logs_access_analyze` with anonymised IP addresses and query strings dropped by default.
### Changed
- Documentation and tests use neutral example domains only.

## 0.16.0 — 2026-12-22
### Added
- Email authentication, routing, default address and delivery trace; contacts settings; calendar delegations; last login; directory privacy; hotlink protection; ModSecurity; directory indexes; FTP sessions; statistics reports; log archives and settings; PHP error logs; backup browsing; Passenger applications.
- `audit_security_get`: risks of the account ranked by severity.

## 0.15.0 — 2026-12-21
### Added
- Remote mode for every assistant: redirect presets (`claude`, `chatgpt`, `copilot`, `vscode`, `cursor`, `mistral`, `gemini`, `loopback`, `all`), exact and prefix rules, RFC 9207 `iss`, fixed access keys, manual OAuth clients, `remote-allow`.

## 0.14.0 — 2026-12-21
### Added
- Remote (HTTP) mode: OAuth 2.1 with PKCE, consent page protected by the owner password, rotating hashed tokens with reuse detection, optional IP allow list, Passenger entry point, `remote-setup` / `remote-status` / `remote-revoke`.

## 0.13.0 — 2026-12-21
### Added
- `mysql_remote_list`, `mysql_restrictions_get`.

## 0.1.0 – 0.12.0 — 2026-12-21
- First read-only server with automatic detection of the available tools: account, domains and redirects, shared document roots, SSL certificates and AutoSSL, MySQL databases and privileges, files (list, read, information) with a deny list, FTP accounts, Git repositories, email accounts, forwarders, auto-responders, mailing lists, filters, spam settings, email messages and attachments over IMAP (read-only), DNS zone, error logs, bandwidth, PHP versions and settings, Apache handlers and MIME types, error pages, backups, and `api_search` in the cPanel documentation.
