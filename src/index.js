// status.glyph.my: checks the parts of Glyph every 5 minutes (cron) and shows
// the result. Runs apart from the `server` Worker, so it stays up when that
// one is down. KV keys: "status" (last results + 24 h history, written by the
// cron) and "message" (the owner's note, written by scripts/say.mjs).

import { SERVICES, runChecks } from "./checks.js";
import { renderPage, renderLive } from "./page.js";
import ico from "./glyph.ico";

const HISTORY = 288; // 24 h of 5-minute runs
const RANK = { up: 0, slow: 1, down: 2 };
const CODE = { up: "u", slow: "s", down: "d" };

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(check(env));
  },

  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });

    if (url.pathname === "/favicon.ico") {
      return new Response(ico, { headers: { "content-type": "image/x-icon", "cache-control": "public, max-age=604800" } });
    }
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    const status = await load(env);
    if (url.pathname === "/api/status" || url.pathname === "/api/status/") {
      return new Response(JSON.stringify(status, null, 2), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        },
      });
    }
    if (url.pathname === "/") {
      const live = url.searchParams.has("live");
      const body = live ? renderLive(status) : renderPage(status);
      return new Response(body, {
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
  const history = [...(old.history || []), { t: now, s: Object.fromEntries(results.map((r) => [r.id, CODE[r.state]])) }].slice(-HISTORY);
  await env.STATUS.put("status", JSON.stringify({ checked_at: now, services, history }));
}

// The public shape, also served as /api/status for the app.
async function load(env) {
  const [stored, message] = await Promise.all([env.STATUS.get("status", "json"), env.STATUS.get("message", "json")]);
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

  let worst = 0;
  for (const s of services) worst = Math.max(worst, RANK[s.state] ?? 0);
  let overall = !stored ? "unknown" : services.every((s) => s.state === "down") ? "major" : worst > 0 ? "partial" : "ok";
  const msg = message && message.text ? { text: String(message.text), level: message.level || "info", since: message.since || null } : null;
  if (msg && msg.level === "down") overall = "major";
  else if (msg && msg.level === "issue" && (overall === "ok" || overall === "unknown")) overall = "partial";

  return {
    overall,
    checked_at: stored ? stored.checked_at : null,
    message: msg,
    services,
    history_from: history.length ? history[0].t : null,
    history_step_minutes: 5,
  };
}
