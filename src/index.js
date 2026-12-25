// status.glyph.my: checks the parts of Glyph every 5 minutes (cron) and shows
// the result. Runs apart from the `server` Worker, so it stays up when that
// one is down. KV keys:
//   "status"    last results + 24 h of checks (written by the cron)
//   "incidents" the owner's messages, open and past (POST /api/admin/messages,
//               used by scripts/say.mjs and clear.mjs)
//   "message"   older single message; only read until a new message replaces it
//   "announcements" messages the app shows as a dialog to everyone who has not
//               seen them yet (POST /api/admin/announcements)
// Open pages stay connected to the Durable Object `Live` (GET /api/live, a
// WebSocket) and get every new status at once: after each check and right
// after a message is posted, changed or taken down.

import { DurableObject } from "cloudflare:workers";
import { SERVICES, GROUPS, runChecks } from "./checks.js";
import { renderPage } from "./page.js";
import ico from "./glyph.ico";

const HISTORY = 288; // 24 h of 5-minute runs
const ARCHIVE_DAYS = 7; // kept in the Durable Object (GET /api/history)
const RANK = { up: 0, slow: 1, down: 2 };
const LEVEL_RANK = { info: 0, issue: 1, down: 2 };
const CODE = { up: "u", slow: "s", down: "d" };
const LEVELS = ["info", "issue", "down"];
// One answer per Cloudflare location is shared for 15 s, so many readers cost
// few KV reads. Every request still counts against the account's 100k free
// Worker requests a day, which the server shares.
const SHARE_S = 15;
const SHARED_KEY = "https://status.glyph.my/__shared/status.json";
// KV keeps a read at the edge this long (30 s is the shortest it allows).
const KV_TTL = 30;
const MAX_TEXT = 2000;
const MAX_TITLE = 120;
const MAX_ANNOUNCEMENTS = 20;

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
};
const json = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body, null, 1), { status, headers: JSON_HEADERS });
const fail = (status, error) => json({ error }, status);

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(check(env));
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (req.method === "OPTIONS" && path.startsWith("/api/")) {
      return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, HEAD, OPTIONS", "access-control-max-age": "86400" } });
    }
    if (path === "/api/admin/messages") return admin(req, env, ctx);
    if (path === "/api/admin/announcements") return announce(req, env);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });

    if (path === "/favicon.ico") {
      return new Response(ico, { headers: { "content-type": "image/x-icon", "cache-control": "public, max-age=604800" } });
    }
    if (path === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    if (path === "/api/live") {
      if (req.headers.get("upgrade") !== "websocket") return fail(426, "Open this as a WebSocket.");
      return env.LIVE.get(env.LIVE.idFromName("all")).fetch(req);
    }
    if (path === "/api" || path === "/api/v1") return json(API_INDEX);
    if (path.startsWith("/api/")) {
      const st = JSON.parse(await shared(env, ctx));
      const rest = path.replace(/^\/api(\/v1)?/, "");
      if (rest === "/status") return json(st);
      if (rest === "/summary") {
        return json({
          overall: st.overall,
          checked_at: st.checked_at,
          messages: st.messages,
          services: st.services.map((s) => ({ id: s.id, name: s.name, state: s.state, shown_state: s.shown_state, message: s.message })),
        });
      }
      if (rest === "/services") return json(st.services);
      const one = rest.match(/^\/services\/([\w-]+)$/);
      if (one) {
        const s = st.services.find((x) => x.id === one[1]);
        return s ? json(s) : fail(404, `No part "${one[1]}". Parts: ${SERVICES.map((x) => x.id).join(", ")}.`);
      }
      if (rest === "/messages") return json(st.messages);
      if (rest === "/announcements") return json(st.announcements);
      if (rest === "/history") return history(url, env);
      if (rest === "/incidents") return json(st.incidents);
      return fail(404, "Not found. GET /api lists every address.");
    }
    if (path === "/") {
      const st = JSON.parse(await shared(env, ctx));
      return new Response(renderPage(st), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' wss://status.glyph.my; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        },
      });
    }
    return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

