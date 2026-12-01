// Shows a message on status.glyph.my (and in /api/status). Open pages get it
// at once. Each message is about some parts of Glyph or about all of it:
//   node scripts/say.mjs "Text"                           all of Glyph, problem (yellow)
//   node scripts/say.mjs --for github "Text"              only App updates + Plugin list
//   node scripts/say.mjs --for server,companion --down "Text"
//   node scripts/say.mjs --info "Text"                    note (pink); --down = outage (red)
//   node scripts/say.mjs --id <id> "Text"                 change one open message
// Parts: site, server, mcp, companion, docs, updates, plugins. Groups: github
// (updates, plugins), backend (server, mcp, companion), websites (site, docs).
// Saying again for the same parts changes that message; other parts' messages
// stay as they are. It is kept as an incident until clear.mjs ends it.
import { admin, parseArgs } from "./api.mjs";

const a = parseArgs(process.argv.slice(2));
const text = a.words.join(" ").trim();
if (!text) {
  console.error('Usage: node scripts/say.mjs [--for github] [--info | --issue | --down] "Text"');
  process.exit(1);
}
const r = await admin({ action: "say", text, level: a.level, for: a.for, id: a.id });
const who = r.message.services.length ? r.message.services.join(", ") : "all of Glyph";
console.log(`Message ${r.done} (${a.level}, ${who}, id ${r.message.id}). Open pages show it now. Overall: ${r.overall}.`);
