// Runs `npx wrangler kv key ...` on the live KV namespace (binding STATUS).
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function wrangler(args) {
  // One command line (npx is a .cmd file on Windows, which needs a shell);
  // the arguments are fixed words and a temp file path, quoted.
  const line = ["npx", "wrangler", "kv", "key", ...args, "--binding", "STATUS", "--remote"]
    .map((a) => (/^[\w.-]+$/.test(a) ? a : `"${a}"`))
    .join(" ");
  const r = spawnSync(line, { cwd: root, stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status || 1);
}
