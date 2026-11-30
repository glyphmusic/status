// Lists the open messages with their ids.
import { admin, describe } from "./api.mjs";

const open = await admin({ action: "list" });
if (!open.length) console.log("No message is up.");
for (const m of open) console.log(describe(m));