const API_INDEX = {
  about: "Status of Glyph, checked every 5 minutes. Free to use; please ask at most every few minutes, or keep one /api/live socket open instead.",
  addresses: {
    "GET /api/status": "Everything: overall state, open messages, every part with its 24 h history, every check, past messages.",
    "GET /api/summary": "Small: overall state, open messages, each part's state.",
    "GET /api/services": "Every part.",
    "GET /api/services/{id}": `One part. Ids: ${SERVICES.map((s) => s.id).join(", ")}.`,
    "GET /api/messages": "Open messages from the Glyph team (each names the parts it is about; none = all of Glyph).",
    "GET /api/announcements": "Messages the app shows once as a dialog to everyone who has not seen them yet.",
    "GET /api/incidents": "Messages of the last 30 days, open and closed, with every change.",
    "GET /api/history": "Checks of the last 7 days where a part was not fine or needed a second try. ?all=1 for every check, ?days=1..7.",
    "GET /api/live": "WebSocket. Sends {\"t\":\"status\",\"data\":<same as /api/status>} after every check and whenever a message changes. Also {\"t\":\"announce\",\"data\":{id, title, text, at}} when the owner sends a message to every open app. Send \"ping\" now and then, the answer is \"pong\".",
  },
  states: { up: "works", slow: "slow or odd answer", down: "does not answer", unknown: "not checked yet" },
  levels: { info: "note", issue: "problem", down: "outage" },
  groups: GROUPS,
  also_under: "/api/v1/...",
};

// The JSON of /api/status, shared for a few seconds per location.
async function shared(env, ctx) {
  const cache = caches.default;
  const key = new Request(SHARED_KEY);
  const hit = await cache.match(key);
  if (hit) return hit.text();
  const text = JSON.stringify(await load(env), null, 1);
  ctx.waitUntil(cache.put(key, new Response(text, { headers: { "content-type": "application/json", "cache-control": `public, max-age=${SHARE_S}` } })));
  return text;
}

// GET /api/history: checks of the last 7 days from the archive. By default
// only the ones where a part was not fine (or needed a second try);
// ?all=1 gives every check, ?days=1..7 limits how far back.
async function history(url, env) {
  const days = Math.min(7, Math.max(1, parseInt(url.searchParams.get("days") || "7", 10) || 7));
  const all = url.searchParams.get("all") === "1";
  const cache = caches.default;
  const key = new Request(`https://status.glyph.my/__shared/history?days=${days}&all=${all ? 1 : 0}`);
  const hit = await cache.match(key);
  if (hit) return json(await hit.text());
  const checks = await env.LIVE.get(env.LIVE.idFromName("all")).history(days, all);
  const text = JSON.stringify({ days, only_problems: !all, from: new Date(Date.now() - days * 86400000).toISOString(), checks }, null, 1);
  await cache.put(key, new Response(text, { headers: { "content-type": "application/json", "cache-control": "public, max-age=60" } }));
  return json(text);
}

// Sends the new status to every open page.
const push = (env, st) => broadcast(env, { t: "status", data: st });

// Sends one event to every open page and app. Returns how many got it, or
// null when sending failed.
async function broadcast(env, event) {
  try {
    const r = await env.LIVE.get(env.LIVE.idFromName("all")).fetch("https://live/broadcast", { method: "POST", body: JSON.stringify(event) });
    return r.ok ? Number(await r.text()) : null;
  } catch (e) {
    console.log("push failed", e && e.message);
    return null;
  }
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
  const run = { t: now, s: {}, m: {}, n: {}, r: {} };
  for (const r of results) {
    run.s[r.id] = CODE[r.state];
    if (r.ms != null) run.m[r.id] = r.ms;
    if (r.state !== "up" && r.note) run.n[r.id] = r.note;
    if (r.first) run.r[r.id] = r.first;
  }
  const history = [...(old.history || []), run].slice(-HISTORY);
  // Every check also goes into the 7-day archive (SQLite in the Durable
  // Object); it answers with each part's uptime over those days.
  let week = old.week || null;
  try {
    const live = env.LIVE.get(env.LIVE.idFromName("all"));
    // First run with the archive: start it with the 24 h already in KV.
    if (!old.week) await live.seed(old.history || []);
    week = await live.record(run);
  } catch (e) {
    console.log("archive failed", e && e.message);
  }
  const stored = { checked_at: now, services, history, week };
  await env.STATUS.put("status", JSON.stringify(stored));
  await push(env, await load(env, { stored }));
}

