// Shows a message on status.glyph.my (and in /api/status).
//   node scripts/say.mjs "Text"                 problem (yellow)
//   node scripts/say.mjs --info "Text"          note (pink)
//   node scripts/say.mjs --down "Text"          outage (red)
import { writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wrangler } from "./kv.mjs";

const args = process.argv.slice(2);
let level = "issue";
const words = [];
for (const a of args) {
  if (a === "--info") level = "info";
  else if (a === "--issue") level = "issue";
  else if (a === "--down") level = "down";
  else words.push(a);
}
const text = words.join(" ").trim();
if (!text) {
  console.error('Usage: node scripts/say.mjs [--info | --issue | --down] "Text"');
  process.exit(1);
}

// Through a file, so quotes and new lines in the text survive the shell.
const dir = mkdtempSync(join(tmpdir(), "glyph-status-"));
const file = join(dir, "message.json");
writeFileSync(file, JSON.stringify({ text, level, since: new Date().toISOString() }));
try {
  wrangler(["put", "message", "--path", file]);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`Message is up (${level}). It shows on status.glyph.my within about a minute.`);
