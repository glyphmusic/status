// Takes messages off status.glyph.my; open pages update at once. They stay in
// the history (the bars' tooltips and /api/status "incidents") with their end.
//   node scripts/clear.mjs                  every open message
//   node scripts/clear.mjs --for github     only the message for these parts
//   node scripts/clear.mjs --id <id>        one message (ids: node scripts/list.mjs)
import { admin, parseArgs, describe } from "./api.mjs";

const a = parseArgs(process.argv.slice(2));
const body = a.id ? { action: "clear", id: a.id } : a.for ? { action: "clear", for: a.for } : { action: "clear", all: true };
const r = await admin(body);
if (!r.ended.length) console.log("No such message is up.");
else console.log(`Removed ${r.ended.length} message(s). Open pages show it now. Overall: ${r.overall}.`);
for (const m of r.still_open) console.log("Still up: " + describe(m));