// The owner's messages, newest first: { id, start, end, services, updates }.
async function incidents(env, fresh) {
  const opt = fresh ? { type: "json" } : { type: "json", cacheTtl: KV_TTL };
  const list = await env.STATUS.get("incidents", opt);
  if (Array.isArray(list)) return list;
  // Before messages kept a history there was one "message" key.
  const m = await env.STATUS.get("message", opt);
  if (!m || !m.text) return [];
  const t = m.since || new Date().toISOString();
  return [{ id: "m1", start: t, end: null, services: [], updates: [{ t, level: m.level || "info", text: String(m.text) }] }];
}

// Which parts a message is about: [] = all of Glyph.
function resolveParts(input) {
  const words = (Array.isArray(input) ? input : String(input || "").split(/[\s,]+/)).map((w) => String(w).trim().toLowerCase()).filter(Boolean);
  if (!words.length || words.includes("all")) return { ids: [] };
  const ids = new Set();
  for (const w of words) {
    if (SERVICES.some((s) => s.id === w)) ids.add(w);
    else if (GROUPS[w]) GROUPS[w].forEach((id) => ids.add(id));
    else return { error: `Unknown part "${w}". Use one of: ${[...SERVICES.map((s) => s.id), ...Object.keys(GROUPS), "all"].join(", ")}.` };
  }
  return { ids: SERVICES.map((s) => s.id).filter((id) => ids.has(id)) };
}
const sameParts = (a, b) => (a || []).join(",") === (b || []).join(",");

// Messages from the owner. Body (JSON):
//   { "action": "say",   "text": "...", "level": "issue", "for": "github" }
//     changes the open message for exactly these parts, or starts one
//     ("id" picks an open message to change instead)
//   { "action": "clear", "for": "github" }   ends the open messages for these parts
//   { "action": "clear", "id": "..." }       ends one message
//   { "action": "clear", "all": true }       ends every open message
//   { "action": "list" }                     open messages
// Needs the header "authorization: Bearer <ADMIN_TOKEN>" (a Worker secret).
async function admin(req, env, ctx) {
  const { body, denied } = await ownerBody(req, env);
  if (denied) return denied;

  const list = (await incidents(env, true)).map((i) => ({ ...i, id: i.id || newId(i.start), services: i.services || [] }));
  const open = list.filter((i) => !i.end);
  const now = new Date().toISOString();
  let result;

  if (body.action === "list") return json(open);
  if (body.action === "say") {
    const text = String(body.text || "").trim().slice(0, MAX_TEXT);
    const level = body.level || "issue";
    if (!text) return fail(400, "No text.");
    if (!LEVELS.includes(level)) return fail(400, `Level must be one of: ${LEVELS.join(", ")}.`);
    let target;
    if (body.id) {
      target = open.find((i) => i.id === body.id);
      if (!target) return fail(404, `No open message "${body.id}".`);
      if (body.for != null) {
        const parts = resolveParts(body.for);
        if (parts.error) return fail(400, parts.error);
        target.services = parts.ids;
      }
    } else {
      const parts = resolveParts(body.for);
      if (parts.error) return fail(400, parts.error);
      target = open.find((i) => sameParts(i.services, parts.ids));
      if (!target) {
        target = { id: newId(now), start: now, end: null, services: parts.ids, updates: [] };
        list.unshift(target);
      }
    }
    target.updates.push({ t: now, level, text });
    result = { done: target.updates.length > 1 ? "changed" : "posted", message: target };
  } else if (body.action === "clear") {
    let ended;
    if (body.all) ended = open;
    else if (body.id) ended = open.filter((i) => i.id === body.id);
    else {
      const parts = resolveParts(body.for);
      if (parts.error) return fail(400, parts.error);
      ended = open.filter((i) => sameParts(i.services, parts.ids));
    }
    for (const i of ended) i.end = now;
    result = { done: ended.length ? "cleared" : "nothing open", ended: ended.map((i) => i.id), still_open: open.filter((i) => !i.end) };
  } else {
    return fail(400, 'Action must be "say", "clear" or "list".');
  }

  // Keeps 30 days and at most 100 messages.
  const cut = Date.now() - 30 * 24 * 3600 * 1000;
  const keep = list.filter((i) => !i.end || Date.parse(i.end) > cut).slice(0, 100);
  await env.STATUS.put("incidents", JSON.stringify(keep));
  ctx.waitUntil(env.STATUS.delete("message"));

  const st = await load(env, { past: keep, fresh: true });
  await caches.default.delete(new Request(SHARED_KEY));
  await push(env, st);
  return json({ ...result, overall: st.overall });
}

