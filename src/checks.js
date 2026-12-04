// The things Glyph needs, checked by the cron trigger every 5 minutes.
// Each check returns { state: "up" | "slow" | "down", note }.

const UA = "glyph-status (+https://status.glyph.my)";
const TIMEOUT_MS = 10000;
const SLOW_MS = 5000;

// Where the app reads (glyph-apps/crates/glyph-core): plugins/mod.rs INDEX_URL,
// updater.rs (api.github.com/repos/{repo}/releases, repo = config.rs RELEASES_REPO).
const RELEASES_REPO = "glyphmusic/apps";
const PLUGIN_INDEX = "https://raw.githubusercontent.com/glyphmusic/plugins/main/index.json";

// Names a message can be posted for besides single service ids
// (scripts/say.mjs --for github). "all" (or nothing) means every part.
export const GROUPS = {
  github: ["updates", "plugins"],
  backend: ["server", "mcp", "companion"],
  websites: ["site", "docs"],
};

export const SERVICES = [
  { id: "site", name: "Website", desc: "glyph.my", url: "https://glyph.my/", check: page },
  { id: "server", name: "Glyph server", desc: "Search, sync, accounts and jams", url: "https://api.glyph.my/v1/health", check: health },
  { id: "mcp", name: "AI assistants (MCP)", desc: "Account MCP relay and docs MCP", url: "https://api.glyph.my/.well-known/oauth-protected-resource", docsUrl: "https://docs.glyph.my/mcp", check: mcpCheck },
  { id: "companion", name: "Companion", desc: "YouTube songs and search through the Glyph server", url: "https://ytdlp.glyph.my/v1/health", check: health },
  { id: "docs", name: "Docs", desc: "docs.glyph.my", url: "https://docs.glyph.my/", check: page },
  { id: "updates", name: "App updates", desc: "New versions of the app, from GitHub", url: `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=1`, check: releases },
  { id: "plugins", name: "Plugin list", desc: "The checked plugins in the app, from GitHub", url: PLUGIN_INDEX, check: pluginIndex },
];

async function get(url, accept) {
  const start = Date.now();
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: accept || "*/*" },
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cf: { cacheTtl: 0 },
  });
  return { res, ms: Date.now() - start };
}

const speed = (ms) => (ms > SLOW_MS ? "slow" : "up");

async function page(svc) {
  const { res, ms } = await get(svc.url, "text/html");
  if (!res.ok) return { state: "down", note: `HTTP ${res.status}`, ms };
  const text = await res.text();
  if (!/glyph/i.test(text)) return { state: "slow", note: "Page looks wrong", ms };
  return { state: speed(ms), note: "", ms };
}

async function health(svc) {
  const { res, ms } = await get(svc.url, "application/json");
  if (!res.ok) return { state: "down", note: `HTTP ${res.status}`, ms };
  try { await res.json(); } catch { return { state: "slow", note: "Odd answer", ms }; }
  return { state: speed(ms), note: "", ms };
}

async function postJson(url, body) {
  const start = Date.now();
  const res = await fetch(url, {
    method: "POST",
    headers: { "user-agent": UA, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cf: { cacheTtl: 0 },
  });
  return { res, ms: Date.now() - start };
}

async function mcpCheck(svc) {
  const [relay, docs] = await Promise.all([
    get(svc.url, "application/json").catch((e) => ({ err: e })),
    postJson(svc.docsUrl, { jsonrpc: "2.0", id: 1, method: "ping" }).catch((e) => ({ err: e })),
  ]);
  let relayOk = false, relayNote = "", relayMs = 0;
  if (relay.err) {
    relayNote = relay.err.name === "TimeoutError" ? "Relay timeout" : "Relay unreachable";
  } else {
    relayMs = relay.ms;
    if (relay.res.status === 404) {
      relayNote = "Relay disabled";
    } else if (!relay.res.ok) {
      relayNote = `Relay HTTP ${relay.res.status}`;
    } else {
      const j = await relay.res.json().catch(() => null);
      if (j && typeof j.resource === "string" && j.resource.endsWith("/mcp")) relayOk = true;
      else relayNote = "Relay odd answer";
    }
  }
  let docsOk = false, docsNote = "", docsMs = 0;
  if (docs.err) {
    docsNote = docs.err.name === "TimeoutError" ? "Docs MCP timeout" : "Docs MCP unreachable";
  } else {
    docsMs = docs.ms;
    if (!docs.res.ok) {
      docsNote = `Docs MCP HTTP ${docs.res.status}`;
    } else {
      const j = await docs.res.json().catch(() => null);
      if (j && j.jsonrpc === "2.0" && j.result && !j.error) docsOk = true;
      else docsNote = "Docs MCP odd answer";
    }
  }
  const ms = Math.max(relayMs, docsMs) || null;
  if (!relayOk && !docsOk) return { state: "down", note: [relayNote, docsNote].filter(Boolean).join(" · "), ms };
  if (!relayOk) return { state: "down", note: relayNote, ms };
  if (!docsOk) return { state: "slow", note: docsNote, ms };
  return { state: speed(ms || 0), note: "", ms };
}

async function releases(svc) {
  const { res, ms } = await get(svc.url, "application/vnd.github+json");
  // GitHub limits calls without a key per address; Workers share addresses.
  // Then ask the plain repo page instead, which has no such limit.
  if (res.status === 403 || res.status === 429) {
    const page = await get(`https://github.com/${RELEASES_REPO}/releases`, "text/html");
    if (!page.res.ok) return { state: "down", note: `HTTP ${page.res.status}`, ms: page.ms };
    return { state: speed(page.ms), note: "", ms: page.ms };
  }
  if (!res.ok) return { state: "down", note: `HTTP ${res.status}`, ms };
  const list = await res.json().catch(() => null);
  if (!Array.isArray(list) || !list.length) return { state: "slow", note: "No release found", ms };
  return { state: speed(ms), note: list[0].tag_name || "", ms };
}

async function pluginIndex(svc) {
  const { res, ms } = await get(svc.url, "application/json");
  if (!res.ok) return { state: "down", note: `HTTP ${res.status}`, ms };
  const data = await res.json().catch(() => null);
  if (!data) return { state: "slow", note: "Odd answer", ms };
  return { state: speed(ms), note: "", ms };
}

async function once(svc) {
  try {
    return await svc.check(svc);
  } catch (e) {
    const note = e && e.name === "TimeoutError" ? "No answer" : "Can't connect";
    return { state: "down", note, ms: null };
  }
}

// A part that is down gets one more try a few seconds later, so a single lost
// request does not show as an outage. The second try counts; `first` keeps
// what the first one said, so the 7-day archive still shows the hiccup.
// Slow is not tried again: a slow first answer is what users feel too.
const RETRY_WAIT_MS = 3000;

export async function runChecks() {
  return Promise.all(SERVICES.map(async (svc) => {
    const a = await once(svc);
    if (a.state !== "down") return { id: svc.id, ...a };
    await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
    const b = await once(svc);
    return { id: svc.id, ...b, first: a.note || "down" };
  }));
}
