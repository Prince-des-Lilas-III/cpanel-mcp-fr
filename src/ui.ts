// Look of the connector's web pages (consent, approvals, management panel).
//
// Colours and typography of the hosting control panel family (dark slate bar, light grey background, white
// cards, blue actions, orange accent), WITHOUT any logo, product name or copy of a login page: every page says
// it is the MCP connector's page and that the hosting password must never be typed there.
// No script (the pages' Content-Security-Policy forbids them), no external font or image.

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const CSS = `
:root{--nav:#1c2b40;--nav2:#243650;--nav-line:#33465f;--bg:#f9f7f3;--card:#fff;--line:#dcdfe3;--text:#26364a;--muted:#6f7b88;
--accent:#f0682a;--accent-d:#d4561c;--link:#e0601f;--red:#c9302c;--red-bg:#fdf0ef;--green:#3c9a46;--green-bg:#eff8f0;--warn:#e69a17;--warn-bg:#fff7e6;--info:#1c2b40;--info-bg:#eef1f5}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font:14.5px/1.55 "Poppins","Lexend","Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--text)}
a{color:var(--link)}
.shell{display:grid;grid-template-columns:15.5rem 1fr;min-height:100vh}
.side{background:var(--nav);color:#fff;padding:1.6rem 1.1rem}
.brand{font-weight:600;font-size:1.25rem;letter-spacing:.01em;padding:0 .4rem 1.4rem}
.brand small{display:block;font-weight:400;font-size:.78rem;color:#aab6c4;margin-top:.15rem;word-break:break-all}
.side nav{display:flex;flex-direction:column;gap:.55rem}
.side nav a,.side nav button{display:block;color:#fff;text-decoration:none;padding:.7rem .9rem;border-radius:8px;border:1px solid var(--nav-line);background:transparent;
font:inherit;font-size:.92rem;text-align:left;cursor:pointer;width:100%}
.side nav a:hover,.side nav button:hover{background:var(--nav2)}
.side nav a.on{border-color:var(--accent);background:var(--nav2)}
.side nav form{margin:0}
.side nav .sep{height:1px;background:var(--nav-line);margin:.6rem 0}
.content{padding:1.8rem 2rem 2.5rem;max-width:62rem}
.solo{min-height:100vh;display:flex;flex-direction:column}
.solo .bar{background:var(--nav);color:#fff;padding:.9rem 1.3rem}
.solo .bar .brand{padding:0;font-size:1.1rem}
.solo main{flex:1;width:100%;max-width:40rem;margin:2.2rem auto 0;padding:0 1.1rem}
.solo main.narrow{max-width:26rem;margin-top:3.5rem}
h1{font-size:2rem;font-weight:300;margin:.1rem 0 1.1rem;color:var(--text);line-height:1.25}
h2{font-size:1.45rem;font-weight:300;margin:1.8rem 0 .7rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:4px;margin:0 0 1.2rem;overflow:hidden}
.card>.head{background:var(--nav);color:#fff;padding:.75rem 1.1rem;font-weight:500;font-size:.95rem}
.card>.body{padding:1.1rem 1.2rem}
.card>.body>h1:first-child{margin-top:0}
.note,.warn,.danger,.ok{padding:.75rem 1rem;border-radius:4px;margin:0 0 1rem;border:1px solid}
.note{background:var(--info-bg);border-color:#cfd7e1}
.warn{background:var(--warn-bg);border-color:#f3d39b}
.danger{background:var(--red-bg);border-color:#efc3c1}
.ok{background:var(--green-bg);border-color:#bfe0c3}
.note p,.warn p,.danger p,.ok p{margin:.25rem 0}
.err{color:var(--red);font-weight:600;margin:.5rem 0}
label{display:block;font-weight:600;font-size:.85rem;margin:1rem 0 .35rem}
label.check{font-weight:400;font-size:.92rem;display:flex;gap:.55rem;align-items:flex-start;margin:.55rem 0}
input[type=text],input[type=password],input[type=number],select,textarea{width:100%;padding:.5rem .65rem;font:inherit;color:var(--text);
background:#fff;border:1px solid #c9cfd6;border-radius:3px}
input[readonly]{background:#eef0f2;color:var(--muted)}
input[type=number]{width:8rem}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(240,104,42,.16)}
.actions{display:flex;gap:.6rem;flex-wrap:wrap;margin-top:1.3rem}
button,.btn{font:inherit;font-weight:500;padding:.55rem 1.1rem;border-radius:3px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer;
box-shadow:0 1px 2px rgba(0,0,0,.08)}
button:hover{background:var(--accent-d);border-color:var(--accent-d)}
button.secondary{background:#fff;color:var(--nav);border-color:var(--nav)}
button.secondary:hover{background:var(--info-bg)}
button.wide{width:100%}
button[disabled]{opacity:.5;cursor:default}
code{background:#f0f1f3;border:1px solid #e0e3e7;border-radius:3px;padding:0 .3rem;font-size:.86em}
pre{background:var(--nav);color:#eef2f6;border-radius:4px;padding:.8rem 1rem;white-space:pre-wrap;word-break:break-word;font-size:.85rem;margin:.6rem 0}
table{border-collapse:collapse;width:100%;background:transparent}
th{font-weight:600;font-size:.85rem;text-align:left;padding:.55rem .6rem;border-bottom:2px solid var(--nav)}
td{padding:.55rem .6rem;font-size:.88rem;vertical-align:top;border-bottom:1px solid #ebedf0}
tr:nth-child(even) td{background:#f3f2ee}
fieldset{border:1px solid var(--line);border-radius:4px;margin:0 0 1.2rem;padding:0 1.2rem 1.1rem;background:#fff;overflow:hidden;min-width:0}
legend{float:left;width:calc(100% + 2.4rem);background:var(--nav);color:#fff;padding:.7rem 1.1rem;font-weight:500;font-size:.95rem;margin:0 -1.2rem .5rem}
fieldset>legend+*{clear:both}
label input[type=number]{display:block;margin-top:.35rem}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:.45rem 1.4rem;margin:0}
dl.facts dt{font-weight:600;font-size:.85rem}dl.facts dd{margin:0}
.muted{color:var(--muted);font-size:.84rem}
.foot{color:var(--muted);font-size:.78rem;margin-top:2rem}
.solo .foot{max-width:40rem;margin:2rem auto 1.5rem;padding:0 1.1rem}
.md{background:#fff;border:1px solid var(--line);border-radius:4px;padding:.4rem 1.1rem .8rem;margin:.6rem 0 1rem;max-height:32rem;overflow:auto}
.md h3{font-size:1.15rem;font-weight:500;margin:1rem 0 .3rem;padding-bottom:.25rem;border-bottom:1px solid var(--line)}
.md h4{font-size:.95rem;font-weight:600;margin:.8rem 0 .25rem;color:var(--accent-d)}
.md ul{margin:.2rem 0 .5rem;padding-left:1.3rem}.md li{margin:.2rem 0}.md p{margin:.4rem 0}
.path-input{display:flex;align-items:stretch;border:1px solid var(--line);border-radius:3px;background:#fff;overflow:hidden}
.path-input:focus-within{border-color:var(--accent);box-shadow:0 0 0 2px rgba(240,104,42,.18)}
.path-input .root{background:#eef1f5;color:var(--muted);padding:.5rem .65rem;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.88rem;white-space:nowrap;border-right:1px solid var(--line);display:flex;align-items:center}
.path-input input[type=text]{border:0;border-radius:0;box-shadow:none;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.9rem;min-width:0}
.path-input input[type=text]:focus{box-shadow:none;outline:none}
.folders{border:1px solid var(--line);border-top:0;border-radius:0 0 3px 3px;background:#fbfaf7;max-height:15rem;overflow:auto}
.folders .where{font-size:.78rem;color:var(--muted);padding:.45rem .7rem;border-bottom:1px solid var(--line);font-family:ui-monospace,Menlo,Consolas,monospace;word-break:break-all}
.folders button{display:flex;align-items:center;gap:.5rem;width:100%;text-align:left;background:transparent;color:var(--text);border:0;border-bottom:1px solid #efece6;border-radius:0;padding:.45rem .7rem;font-weight:400;font-size:.9rem;font-family:ui-monospace,Menlo,Consolas,monospace}
.folders button:hover{background:#fff3ec;color:var(--accent-d)}
.folders button svg{flex:none;width:16px;height:16px;color:#8a96a6}
.folders .empty{padding:.5rem .7rem;font-size:.85rem;color:var(--muted)}
a.icon-link{display:inline-flex;align-items:center;justify-content:center;gap:.35rem;width:2.2rem;height:2.2rem;border:1px solid var(--line);border-radius:6px;color:var(--nav);background:#fff;position:relative;text-decoration:none}
a.icon-link:hover{border-color:var(--accent);color:var(--accent)}
a.icon-link svg{width:18px;height:18px}
a.icon-link .dot{position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:var(--accent);border:2px solid #fff}
ul.rules{margin:.4rem 0 0;padding-left:1.2rem}ul.rules li{margin:.3rem 0;font-size:.92rem}
.brand-row{display:flex;align-items:center;gap:.55rem;white-space:nowrap}
.shell .brand-row span{font-size:1.08rem}
.brand .logo{width:34px;height:34px;flex:none}
.solo .bar .brand .logo{width:28px;height:28px}
.brand .aff{font-weight:400;font-size:.72rem;line-height:1.35;color:#93a1b3;margin:.7rem 0 0;letter-spacing:0}
/* switches (checkboxes, no script) */
.switch{position:relative;display:inline-flex;align-items:center;gap:.55rem;cursor:pointer;font-weight:500;font-size:.9rem;margin:0}
.switch input{position:absolute;opacity:0;width:1px;height:1px}
.switch .knob{width:2.4rem;height:1.35rem;border-radius:1rem;background:#c9cfd8;position:relative;flex:none;transition:background .15s}
.switch .knob::after{content:"";position:absolute;top:.15rem;left:.15rem;width:1.05rem;height:1.05rem;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}
.switch input:checked+.knob{background:var(--accent)}
.switch input:checked+.knob::after{left:1.2rem}
.switch input:focus-visible+.knob{outline:2px solid var(--accent);outline-offset:2px}
.switch input:disabled+.knob{opacity:.45;cursor:not-allowed}
.switch.small .knob{width:2rem;height:1.1rem}.switch.small .knob::after{width:.8rem;height:.8rem}.switch.small input:checked+.knob::after{left:1.05rem}
.rights .master{display:flex;flex-wrap:wrap;gap:1rem 2rem;padding:.9rem 1rem;border:1px solid var(--line);border-radius:4px;background:#fff;margin:.4rem 0 1rem}
.rights .legend{display:flex;flex-wrap:wrap;gap:.4rem .9rem;font-size:.78rem;color:var(--muted);margin:0 0 .8rem}
.rights h3{font-size:1rem;font-weight:500;margin:1.2rem 0 .5rem;color:var(--nav)}
details.branch{border:1px solid var(--line);border-radius:4px;background:#fff;margin:0 0 .5rem}
details.branch>summary{display:flex;align-items:center;gap:.7rem;padding:.55rem .8rem;cursor:pointer;list-style:none}
details.branch>summary::-webkit-details-marker{display:none}
details.branch>summary::before{content:"▸";color:var(--muted);font-size:.8rem;width:.8rem}
details.branch[open]>summary::before{content:"▾"}
details.branch .bname{font-weight:600;flex:1}
details.branch .count{font-size:.78rem;color:var(--muted)}
.bbody{padding:.2rem .9rem .8rem 2.3rem;border-top:1px solid #efece6}
.sub{display:flex;align-items:flex-start;gap:.7rem;padding:.45rem 0;border-bottom:1px dashed #ece8e0}
.sub:last-child{border-bottom:0}
.sub .sname{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.82rem;min-width:8.5rem;padding-top:.12rem}
.chips{display:flex;flex-wrap:wrap;gap:.3rem;flex:1}
.chip{display:inline-flex;align-items:center;gap:.3rem;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.76rem;padding:.12rem .45rem;border-radius:3px;background:#eef1f5;color:var(--nav);border:1px solid #dde3ea}
.chip.w{background:#fff3ec;border-color:#f7d3bf}
.chip .tag{font-family:inherit;font-size:.68rem;padding:0 .3rem;border-radius:2px;background:#fff;border:1px solid currentColor}
.chip.off{opacity:.42;filter:grayscale(1)}
.chip.w .tag{color:var(--accent-d)}
/* greyed live while switches change (CSS :has, no script) */
details.branch:has(>summary input:not(:checked)) .bbody,
.sub:has(>.switch input:not(:checked)) .chips{opacity:.42;filter:grayscale(1)}
.rights:has(.sw-write input:not(:checked)) .chip.w,
.rights:has(.sw-terminal input:not(:checked)) .chip.t{opacity:.42;filter:grayscale(1)}
@media (max-width:760px){.shell{grid-template-columns:1fr}.side{padding:1rem}.brand{padding-bottom:.8rem}
.side nav{flex-direction:row;flex-wrap:wrap}.side nav a,.side nav button{width:auto;padding:.5rem .75rem}.side nav .sep{display:none}
.content{padding:1.3rem 1rem 2rem}h1{font-size:1.6rem}}
`;