// The JSON body of an owner's POST, or the answer that turns it away.
async function ownerBody(req, env) {
  if (req.method !== "POST") return { denied: new Response("Method not allowed", { status: 405, headers: { allow: "POST" } }) };
  if (!env.ADMIN_TOKEN || !(await sameSecret(req.headers.get("authorization") || "", `Bearer ${env.ADMIN_TOKEN}`))) return { denied: fail(401, "Wrong or missing token.") };
  const body = await req.json().catch(() => null);
  return body && typeof body === "object" ? { body } : { denied: fail(400, "Send JSON.") };
}

// Messages every app shows as a dialog. Body (JSON):
//   { "action": "send", "text": "...", "title": "...", "keep": false }
//     goes to the apps open right now; with "keep": true also to everyone who
//     opens Glyph within "days" (1..365, default 30) and has not seen it
//   { "action": "remove", "id": "..." }      stops showing a kept message
//   { "action": "list" }                     kept messages
// The answer always has the kept messages. Same token as /api/admin/messages.
async function announce(req, env) {
  const { body, denied } = await ownerBody(req, env);
  if (denied) return denied;
  let list = liveAnnouncements(await env.STATUS.get("announcements", "json"));
  if (body.action === "list") return json({ announcements: list });

  if (body.action === "remove") {
    if (!list.some((a) => a.id === body.id)) return fail(404, "No such message.");
    list = list.filter((a) => a.id !== body.id);
    await saveAnnouncements(env, list);
    return json({ announcements: list });
  }
  if (body.action !== "send") return fail(400, 'Action must be "send", "remove" or "list".');

  const text = String(body.text || "").trim();
  const title = String(body.title || "").trim();
  if (!text) return fail(400, "No text.");
  if (text.length > MAX_TEXT) return fail(400, `The text is longer than ${MAX_TEXT} characters.`);
  if (title.length > MAX_TITLE) return fail(400, `The title is longer than ${MAX_TITLE} characters.`);
  const at = new Date().toISOString();
  const item = { id: newId(at), title, text, at };
  if (body.keep === true) {
    const days = body.days == null ? 30 : body.days;
    if (!Number.isInteger(days) || days < 1 || days > 365) return fail(400, "Days must be between 1 and 365.");
    if (list.length >= MAX_ANNOUNCEMENTS) return fail(400, `At most ${MAX_ANNOUNCEMENTS} kept messages. Remove one first.`);
    list = [{ ...item, until: new Date(Date.now() + days * 86400000).toISOString() }, ...list];
    await saveAnnouncements(env, list);
  }
  const sent = await broadcast(env, { t: "announce", data: item });
  // A kept message still reaches everyone later; one only for now is lost.
  if (sent === null && body.keep !== true) return fail(502, "The message could not be sent. Try again.");
  return json({ sent: sent || 0, announcements: list });
}

