// Removes the message from status.glyph.my.
import { wrangler } from "./kv.mjs";

wrangler(["delete", "message"]);
console.log("Message removed. The page shows it gone within about a minute.");
