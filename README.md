# glyph-status

The status page of Glyph: **https://status.glyph.my**

It is its own Cloudflare Worker (`status`), apart from the `server` Worker and
from GitHub, so it stays up when they are down. Free plan only (Workers, KV and one SQLite Durable Object).

## What it checks

Every 5 minutes (cron trigger):

| Part | Address |
| --- | --- |
| Website | https://glyph.my/ |
| Glyph server | https://api.glyph.my/v1/health |
| AI assistants (MCP) | https://api.glyph.my/.well-known/oauth-protected-resource + POST https://docs.glyph.my/mcp (`ping`) |
| Companion | https://ytdlp.glyph.my/v1/health |
| Docs | https://docs.glyph.my/ |
| App updates | https://api.github.com/repos/glyphmusic/apps/releases (falls back to the GitHub page when GitHub limits the API) |
| Plugin list | https://raw.githubusercontent.com/glyphmusic/plugins/main/index.json |

A part that is down gets a second try 3 seconds later; only the second try
counts, so one lost request is not an outage. Slow is not tried again.

The last results and 24 hours of history live in KV (key `status`, one write
per run = 288 a day; the free plan allows 1000). Every check is also kept for
**7 days** in the Durable Object `Live` (SQLite), so problems nobody saw at
the time can still be found:

```powershell
node scripts/history.mjs
```

It lists every check where a part was slow, down or only worked on the
second try, and the uptime of each part over the 7 days (`--days 2` for
less).

## Post a message

Run these in this folder. They use the owner's token (the Worker secret
`ADMIN_TOKEN`), read from `~/.config/glyph/status-token` or the environment
variable `GLYPH_STATUS_TOKEN`. New token: put a new one in that file, then
`Get-Content ~/.config/glyph/status-token | npx wrangler secret put ADMIN_TOKEN`.

A message is about some parts of Glyph or about all of it. Parts not named
keep showing what their checks say.

```powershell
node scripts/say.mjs --for github "GitHub has blocked our account. Updates and plugins do not load. We are on it."
```

```powershell
node scripts/say.mjs --for server --down "The Glyph server is down. We are on it."
```

```powershell
node scripts/say.mjs --info "Short maintenance tonight at 22:00."
```

- `--for`: parts `site`, `server`, `mcp`, `companion`, `docs`, `updates`, `plugins`,
  or groups `github` (updates, plugins), `backend` (server, mcp, companion),
  `websites` (site, docs); several with commas. Without it: all of Glyph.
- Colour: `--issue` yellow (default), `--down` red, `--info` pink.
- Saying again for the same parts changes that message; messages for other
  parts stay. `--id <id>` changes one message by its id.

See what is up (with ids), and remove messages:

```powershell
node scripts/list.mjs
```

```powershell
node scripts/clear.mjs --for github
```

```powershell
node scripts/clear.mjs
```

(`clear` without `--for` removes every message; `--id <id>` removes one.)

Open pages show the change at once (see Live below). Links in the text
become clickable. The chip of a part named in a `--down` message turns red,
in an `--issue` message yellow, and the check result is shown next to it.

Every message is kept as an incident (KV key `incidents`, 30 days). The bars
of the parts it was about show it as a pink line, and their tooltip shows the
message that was up then.

## Message to every app

The app shows these as a dialog. They are sent from the app (Server >
Messages) or with `glyph announce send "Text"`; the server passes them on to
`POST /api/admin/announcements` with the same owner token (its secret
`STATUS_ADMIN_TOKEN`).

- Normal: only apps that are open right now get it, over the live socket.
  Nothing is stored.
- `keep`: it is also stored (KV key `announcements`, 1 to 365 days, default
  30) and part of `/api/status`, so people who open Glyph later see it once.
  The app remembers which ones it has shown.

## Live

Open pages keep a WebSocket to `/api/live` (Durable Object `Live`, with
hibernation, so open sockets cost nothing while nothing happens). It sends
the whole status after every check and right after a message is posted,
changed or removed. Without the socket a page falls back to asking every 5
minutes.

## API

Free to use, `access-control-allow-origin: *`. Also under `/api/v1/...`.

| Address | What |
| --- | --- |
| `GET /api` | List of addresses, states, levels and groups |
| `GET /api/status` | Everything (the app reads this) |
| `GET /api/summary` | Overall state, open messages, each part's state |
| `GET /api/services` | Every part |
| `GET /api/services/{id}` | One part |
| `GET /api/messages` | Open messages |
| `GET /api/announcements` | Kept messages the app shows once as a dialog |
| `GET /api/incidents` | Messages of the last 30 days with every change |
| `GET /api/history` | Checks of the last 7 days where something was wrong; `?all=1` every check, `?days=1..7` |
| `GET /api/live` | WebSocket: `{"t":"status","data":...}` on every change, `{"t":"announce","data":...}` for a message to every app; send `ping`, get `pong` |
| `POST /api/admin/messages` | Owner only (Bearer token): `say`, `clear`, `list` |
| `POST /api/admin/announcements` | Owner only: `send`, `remove`, `list` |

`/api/status`:
- `overall`: `ok`, `partial`, `major` or `unknown`
- `checked_at`: time of the last check
- `messages`: open messages, worst first (`id`, `level`, `text`, `since`,
  `updated`, `services` = part ids, empty = all of Glyph, `service_names`)
- `message`: the worst open message, for app versions that know only one
- `services`: each with `state` (the check: `up`, `slow`, `down`),
  `shown_state` (the check, or worse when a message says so), `message`
  (the worst open message about it), `note`, `since`, `uptime_24h`,
  `uptime_7d` and
  `history_24h` (one letter per check: `u` works, `s` slow, `d` down)
- `checks`: every check of the last 24 h (`t` time, `s` state letters,
  `m` answer times in ms, `n` why a part was not fine, `r` what the first
  try said when a part needed a second one)
- `incidents`: past and open messages, newest first (`id`, `start`, `end`,
  `level`, `text`, `services`, `updates`)
- `groups`: the group names `--for` knows

One answer is shared for 15 seconds per Cloudflare location, so many readers
cost few KV reads.

## Free plan limits

All Workers of the account share **100,000 requests a day** (reset 00:00 UTC);
past that they answer with an error until the reset, the server too. So
readers ask rarely: the page and the app (Settings > Status and the mark next
to the profile picture) ask once at start and then stay live over `/api/live`
(falling back to every 5 minutes without the socket, plus an immediate
throttled check when the app hits a network/server error), and every refresh
button waits longer after each press. KV allows 100,000 reads and
1,000 writes a day; the cron writes about 290 times.

## Change and deploy

Code in `src/`: `checks.js` = what is checked, `index.js` = cron, KV and
the JSON, `page.js` = the page and its look (copied from the site's
`panel.css` and `glow.js` in glyph-server; `glow.js.txt` is that script),
`client.js.txt` = the live part in the browser (bars, tooltips, live
socket). `scripts/` = say, clear, list and history.

```powershell
npx wrangler deploy
```

Logs: `npx wrangler tail`.