const liveAnnouncements = (list) => (Array.isArray(list) ? list : []).filter((a) => a && a.id && a.text && Date.parse(a.until) > Date.now());

async function saveAnnouncements(env, list) {
  await env.STATUS.put("announcements", JSON.stringify(list));
  await caches.default.delete(new Request(SHARED_KEY));
}

function newId(iso) {
  const t = Date.parse(iso) || Date.now();
  return t.toString(36) + Math.random().toString(36).slice(2, 6);
}

async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}

// The public shape, served as /api/status for the page and the app.
async function load(env, given = {}) {
  const [stored, past, announcements] = await Promise.all([
    given.stored || env.STATUS.get("status", given.fresh ? "json" : { type: "json", cacheTtl: KV_TTL }),
    given.past || incidents(env, given.fresh),
    env.STATUS.get("announcements", { type: "json", cacheTtl: KV_TTL }),
  ]);
  const history = (stored && stored.history) || [];

  const list = past
    .filter((i) => i && i.start && Array.isArray(i.updates) && i.updates.length)
    .map((i) => {
      const last = i.updates[i.updates.length - 1];
      const ids = Array.isArray(i.services) ? i.services : [];
      return {
        id: i.id || newId(i.start),
        start: i.start,
        end: i.end || null,
        level: last.level || "info",
        text: String(last.text),
        services: ids,
        service_names: ids.map((id) => (SERVICES.find((s) => s.id === id) || { name: id }).name),
        updates: i.updates,
      };
    })
    .sort((a, b) => (a.start < b.start ? 1 : -1));
  // Open messages, worst first; messages for all of Glyph before ones for some parts.
  const messages = list
    .filter((i) => !i.end)
    .map((i) => ({ id: i.id, level: i.level, text: i.text, since: i.start, updated: i.updates[i.updates.length - 1].t, services: i.services, service_names: i.service_names }))
    .sort((a, b) => (LEVEL_RANK[b.level] - LEVEL_RANK[a.level]) || (a.services.length === 0 ? -1 : 0) - (b.services.length === 0 ? -1 : 0));

  const services = SERVICES.map((svc) => {
    const s = stored && stored.services[svc.id];
    const runs = history.map((h) => h.s[svc.id]).filter(Boolean);
    const good = runs.filter((c) => c !== "d").length;
    const state = s ? s.state : "unknown";
    // The worst open message about this part (or about all of Glyph).
    const m = messages.find((x) => !x.services.length || x.services.includes(svc.id)) || null;
    // What the page shows: the check, unless a message says it is worse.
    let shown = state;
    if (m && m.level === "down") shown = "down";
    else if (m && m.level === "issue" && (state === "up" || state === "unknown")) shown = "slow";
    return {
      id: svc.id,
      name: svc.name,
      description: svc.desc,
      groups: Object.keys(GROUPS).filter((g) => GROUPS[g].includes(svc.id)),
      state,
      shown_state: shown,
      note: s ? s.note : "",
      since: s ? s.since : null,
      response_ms: s ? s.ms : null,
      message: m && { id: m.id, level: m.level, text: m.text, since: m.since, for_all: !m.services.length },
      uptime_24h: runs.length ? Math.round((good / runs.length) * 1000) / 10 : null,
      uptime_7d: stored && stored.week && stored.week[svc.id] != null ? stored.week[svc.id] : null,
      // One letter per check, oldest first: u = works, s = slow, d = down, - = not checked.
      history_24h: history.map((h) => h.s[svc.id] || "-").join(""),
    };
  });

  let worst = 0;
  for (const s of services) worst = Math.max(worst, RANK[s.shown_state] ?? 0);
  let overall = !stored ? "unknown" : services.every((s) => s.shown_state === "down") ? "major" : worst > 0 ? "partial" : "ok";
  const global = messages.find((m) => !m.services.length);
  if (global && global.level === "down") overall = "major";
  else if (global && global.level === "issue" && (overall === "ok" || overall === "unknown")) overall = "partial";

  // `message`: the worst open message, kept for app versions that know only one.
  const top = messages[0] || null;
  return {
    overall,
    checked_at: stored ? stored.checked_at : null,
    message: top && { id: top.id, text: top.text, level: top.level, since: top.since, updated: top.updated, services: top.services, service_names: top.service_names },
    messages,
    // Dialogs for everyone who has not seen them yet (the app remembers which).
    announcements: liveAnnouncements(announcements),
    services,
    // Every check of the last 24 h, oldest first: s = state letter, m = answer time in ms, n = why (if not fine),
    // r = what the first try said when a part was down and got a second try.
    checks: history.map((h) => ({ t: h.t, s: h.s, m: h.m || {}, n: h.n || {}, r: h.r || {} })),
    incidents: list,
    groups: GROUPS,
    history_from: history.length ? history[0].t : null,
    history_step_minutes: 5,
  };
}

