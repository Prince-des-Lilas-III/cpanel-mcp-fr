[← Retour au README](../README.fr.md) · [🇬🇧 Read in English](../en/development.md)

# Développement et feuille de route

## Développement

```bash
npm install
npm test      # compile puis teste contre un faux cPanel et un faux serveur IMAP (sans réseau)
```

## Feuille de route



### v2 — écriture, à activer explicitement

Les outils marqués `[v2]` dans l'[arbre des outils](tools.md) ne seront proposés que si vous les activez (par exemple `CPANEL_MODE=write`). Les suppressions et les envois demanderont une confirmation explicite, et les mots de passe générés resteront sur votre machine.

Pour l'envoi d'e-mails, tout passe par un brouillon : il est créé, modifié élément par élément (expéditeur, destinataires, objet, texte, signature, pièces jointes), relu avec `email_drafts_get`, puis envoyé avec `email_drafts_send` et `confirm`. Le brouillon reste visible dans le webmail. Les pièces jointes ajoutées depuis l'ordinateur ne peuvent venir que d'un dossier d'envoi dédié (`outbox.path`), jamais d'un chemin libre : l'IA ne peut pas joindre n'importe quel fichier de votre machine.

Pour SSH, le terminal et les tâches cron, chaque action sensible (autoriser une IP ou une clé, supprimer une clé, exécuter une commande, envoyer une saisie au terminal, créer ou modifier une tâche planifiée) sera confirmée par vous dans votre client MCP, grâce à la demande de confirmation du protocole MCP (*elicitation*) : le serveur affiche l'action exacte et attend votre réponse. Ce n'est pas un paramètre `confirm` que l'IA pourrait remplir elle-même. Si votre client ne sait pas afficher cette demande, ces outils refusent d'agir. Les clés privées restent sur votre ordinateur et ne sont jamais lues par l'IA.

Pour le DNS, chaque modification passera par `DNS::mass_edit_zone` avec le numéro de série actuel de la zone : si la zone a changé entre la lecture et l'écriture, cPanel refuse, ce qui évite d'écraser une autre modification. Le résultat affichera l'enregistrement avant et après.

En mode distant, les accords passent par une page du connecteur protégée par le mot de passe du propriétaire (l'IA rappelle l'outil avec le numéro d'accord) : c'est déjà ainsi que fonctionnent les outils d'écriture et le terminal.

Autres pistes : créer des sous-domaines, bases, utilisateurs MySQL et certificats ; profils d'hébergeurs (o2switch en premier).
