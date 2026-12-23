# Security policy

cpanel-mcp-fr gives an AI assistant access to a cPanel account. Security problems are taken seriously.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Use GitHub's private form: **Security** tab of this repository → **Report a vulnerability**. Only the maintainer sees the report.

Please include:
- the version (`capabilities_get` shows it) and the mode (local `stdio` or remote HTTP);
- the steps to reproduce, and what an attacker could do;
- **never a real API token, password, mailbox password or private key**: use fake values.

You will get an answer as soon as possible. Once a fix is published, the report can be made public, with credit if you wish.

## Supported versions

Only the latest version receives security fixes. Update with `git pull && npm ci && npm run build` in the install folder (local or server), or from the **Mises à jour** page of the management panel on a server install.

## What counts as a vulnerability

For example:
- a way to read a path of the deny list (`.env`, keys, `wp-config.php`…) or a file outside the home directory;
- a way to make a tool change something on the account while writing is off for that connection, outside its working folder, or without the user's approval when approval is required (connector, terminal, actions that open access, non-simple tools);
- in remote mode: getting access without the owner password, reusing or stealing tokens, registering an unauthorised redirect address, bypassing the IP allow list, or reading another client's result pages;
- HTTP checks reaching an internal or non-account address (SSRF, DNS rebinding);
- a secret (token, password, private key, cron password) reaching the AI or a log.

Prompt injection through content the server returns (emails, events, contact notes, web pages) is a known limit of AI assistants: such content is marked as untrusted. A way to turn it into an action the user did not approve is in scope.

## Design commitments

- Read-only by default; writing and the terminal must be turned on explicitly, per connection. Changes are approved by the user (confirmation window in local mode, page protected by the owner password in remote mode); only if the user allows it do simple changes run without asking, and never those touching the connector, the terminal or opening access.
- Every change carries a reason and is written to the history (date and time, connection, action, target, reason, outcome), without passwords or tokens.
- The AI never deploys its own code: updates are installed by the owner from the panel.
- Passwords are generated locally and never shown; private keys never go through the AI.
- Secrets stay in the local settings file (mode 600) or environment variables, never in tool results.
- In remote mode, tokens are stored hashed and can be revoked at once with `remote-revoke`.

---

# Politique de sécurité (français)

**Ne signalez pas une faille dans une issue publique.** Utilisez le formulaire privé de GitHub : onglet **Security** → **Report a vulnerability**. Indiquez la version, le mode (local ou distant) et les étapes pour reproduire, **sans jamais joindre de vrai jeton, mot de passe ou clé privée**. Seule la dernière version reçoit les correctifs de sécurité.
