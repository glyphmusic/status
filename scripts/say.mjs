// Shows a message on status.glyph.my (and in /api/status). It is kept as an
// incident: the first say starts one, the next says update it, clear ends it.
//   node scripts/say.mjs "Text"                 problem (yellow)
//   node scripts/say.mjs --info "Text"          note (pink)
//   node scripts/say.mjs --down "Text"          outage (red)
import { loadIncidents, saveIncidents } from "./kv.mjs";

let level = "issue";
const words = [];
for (const a of process.argv.slice(2)) {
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

const t = new Date().toISOString();
const { list, legacy } = loadIncidents();
const open = list.find((i) => !i.end);
if (open) open.updates.push({ t, level, text });
else list.unshift({ start: t, end: null, updates: [{ t, level, text }] });
saveIncidents(list, legacy);
console.log(`${open ? "Message changed" : "Message is up"} (${level}). It shows on status.glyph.my within about a minute.`);
