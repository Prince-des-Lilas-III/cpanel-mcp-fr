[← Back to the README](../../README.md) · [🇫🇷 Lire en français](../fr/development.md)

# Development and roadmap

## Development

```bash
npm install
npm test      # builds, then runs tests against a fake cPanel and a fake IMAP server (no network)
```

## Roadmap



### v2 — write operations, opt-in

Tools marked `[v2]` in the [tree of tools](tools.md) will only be exposed if you enable them (e.g. `CPANEL_MODE=write`). Deletions and sending will require explicit confirmation, and generated passwords will stay on your machine.

For email, sending always goes through a draft: it is created, edited one element at a time (sender, recipients, subject, text, signature, attachments), reviewed with `email_drafts_get`, then sent with `email_drafts_send` and `confirm`. The draft stays visible in webmail. Attachments added from the computer can only come from a dedicated outbox folder (`outbox.path`), never from a free path: the AI cannot attach any file of your machine.

For SSH, the terminal and cron jobs, every sensitive action (allowing an IP or a key, deleting a key, running a command, sending input to the terminal, creating or changing a scheduled task) will be confirmed by you in your MCP client, through MCP's confirmation request (*elicitation*): the server shows the exact action and waits for your answer. It is not a `confirm` parameter the AI could fill in itself. If your client cannot show that request, these tools refuse to act. Private keys stay on your computer and are never read by the AI.

For DNS, every change will go through `DNS::mass_edit_zone` with the zone's current serial number: if the zone changed between reading and writing, cPanel refuses, so no other change is overwritten. Results will show the record before and after.

In remote mode, approvals go through a page of the connector protected by the owner password (the AI calls again with the approval id); this is how the write tools and the terminal already work there.

Other ideas: create subdomains, databases, MySQL users and certificates; host profiles (o2switch first).