// Keeps the open pages' WebSockets and sends them each new status. Hibernates
// between messages, so open sockets cost nothing while nothing happens; the
// "ping" a page sends now and then is answered without waking it.
export class Live extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // 7-day archive: one row per check. `bad` = 1 when a part was not fine or
    // needed a second try, so the problem list is a quick lookup.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS checks (t TEXT PRIMARY KEY, bad INTEGER NOT NULL, data TEXT NOT NULL)");
  }

  // Called by the cron after each run. Keeps 7 days and returns each part's
  // uptime over them (percent of checks that were not down).
  record(run) {
    const sql = this.ctx.storage.sql;
    const bad = Object.values(run.s).some((c) => c !== "u") || Object.keys(run.r || {}).length > 0;
    sql.exec("INSERT OR REPLACE INTO checks (t, bad, data) VALUES (?, ?, ?)", run.t, bad ? 1 : 0, JSON.stringify(run));
    sql.exec("DELETE FROM checks WHERE t < ?", new Date(Date.now() - ARCHIVE_DAYS * 86400000).toISOString());
    const total = {}, good = {};
    for (const row of sql.exec("SELECT data FROM checks")) {
      const s = JSON.parse(row.data).s || {};
      for (const [id, c] of Object.entries(s)) {
        total[id] = (total[id] || 0) + 1;
        if (c !== "d") good[id] = (good[id] || 0) + 1;
      }
    }
    const week = {};
    for (const id of Object.keys(total)) week[id] = Math.round(((good[id] || 0) / total[id]) * 1000) / 10;
    return week;
  }

  seed(runs) {
    for (const run of runs) {
      if (!run || !run.t || !run.s) continue;
      const bad = Object.values(run.s).some((c) => c !== "u") ? 1 : 0;
      this.ctx.storage.sql.exec("INSERT OR IGNORE INTO checks (t, bad, data) VALUES (?, ?, ?)", run.t, bad, JSON.stringify(run));
    }
  }

  history(days, all) {
    const from = new Date(Date.now() - days * 86400000).toISOString();
    const rows = all
      ? this.ctx.storage.sql.exec("SELECT data FROM checks WHERE t >= ? ORDER BY t", from)
      : this.ctx.storage.sql.exec("SELECT data FROM checks WHERE t >= ? AND bad = 1 ORDER BY t", from);
    return [...rows].map((row) => {
      const h = JSON.parse(row.data);
      return { t: h.t, s: h.s, m: h.m || {}, n: h.n || {}, r: h.r || {} };
    });
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/broadcast" && req.method === "POST") {
      const text = await req.text();
      let sent = 0;
      for (const ws of this.ctx.getWebSockets()) {
        try { ws.send(text); sent++; } catch { /* closed meanwhile */ }
      }
      return new Response(String(sent));
    }
    if (req.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    // Plenty for this page; keeps one visitor from holding thousands.
    if (this.ctx.getWebSockets().length >= 5000) return new Response("Too many open pages, try later", { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // Pages only send "ping" (answered above); anything else is ignored.
  async webSocketMessage() {}

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch { /* already closed */ }
  }
}
