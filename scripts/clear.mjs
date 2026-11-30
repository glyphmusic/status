// Takes the message off status.glyph.my. It stays in the history (the bars'
// tooltips and /api/status "incidents") with its end time.
import { loadIncidents, saveIncidents } from "./kv.mjs";

const { list, legacy } = loadIncidents();
const open = list.find((i) => !i.end);
if (!open) {
  console.log("No message is up.");
  process.exit(0);
}
open.end = new Date().toISOString();
saveIncidents(list, legacy);
console.log("Message removed. The page shows it gone within about a minute.");
