// Shows every check of the last 7 days where a part was not fine or needed a
// second try (GET /api/history, no token needed).
//   node scripts/history.mjs            last 7 days
//   node scripts/history.mjs --days 2   last 2 days
const base = process.env.GLYPH_STATUS_BASE || "https://status.glyph.my";
const i = process.argv.indexOf("--days");
const days = i > 0 ? process.argv[i + 1] : "7";

const res = await fetch(`${base}/api/history?days=${encodeURIComponent(days)}`);
if (!res.ok) {
  console.error(`Failed (HTTP ${res.status})`);
  process.exit(1);
}
const data = await res.json();
const WORD = { s: "slow", d: "down" };

if (!data.checks.length) console.log(`Nothing went wrong in the last ${data.days} days.`);
for (const c of data.checks) {
  const parts = [];
  for (const [id, code] of Object.entries(c.s)) {
    if (code !== "u") {
      const ms = c.m[id] != null ? ` ${c.m[id]} ms` : "";
      parts.push(`${id} ${WORD[code] || code}${ms}${c.n[id] ? ` (${c.n[id]})` : ""}`);
    } else if (c.r[id]) {
      parts.push(`${id} ok on 2nd try (1st: ${c.r[id]})`);
    }
  }
  console.log(`${c.t.slice(0, 16).replace("T", " ")} UTC  ${parts.join(" · ")}`);
}

// Uptime over the 7 days, from /api/status.
const st = await (await fetch(`${base}/api/status`)).json();
console.log("\nUptime 7 days:", st.services.map((s) => `${s.id} ${s.uptime_7d ?? "?"}%`).join(", "));