export interface PageOptions {
  title: string;
  /** Connector address shown under its name */
  host?: string;
  /** Navigation links (management panel) */
  nav?: string;
  /** narrow = sign-in card, medium = forms, wide (default) = panel */
  width?: "narrow" | "medium" | "wide";
  head?: string;
}

/** Not affiliated: said under the logo and at the bottom of every page. */
export const NOT_AFFILIATED = "Projet indépendant et open source, non affilié à cPanel, L.L.C. ni à o2switch.";
const FOOT = `<p class="foot">Page du connecteur MCP. N'y tape jamais le mot de passe de ton hébergement : seul le mot de passe du propriétaire du connecteur est demandé ici.<br>${NOT_AFFILIATED} cPanel est une marque de cPanel, L.L.C.</p>`;

/** The project's own logo: two linked nodes (a connector), in the page colours. No third-party logo. */
export const LOGO = `<svg class="logo" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="9" fill="#f0682a"/><path d="M13 20h14" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="11" cy="20" r="5" fill="none" stroke="#fff" stroke-width="3"/><circle cx="29" cy="20" r="5" fill="#fff"/><path d="M29 11v-3M29 32v-3" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity=".7"/></svg>`;

/** A full page. With nav: side bar + content (management panel). Without: top bar + centred content. */
export function page(o: PageOptions, body: string): string {
  const head = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(o.title)} — Connecteur MCP</title>${o.head ?? ""}<style>${CSS}</style></head><body>`;
  const brand = `<div class="brand"><div class="brand-row">${LOGO}<span>Connecteur MCP</span></div>${o.host ? `<small>${esc(o.host)}</small>` : ""}${o.nav ? `<p class="aff">${esc(NOT_AFFILIATED)}</p>` : ""}</div>`;
  if (o.nav) {
    return `${head}<div class="shell"><aside class="side">${brand}${o.nav}</aside><div class="content">${body}${FOOT}</div></div></body></html>`;
  }
  return `${head}<div class="solo"><header class="bar">${brand}</header><main class="${o.width === "narrow" ? "narrow" : ""}">${body}</main>${FOOT}</div></body></html>`;
}

/** A block with a dark title bar, as in the reference pages. */
export function card(title: string, body: string): string {
  return `<div class="card">${title ? `<div class="head">${esc(title)}</div>` : ""}<div class="body">${body}</div></div>`;
}

/** User name + password fields, filled by password managers. */
export function credentials(username = "", focus = true): string {
  return `<label for="user">Utilisateur</label>
