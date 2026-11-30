// Reads and writes the live KV namespace (binding STATUS) with `npx wrangler kv key ...`.
import { spawnSync } from "node:child_process";
import { writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// One command line (npx is a .cmd file on Windows, which needs a shell);
// the arguments are fixed words and a temp file path, quoted.
function run(args, capture) {
  const line = ["npx", "wrangler", "kv", "key", ...args, "--binding", "STATUS", "--remote"]
    .map((a) => (/^[\w.-]+$/.test(a) ? a : `"${a}"`))
    .join(" ");
  return spawnSync(line, { cwd: root, shell: true, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
}

// The value as JSON, or null when the key does not exist.
export function getJson(key) {
  const r = run(["get", key], true);
  if (r.status !== 0) {
    if (/404|not found/i.test(r.stderr + r.stdout)) return null;
    process.stderr.write(r.stderr || r.stdout);
    process.exit(r.status || 1);
  }
  return JSON.parse(r.stdout);
}

// Through a file, so quotes and new lines in the text survive the shell.
export function putJson(key, value) {
  const dir = mkdtempSync(join(tmpdir(), "glyph-status-"));
  const file = join(dir, "value.json");
  writeFileSync(file, JSON.stringify(value));
  try {
    const r = run(["put", key, "--path", file]);
    if (r.status !== 0) process.exit(r.status || 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function del(key) {
  const r = run(["delete", key]);
  if (r.status !== 0) process.exit(r.status || 1);
}

// The owner's messages, newest first: { start, end, updates: [{ t, level, text }] }.
// Takes over the older single "message" key the first time.
export function loadIncidents() {
  const list = getJson("incidents");
  if (Array.isArray(list)) return { list, legacy: false };
  const m = getJson("message");
  if (!m || !m.text) return { list: [], legacy: false };
  const t = m.since || new Date().toISOString();
  return { list: [{ start: t, end: null, updates: [{ t, level: m.level || "info", text: String(m.text) }] }], legacy: true };
}

// Keeps 30 days and at most 100 messages.
export function saveIncidents(list, legacy) {
  const cut = Date.now() - 30 * 24 * 3600 * 1000;
  const keep = list.filter((i) => !i.end || Date.parse(i.end) > cut).slice(0, 100);
  putJson("incidents", keep);
  if (legacy) del("message");
}
