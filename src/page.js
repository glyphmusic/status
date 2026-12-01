// The HTML page. Look copied from the site's reading pages
// (glyph-server/crates/glyph-server-core/src/site/panel.css + glow.js): the
// app's Settings window on the glow background, flat, Inter, one pink accent.
// client.js.txt draws the live part from the embedded JSON and keeps it fresh;
// without JavaScript a plain list is shown instead.

import GLOW_JS from "./glow.js.txt";
import CLIENT_JS from "./client.js.txt";

const OVERALL = {
  ok: "Everything works",
  partial: "Some parts have problems",
  major: "Glyph is down right now",
  unknown: "First check is running",
};
const STATE = { up: "Works", slow: "Slow", down: "Down", unknown: "Not checked yet" };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// For browsers without JavaScript: the same facts as plain text.
function plain(st) {
  const list = st.messages || (st.message ? [st.message] : []);
  const msg = list.map((m) => `<div class="note ${esc(m.level)}"><div>${m.service_names && m.service_names.length ? `<div class="nt">${esc(m.service_names.join(", "))}</div>` : ""}<p>${esc(m.text)}</p></div></div>`).join("");
  const rows = st.services.map((s) => {
    const shown = s.shown_state || s.state;
    const own = s.message && !s.message.for_all ? `<div class="smsg ${esc(s.message.level)}">${esc(s.message.text)}</div>` : "";
    return `<div class="svc"><div class="srow"><div class="l"><span class="lab">${esc(s.name)}</span><span class="st">${esc(s.description)}</span></div><div class="c"><span class="chip ${shown}"><i class="dot"></i>${STATE[shown] || shown}</span></div></div>${own}</div>`;
  }).join("");
  return `<div class="overall ${st.overall}"><i class="dot"></i><span>${OVERALL[st.overall]}</span></div>${msg}<div class="sl">Parts of Glyph</div><div class="rows">${rows}</div>`;
}

