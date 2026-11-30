// status.glyph.my: checks the parts of Glyph every 5 minutes (cron) and shows
// the result. Runs apart from the `server` Worker, so it stays up when that
// one is down. KV keys:
//   "status"    last results + 24 h of checks (written by the cron)
//   "incidents" the owner's messages, open and past (scripts/say.mjs, clear.mjs)
//   "message"   older single message; only read until say/clear replace it

import { SERVICES, runChecks } from "./checks.js";
import { renderPage } from "./page.js";
import ico from "./glyph.ico";

const HISTORY = 288; // 24 h of 5-minute runs
const RANK = { up: 0, slow: 1, down: 2 };
const CODE = { up: "u", slow: "s", down: "d" };
// The page asks every 5 min (and on its refresh button, which waits longer
// after each press); the app at start and every 30 min. One answer per
// Cloudflare location is shared for 15 s, so many readers cost few KV reads.
// Every request still counts against the account's 100k free Worker requests
// a day, which the server shares.
const SHARE_S = 15;
// KV keeps a read at the edge this long (30 s is the shortest it allows), so
// say/clear show up within about a minute.
const KV_TTL = 30;

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(check(env));
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });

    if (url.pathname === "/favicon.ico") {
      return new Response(ico, { headers: { "content-type": "image/x-icon", "cache-control": "public, max-age=604800" } });
    }
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    if (url.pathname === "/api/status" || url.pathname === "/api/status/") {
      const json = await shared(env, ctx);
      return new Response(json, {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        },
      });
    }
    if (url.pathname === "/") {
      const status = JSON.parse(await shared(env, ctx));
      return new Response(renderPage(status), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        },
      });
    }
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

// The JSON of /api/status, shared for a few seconds per location.
async function shared(env, ctx) {
  const cache = caches.default;
  const key = new Request("https://status.glyph.my/__shared/status.json");
  const hit = await cache.match(key);
  if (hit) return hit.text();
  const json = JSON.stringify(await load(env), null, 1);
  ctx.waitUntil(cache.put(key, new Response(json, { headers: { "content-type": "application/json", "cache-control": `public, max-age=${SHARE_S}` } })));
  return json;
}

// Runs every check and writes one KV key (the free plan allows 1000 writes a day).
async function check(env) {
  const now = new Date().toISOString();
  const results = await runChecks();
  const old = (await env.STATUS.get("status", "json")) || { services: {}, history: [] };
  const services = {};
  for (const r of results) {
    const prev = old.services[r.id];
    services[r.id] = {
      state: r.state,
      note: r.note || "",
      ms: r.ms,
      since: prev && prev.state === r.state ? prev.since : now,
    };
  }
  const run = { t: now, s: {}, m: {}, n: {} };
  for (const r of results) {
    run.s[r.id] = CODE[r.state];
    if (r.ms != null) run.m[r.id] = r.ms;
    if (r.state !== "up" && r.note) run.n[r.id] = r.note;
  }
  const history = [...(old.history || []), run].slice(-HISTORY);
  await env.STATUS.put("status", JSON.stringify({ checked_at: now, services, history }));
}

// The owner's messages, newest first: { start, end, level, text, updates }.
async function incidents(env) {
  const list = await env.STATUS.get("incidents", { type: "json", cacheTtl: KV_TTL });
  if (Array.isArray(list)) return list;
  // Before say/clear kept a history there was one "message" key.
  const m = await env.STATUS.get("message", { type: "json", cacheTtl: KV_TTL });
  if (!m || !m.text) return [];
  const t = m.since || new Date().toISOString();
  return [{ start: t, end: null, updates: [{ t, level: m.level || "info", text: String(m.text) }] }];
}

// The public shape, also served as /api/status for the app.
async function load(env) {
  const [stored, past] = await Promise.all([env.STATUS.get("status", "json"), incidents(env)]);
  const history = (stored && stored.history) || [];
  const services = SERVICES.map((svc) => {
    const s = stored && stored.services[svc.id];
    const runs = history.map((h) => h.s[svc.id]).filter(Boolean);
    const good = runs.filter((c) => c !== "d").length;
    return {
      id: svc.id,
      name: svc.name,
      description: svc.desc,
      state: s ? s.state : "unknown",
      note: s ? s.note : "",
      since: s ? s.since : null,
      response_ms: s ? s.ms : null,
      uptime_24h: runs.length ? Math.round((good / runs.length) * 1000) / 10 : null,
      // One letter per check, oldest first: u = works, s = slow, d = down, - = not checked.
      history_24h: history.map((h) => h.s[svc.id] || "-").join(""),
    };
  });

  const list = past
    .filter((i) => i && i.start && Array.isArray(i.updates) && i.updates.length)
    .map((i) => {
      const last = i.updates[i.updates.length - 1];
      return { start: i.start, end: i.end || null, level: last.level || "info", text: String(last.text), updates: i.updates };
    })
    .sort((a, b) => (a.start < b.start ? 1 : -1));
  const open = list.find((i) => !i.end);
  const msg = open ? { text: open.text, level: open.level, since: open.start, updated: open.updates[open.updates.length - 1].t } : null;

  let worst = 0;
  for (const s of services) worst = Math.max(worst, RANK[s.state] ?? 0);
  let overall = !stored ? "unknown" : services.every((s) => s.state === "down") ? "major" : worst > 0 ? "partial" : "ok";
  if (msg && msg.level === "down") overall = "major";
  else if (msg && msg.level === "issue" && (overall === "ok" || overall === "unknown")) overall = "partial";

  return {
    overall,
    checked_at: stored ? stored.checked_at : null,
    message: msg,
    services,
    // Every check of the last 24 h, oldest first: s = state letter, m = answer time in ms, n = why (if not fine).
    checks: history.map((h) => ({ t: h.t, s: h.s, m: h.m || {}, n: h.n || {} })),
    incidents: list,
    history_from: history.length ? history[0].t : null,
    history_step_minutes: 5,
  };
}