<input id="user" type="text" name="username" value="${esc(username)}" autocomplete="username" autocapitalize="none" spellcheck="false"${focus && !username ? " autofocus" : ""}>
<label for="pw">Mot de passe</label>
<input id="pw" type="password" name="password" autocomplete="current-password"${focus && username ? " autofocus" : ""}>`;
}

/** Message page (expired request, done…). */
export function messagePage(title: string, text: string, host?: string, kind: "note" | "ok" | "danger" = "note"): string {
  return page({ title, host, width: "medium" }, `<h1>${esc(title)}</h1><div class="${kind}"><p>${esc(text)}</p></div>`);
}

/**
 * Small Markdown renderer for the CHANGELOG shown before an update. The text comes from the repository, so it is
 * escaped first, then only a few marks become HTML: headings, lists, paragraphs, `code`, **bold**, *italics*.
 * Links stay text (label and address shown, nothing clickable): nothing in the file can add a tag or a script.
 */
export function renderMarkdown(lines: string[]): string {
  const inline = (t: string) =>
    esc(t)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)");
  const out: string[] = [];
  let list = false, para: string[] = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${para.join(" ")}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push("</ul>"); list = false; } };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const li = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (!line.trim()) { flushPara(); closeList(); continue; }
    if (h) { flushPara(); closeList(); out.push(h[1].length <= 2 ? `<h3>${inline(h[2])}</h3>` : `<h4>${inline(h[2])}</h4>`); continue; }
    if (li) { flushPara(); if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list && /^\s{2,}\S/.test(raw)) { out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`); continue; }
    closeList();
    para.push(inline(line.trim()));
  }
  flushPara(); closeList();
  return `<div class="md">${out.join("\n")}</div>`;
}

