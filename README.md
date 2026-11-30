# glyph-status

The status page of Glyph: **https://status.glyph.my**

It is its own Cloudflare Worker (`status`), apart from the `server` Worker and
from GitHub, so it stays up when they are down. Free plan only (Workers + KV).

## What it checks

Every 5 minutes (cron trigger):

| Part | Address |
| --- | --- |
| Website | https://glyph.my/ |
| Glyph server | https://api.glyph.my/v1/health |
| Companion | https://ytdlp.glyph.my/v1/health |
| Docs | https://docs.glyph.my/ |
| App updates | https://api.github.com/repos/glyphmusic/apps/releases (falls back to the GitHub page when GitHub limits the API) |
| Plugin list | https://raw.githubusercontent.com/glyphmusic/plugins/main/index.json |

The last results and 24 hours of history live in KV (key `status`, one write
per run = 288 a day; the free plan allows 1000).

## Post a message

Run these in this folder. Wrangler must be logged in (`npx wrangler login`).

```powershell
node scripts/say.mjs "GitHub has blocked our account. Updates and plugins do not load. We are on it."
```

Yellow (problem) is the default. Other colours:

```powershell
node scripts/say.mjs --info "Short maintenance tonight at 22:00."
node scripts/say.mjs --down "Glyph is down. We are on it."
```

Remove the message:

```powershell
node scripts/clear.mjs
```

It shows on the page within about a minute. Links in the text become
clickable.

Every message is kept as an incident (KV key `incidents`, 30 days): the
first `say` starts one, another `say` while it is up changes its text, and
`clear` ends it. The bars show them as a pink line, and their tooltip shows
the message that was up then.

## Addresses

- `GET /` the page. It asks `/api/status` every 5 minutes (and when the tab
  comes back after that long) and only redraws what changed. The refresh
  button asks at once, then waits longer after each press (15 s, 30 s, 60 s
  ... up to 5 min, kept across reloads); failed requests back off the same way. Hover or tap a bar for
  its half hour: time, state, answer time and the message of that time.
- `GET /api/status` the same as JSON, for the app later:
  - `overall`: `ok`, `partial`, `major` or `unknown`
  - `checked_at`: time of the last check
  - `message`: the message that is up (`text`, `level`, `since`, `updated`) or `null`
  - `services`: each with `state` (`up`, `slow`, `down`), `note`, `since`,
    `uptime_24h` and `history_24h` (one letter per check: `u` works, `s`
    slow, `d` down)
  - `checks`: every check of the last 24 h (`t` time, `s` state letters,
    `m` answer times in ms, `n` why a part was not fine)
  - `incidents`: past and open messages, newest first (`start`, `end`,
    `level`, `text`, `updates`)

  One answer is shared for 15 seconds per Cloudflare location, so many
  readers cost few KV reads.

## Free plan limits

All Workers of the account share **100,000 requests a day** (reset 00:00 UTC);
past that they answer with an error until the reset, the server too. So
readers ask rarely: the page every 5 minutes, the app (Settings > Status and
the mark next to the profile picture) at start and every 30 minutes, and every
refresh button waits longer after each press. KV allows 100,000 reads and
1,000 writes a day; the cron writes about 290 times.

## Change and deploy

Code in `src/`: `checks.js` = what is checked, `index.js` = cron, KV and
the JSON, `page.js` = the page and its look (copied from the site's
`panel.css` and `glow.js` in glyph-server; `glow.js.txt` is that script),
`client.js.txt` = the live part in the browser (bars, tooltips, updates).

```powershell
npx wrangler deploy
```

Logs: `npx wrangler tail`.
