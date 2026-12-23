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
.brand-row span{font-size:1.15rem;font-weight:500;letter-spacing:.02em}
.brand .logo{height:26px;width:auto;flex:none}
.solo .bar .brand .logo{height:22px}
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
.progress{height:14px;border-radius:7px;background:#e6e9ee;overflow:hidden;margin:.6rem 0 .3rem}
.progress>span{display:block;height:100%;background:var(--accent);border-radius:7px;transition:width .6s}
.progress.running>span{background-image:linear-gradient(45deg,rgba(255,255,255,.28) 25%,transparent 25%,transparent 50%,rgba(255,255,255,.28) 50%,rgba(255,255,255,.28) 75%,transparent 75%);background-size:18px 18px;animation:stripes 1s linear infinite}
.progress.done>span{background:#2e9e57}.progress.failed>span{background:var(--red)}
@keyframes stripes{from{background-position:0 0}to{background-position:18px 0}}
@media (prefers-reduced-motion:reduce){.progress.running>span{animation:none}}
.pct{font-weight:600;font-size:.9rem;margin:.2rem 0 .8rem}
ul.steps{list-style:none;padding:0;margin:0}
ul.steps li{display:flex;gap:.6rem;align-items:center;padding:.3rem 0;font-size:.92rem}
ul.steps .ic{width:1.2rem;text-align:center;font-weight:700}
ul.steps li.done .ic{color:#2e9e57}ul.steps li.running .ic{color:var(--accent)}ul.steps li.failed .ic{color:var(--red)}
ul.steps li.waiting{color:var(--muted)}
table.hist td{vertical-align:top;font-size:.86rem}
table.hist code{font-size:.78rem;word-break:break-all}
.badge{display:inline-block;padding:.05rem .45rem;border-radius:3px;font-size:.76rem;font-weight:600;border:1px solid}
.badge.ok{background:var(--green-bg);border-color:#bfe0c3;color:#226b3c}.badge.note{background:var(--info-bg);border-color:#cfd7e1}
.badge.warn{background:var(--warn-bg);border-color:#f3d39b}.badge.danger{background:var(--red-bg);border-color:#efc3c1;color:var(--red)}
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

/** The project's logo ("MCP", by the project's author), orange on the dark bar. */
export const LOGO = `<svg class="logo" viewBox="0 0 1208 330" role="img" aria-label="MCP"><g fill="#FF6C1A"><path d="M88.4 0.0L433.4 0.0C502.5 0.0 543.4 56.0 524.9 125.0L477.0 304.0C473.1 318.4 458.4 330.0 444.0 330.0L416.0 330.0C401.6 330.0 393.1 318.4 397.0 304.0L445.7 122.0C451.9 98.8 438.2 80.0 415.0 80.0L342.0 80.0L282.0 304.0C278.1 318.4 263.4 330.0 249.0 330.0L221.0 330.0C206.6 330.0 198.1 318.4 202.0 304.0L262.0 80.0L147.0 80.0L87.0 304.0C83.1 318.4 68.4 330.0 54.0 330.0L26.0 330.0C11.6 330.0 3.1 318.4 7.0 304.0Z"/><path d="M559.9 125.0C578.4 56.0 649.4 0.0 718.4 0.0L878.4 0.0L867.2 42.0C861.5 63.0 840.0 80.0 819.0 80.0L697.0 80.0C672.1 80.0 646.6 100.1 639.9 125.0L618.5 205.0C611.8 229.9 626.6 250.0 651.4 250.0L785.4 250.0C799.8 250.0 808.3 261.6 804.5 276.0L790.0 330.0L630.0 330.0C561.0 330.0 520.0 274.0 538.5 205.0Z"/><path d="M893.2 38.0C898.9 17.0 920.4 0.0 941.4 0.0L1103.4 0.0C1166.9 0.0 1204.6 51.5 1187.6 115.0L1187.1 117.0C1170.1 180.5 1104.8 232.0 1041.3 232.0L953.3 232.0L964.5 190.0C970.1 169.0 991.7 152.0 1012.7 152.0L1061.7 152.0C1081.6 152.0 1102.0 135.9 1107.3 116.0L1107.3 116.0C1112.7 96.1 1100.9 80.0 1081.0 80.0L962.0 80.0L905.2 292.0C899.6 313.0 878.0 330.0 857.0 330.0L815.0 330.0Z"/></g></svg>`;
/** Square icon of the browser tab (white on orange, by the project's author), as a data URI. */
export const FAVICON = "data:image/png;base64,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";

/** A full page. With nav: side bar + content (management panel). Without: top bar + centred content. */
export function page(o: PageOptions, body: string): string {
  const head = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><link rel="icon" href="${FAVICON}"><title>${esc(o.title)} — Connecteur MCP</title>${o.head ?? ""}<style>${CSS}</style></head><body>`;
  const brand = `<div class="brand"><div class="brand-row">${LOGO}<span>Connecteur</span></div>${o.host ? `<small>${esc(o.host)}</small>` : ""}${o.nav ? `<p class="aff">${esc(NOT_AFFILIATED)}</p>` : ""}</div>`;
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