const FOLDER_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
const UP_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>`;
const HOME_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10"/></svg>`;
/** Icon of a connection's workspace (folder with sliders). */
export const WORKSPACE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3"/><path d="M3 7v10a2 2 0 0 0 2 2h7"/><path d="M16 15h6M16 19h6"/><circle cx="19" cy="15" r="1.3" fill="currentColor"/><circle cx="18" cy="19" r="1.3" fill="currentColor"/></svg>`;

/**
 * Folder field: the root (home folder) shown before it and fixed, suggestions that follow what is typed (datalist,
 * no script), and under it the sub-folders of the folder typed, each a button that opens it (the form is sent back
 * with "browse", nothing is saved).
 */
export function folderField(o: { name: string; id: string; value: string; root: string; folders: string[]; placeholder?: string }): string {
  const root = o.root.replace(/\/+$/, "") + "/";
  const cur = o.value.replace(/^\/+|\/+$/g, "");
  const prefix = cur ? cur + "/" : "";
  const children = o.folders.filter((f) => f.startsWith(prefix) && f.length > prefix.length && !f.slice(prefix.length).includes("/")).slice(0, 200);
  const known = !cur || o.folders.includes(cur);
  const parent = cur.includes("/") ? cur.slice(0, cur.lastIndexOf("/")) : "";
  const btn = (value: string, label: string, svg: string) => `<button type="submit" name="browse" value="${esc(value)}" formnovalidate>${svg}<span>${esc(label)}</span></button>`;
  return `<div class="path-input"><span class="root">${esc(root)}</span><input id="${esc(o.id)}" type="text" name="${esc(o.name)}" value="${esc(cur)}" list="${esc(o.id)}-list" placeholder="${esc(o.placeholder ?? "")}" autocomplete="off" spellcheck="false"></div>
<datalist id="${esc(o.id)}-list">${o.folders.slice(0, 1000).map((f) => `<option value="${esc(f)}"></option>`).join("")}</datalist>
<div class="folders"><div class="where">${esc(root + prefix)}${known ? "" : " — dossier introuvable"}</div>
${cur ? btn("", "Tout le dossier personnel", HOME_SVG) + btn(parent, parent ? `.. (${parent})` : ".. (dossier personnel)", UP_SVG) : ""}
${children.length ? children.map((f) => btn(f, f.slice(prefix.length) + "/", FOLDER_SVG)).join("") : `<div class="empty">${o.folders.length ? "Aucun sous-dossier." : "Liste des dossiers indisponible : tape le chemin."}</div>`}
</div>`;
}