export function renderPage(st) {
  const json = JSON.stringify(st).replace(/</g, "\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Status · Glyph</title>
<meta name="description" content="Is Glyph working? Live checks of the website, server, MCP, docs, app updates and plugins.">
<meta name="theme-color" content="#030303">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;700&display=swap">
<style>${CSS}</style>
</head>
<body>
<canvas class="bgfx" id="glow" aria-hidden="true"></canvas><canvas class="bgfx" id="ascii" aria-hidden="true"></canvas>
<header class="titlebar"><a class="logo" href="/">glyph <span>status</span></a><nav class="tnav" aria-label="Site"><a href="https://glyph.my/">Website</a><a href="https://docs.glyph.my/">Docs</a></nav></header>
<div class="win">
<main class="content">
  <h1 class="title">Glyph status</h1>
  <div id="live"><noscript>${plain(st)}</noscript></div>
  <footer class="foot">
    <span>This page runs apart from the rest of Glyph, so it stays up when the rest is down.</span>
    <span><a href="/api">API</a> · <a href="https://glyph.my/">glyph.my</a></span>
  </footer>
</main>
</div>
<script type="application/json" id="data">${json}</script>
<script>
${GLOW_JS}
glyphGlow(document.getElementById("glow"), document.getElementById("ascii"), 44).palette(0x6a2a5e, 0xd291c4, 0xf3d6ec);
${CLIENT_JS}
</script>
</body>
</html>`;
}

const CSS = `
:root {
  --bg: #030303; --text: rgba(242, 242, 242, 1); --dim: rgba(242, 242, 242, .72);
  --hover: rgba(255, 255, 255, .06); --pink: #ff5fd2;
  --ok: hsl(145 50% 55%); --warn: hsl(40 90% 62%); --bad: hsl(0 75% 64%);
  --font: Inter, system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: "JetBrains Mono", Consolas, "Cascadia Mono", Menlo, monospace;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; color: var(--text); font: 13.5px/1.45 var(--font); -webkit-font-smoothing: antialiased; }
a { color: inherit; text-decoration: none; }
.mono { font-family: var(--mono); font-variant-ligatures: none; }
.ic { display: block; flex: none; width: 16px; height: 16px; }
.bgfx { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -2; pointer-events: none; }
#ascii { z-index: -1; }

.titlebar { height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 12px 0 20px; }
.logo { font: 700 15px var(--mono); color: var(--pink); }
.logo span { font-weight: 400; color: rgba(255, 255, 255, .55); }
.tnav { display: flex; align-items: center; gap: 2px; }
.tnav a { height: 30px; padding: 0 10px; display: inline-flex; align-items: center; border-radius: 8px; font-size: 12.5px; font-weight: 500; color: var(--dim); transition: background-color .12s ease-out, color .12s ease-out; }
.tnav a:hover { background: var(--hover); color: var(--text); }

.win { max-width: 760px; margin: 6px auto 24px; padding: 8px; border-radius: 16px; background: #141414; }
.content { border-radius: 12px; background: #0c0c0c; padding: 22px 28px 28px; }
.title { margin: 0 0 16px; font-size: 17px; line-height: 1.35; font-weight: 600; color: #fff; }
.subt { margin: 12px 0 0; font-size: 13px; line-height: 1.5; color: rgba(255, 255, 255, .55); }
.sl { padding: 22px 0 2px; font-size: 12px; font-weight: 600; color: rgba(255, 255, 255, .45); }

.dot { display: inline-block; flex: none; width: 8px; height: 8px; border-radius: 50%; background: rgba(255, 255, 255, .3); }
.overall { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-radius: 12px; background: #161618; font-size: 15px; font-weight: 600; color: #fff; }
.overall .dot { width: 10px; height: 10px; }
.overall.ok .dot, .chip.up .dot { background: var(--ok); }
.overall.partial .dot, .chip.slow .dot { background: var(--warn); }
.overall.major .dot, .chip.down .dot { background: var(--bad); }

.note { display: flex; gap: 12px; margin-top: 8px; padding: 14px 18px; border-radius: 12px; background: #161618; }
.note .ic { margin-top: 2px; color: var(--pink); }
.note.issue .ic { color: var(--warn); }
.note.down .ic { color: var(--bad); }
.note .nt { font-size: 12.5px; color: rgba(255, 255, 255, .55); }
.note p { margin: 3px 0 0; font-size: 14px; line-height: 22px; color: rgba(255, 255, 255, .88); white-space: pre-line; overflow-wrap: anywhere; }
.note a { color: #fff; text-decoration: underline; text-decoration-color: rgba(255, 255, 255, .3); text-underline-offset: 3px; }
.note a:hover { text-decoration-color: var(--pink); }

/* A message about just this part, under its row. */
.smsg { margin-top: 10px; padding: 9px 12px; border-radius: 8px; background: #161618; font-size: 13px; line-height: 1.5; color: rgba(255, 255, 255, .85); white-space: pre-line; overflow-wrap: anywhere; }
.smsg .tl { display: block; font-size: 11.5px; color: var(--pink); }
.smsg.issue .tl { color: var(--warn); }
.smsg.down .tl { color: var(--bad); }
.smsg a { color: #fff; text-decoration: underline; text-decoration-color: rgba(255, 255, 255, .3); text-underline-offset: 3px; }

.rows > * + * { border-top: 1px solid rgba(255, 255, 255, .06); }
.svc { padding: 14px 0 12px; }
.srow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 24px; }
.srow .l { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 200px; }
.lab { font-size: 14px; font-weight: 500; color: #fff; }
.st { font-size: 12.5px; color: rgba(255, 255, 255, .55); }
.srow .c { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px 10px; margin-left: auto; }
.why { font: 11.5px var(--mono); color: rgba(255, 255, 255, .45); }
.chip { height: 24px; padding: 0 9px; display: inline-flex; align-items: center; gap: 7px; border-radius: 6px; background: rgba(255, 255, 255, .07); font-size: 12.5px; color: rgba(255, 255, 255, .85); white-space: nowrap; }
.chip time { color: rgba(255, 255, 255, .55); }
.bars { display: flex; gap: 2px; height: 22px; margin-top: 12px; }
.b { flex: 1; min-width: 0; border-radius: 2px; background: rgba(255, 255, 255, .07); }
.b.up { background: hsl(145 45% 45% / .75); }
.b.slow { background: var(--warn); }
.b.down { background: var(--bad); }
.axis { display: flex; justify-content: space-between; margin-top: 6px; font-size: 11.5px; color: rgba(255, 255, 255, .4); }
.axis .mono { color: rgba(255, 255, 255, .65); }

footer.foot { margin: 28px 0 0; padding: 16px 0 0; border-top: 1px solid rgba(255, 255, 255, .06); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 16px; font-size: 12px; color: rgba(255, 255, 255, .45); }
footer.foot a { color: rgba(255, 255, 255, .55); transition: color .12s; }
footer.foot a:hover { color: #fff; }

.upd { color: rgba(255, 255, 255, .4); }
.upd.stale { color: var(--warn); }
/* Refresh: a small text button (site .tbtn), waits longer after each press. */
.rf { margin-left: 2px; padding: 2px 8px; border: 0; border-radius: 6px; background: rgba(255, 255, 255, .07); font: inherit; font-size: 12.5px; color: rgba(255, 255, 255, .85); cursor: pointer; transition: background-color .12s, color .12s; }
.rf:hover:not(:disabled) { background: rgba(255, 255, 255, .12); color: #fff; }
.rf:disabled { background: none; color: rgba(255, 255, 255, .4); cursor: default; }

/* Bars: hover (or tap) one for its half hour. A pink line under a bar means
   the owner's message was up then. */
.bars { cursor: default; padding-bottom: 4px; touch-action: manipulation; }
.b { position: relative; transition: filter .12s ease-out; }
.b.on { filter: brightness(1.45); }
.b.none.on { background: rgba(255, 255, 255, .18); filter: none; }
.b.inc::after { content: ""; position: absolute; left: 0; right: 0; bottom: -4px; height: 2px; border-radius: 1px; background: var(--pink); }

/* Tooltip: solid card like the app's menus, no border or shadow. */
.tip { position: fixed; z-index: 20; max-width: 260px; padding: 9px 11px; border-radius: 8px; background: #26262b; font-size: 12.5px; line-height: 1.45; color: rgba(255, 255, 255, .85); pointer-events: none; }
.tip .tt { color: #fff; font-weight: 500; }
.tip .ts { display: flex; align-items: center; gap: 7px; margin-top: 4px; }
.tip .ts .why { margin-left: 2px; }
.tip .td { margin-top: 2px; color: rgba(255, 255, 255, .6); }
.tip .td .mono { color: rgba(255, 255, 255, .85); font-size: 12px; }
.tip .dot.up { background: var(--ok); }
.tip .dot.slow { background: var(--warn); }
.tip .dot.down { background: var(--bad); }
.tip .ti { margin-top: 7px; padding-top: 7px; border-top: 1px solid rgba(255, 255, 255, .08); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
.tip .tl { display: block; font-size: 11.5px; color: var(--pink); }
.tip .ti.issue .tl { color: var(--warn); }
.tip .ti.down .tl { color: var(--bad); }

@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
@media (max-width: 860px) {
  .win { margin: 4px 6px 16px; padding: 6px; border-radius: 14px; }
  .content { padding: 18px 16px 22px; }
}
@media (max-width: 560px) {
  .titlebar { padding: 0 6px 0 14px; }
  .bars { gap: 1px; height: 20px; }
  .b { border-radius: 1px; }
}
`;
