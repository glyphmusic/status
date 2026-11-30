// Talks to POST https://status.glyph.my/api/admin/messages with the owner's
// token. The token is the Worker secret ADMIN_TOKEN; keep a copy in the
// environment variable GLYPH_STATUS_TOKEN or in ~/.config/glyph/status-token.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const URL = process.env.GLYPH_STATUS_URL || "https://status.glyph.my/api/admin/messages";

function token() {
  if (process.env.GLYPH_STATUS_TOKEN) return process.env.GLYPH_STATUS_TOKEN.trim();
  try {
    return readFileSync(join(homedir(), ".config", "glyph", "status-token"), "utf8").trim();
  } catch {
    console.error("No token. Put it in ~/.config/glyph/status-token or GLYPH_STATUS_TOKEN.");
    process.exit(1);
  }
}

export async function admin(body) {
  const res = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token()}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Failed (HTTP ${res.status}): ${data.error || "no answer"}`);
    process.exit(1);
  }
  return data;
}

// "--for github,server" or "--for=github" from the arguments; the rest are words.
export function parseArgs(argv) {
  const out = { level: "issue", for: undefined, id: undefined, all: false, words: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--info" || a === "--issue" || a === "--down") out.level = a.slice(2);
    else if (a === "--all") out.all = true;
    else if (a === "--for" || a === "--id") out[a.slice(2)] = argv[++i];
    else if (a.startsWith("--for=") || a.startsWith("--id=")) { const [k, v] = a.slice(2).split("="); out[k] = v; }
    else out.words.push(a);
  }
  return out;
}

export function describe(m) {
  const who = m.services && m.services.length ? m.services.join(", ") : "all of Glyph";
  const last = m.updates ? m.updates[m.updates.length - 1] : m;
  return `[${m.id}] ${last.level} for ${who}: ${last.text}`;
}
