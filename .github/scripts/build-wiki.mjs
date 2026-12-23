// Builds the GitHub wiki pages from README.md, CHANGELOG.md and docs/ (used by .github/workflows/wiki.yml).
// Usage: node .github/scripts/build-wiki.mjs <output folder>
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

const out = process.argv[2];
if (!out) throw new Error("Usage: node .github/scripts/build-wiki.mjs <output folder>");
const repo = process.env.GITHUB_REPOSITORY || "Prince-des-Lilas-III/cpanel-mcp-fr";
const blob = `https://github.com/${repo}/blob/main/`;
const raw = `https://raw.githubusercontent.com/${repo}/main/`;

// docs/<language>/<file>.md → [wiki page, label in the side menu]
const languages = {
  fr: {
    title: "🇫🇷 Français", home: ["docs/README.fr.md", "Accueil"],
    pages: {
      installation: ["Installation-FR", "Installation"],
      remote: ["Mode-distant", "Mode distant"],
      tools: ["Outils", "Outils"],
      permissions: ["Droits-et-panneau", "Droits et panneau"],
      configuration: ["Configuration-FR", "Configuration"],
      development: ["Developpement", "Développement"],
    },
  },
  en: {
    title: "🇬🇧 English", home: ["README.md", "Home"],
    pages: {
      installation: ["Installation", "Installation"],
      remote: ["Remote-mode", "Remote mode"],
      tools: ["Tools", "Tools"],
      permissions: ["Rights-and-panel", "Rights and panel"],
      configuration: ["Configuration", "Configuration"],
      development: ["Development", "Development"],
    },
  },
};

const pages = new Map(); // source file → wiki page
const menu = [];
for (const [lang, { title, home, pages: list }] of Object.entries(languages)) {
  pages.set(home[0], home[1]);
  const lines = [`**${title}**`, "", `- [${home[1]}](${home[1]})`];
  for (const [file, [page, label]] of Object.entries(list)) {
    pages.set(`docs/${lang}/${file}.md`, page);
    lines.push(`- [${label}](${page})`);
  }
  // A new page must be added to the list above, or it would be missing from the wiki without notice.
  for (const f of readdirSync(`docs/${lang}`)) {
    if (f.endsWith(".md") && !pages.has(`docs/${lang}/${f}`)) throw new Error(`docs/${lang}/${f} is not listed in build-wiki.mjs`);
  }
  menu.push(lines.join("\n"));
}

pages.set("CHANGELOG.md", "Changelog");
menu.push("- [Changelog](Changelog)");

mkdirSync(out, { recursive: true });
for (const [source, page] of pages) {
  const text = readFileSync(source, "utf8")
    .replace(/\]\(([^)\s]+)\)/g, (link, url) => {
      if (/^(https?:|mailto:|#)/.test(url)) return link;
      const [path, anchor] = url.split("#");
      const target = posix.normalize(posix.join(posix.dirname(source), path));
      if (!existsSync(target)) throw new Error(`${source}: broken link ${url}`);
      return `](${pages.get(target) ?? blob + target}${anchor ? `#${anchor}` : ""})`;
    })
    .replace(/src="[./]*assets\//g, `src="${raw}assets/`)
    // The wiki shows the page name as the title: drop the first one.
    .replace(/^# .*\n\n/m, "");
  writeFileSync(join(out, `${page}.md`), text);
}
writeFileSync(join(out, "_Sidebar.md"), `${menu.join("\n\n")}\n`);
console.log(`${pages.size} pages written to ${out}`);
