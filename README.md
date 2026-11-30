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

## Addresses

- `GET /` the page (refreshes itself every minute)
- `GET /api/status` the same as JSON, for the app later:
  `overall` (`ok`, `partial`, `major`, `unknown`), `checked_at`, `message`
  (`text`, `level`, `since` or `null`) and `services` (each with `state`
  `up` / `slow` / `down`, `note`, `since`, `uptime_24h` and `history_24h`,
  one letter per check: `u` works, `s` slow, `d` down).

## Change and deploy

Code in `src/` (`checks.js` = what is checked, `page.js` = the look, copied
from the site's `panel.css` and `glow.js` in glyph-server; `glow.js.txt` is that
script, inlined as text).

```powershell
npx wrangler deploy
```

Logs: `npx wrangler tail`.
