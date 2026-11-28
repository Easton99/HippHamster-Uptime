# HippHamster Uptime

Checks the hipphamster sites about every 10 minutes **from outside the VPS** (GitHub Actions), so it still works when the server itself is down. It DMs Adam via the HippHamster Discord bot:

- 🔴 when a site fails **2 checks in a row** (about 20 minutes, so single blips don't page anyone)
- ✅ when the site recovers, with how long it was down
- ⚠️ when a TLS certificate has under 14 days left (Caddy should renew at around 30 days, so this means renewal is broken)

Everything lives in `check.mjs` (no dependencies) and `.github/workflows/uptime.yml`. Secrets: `DISCORD_BOT_TOKEN`, `DISCORD_USER_ID`. The workflow commits `state.json` and the table below **only when something changes**, plus a keepalive every 45 days so GitHub doesn't switch the schedule off.

Run it now: **Actions → Uptime → Run workflow**.

## Current status

<!-- status -->
| Service | Status | |
|---|---|---|
| VPS Dashboard | 🟢 up |  |
| ForeverGold | 🟢 up |  |
| CS2 Tracker | 🟢 up |  |
| Docs | 🟢 up |  |
| Laptop finder | 🟢 up |  |
| hipphamster.online | 🟢 up |  |
| adameaston.co.uk | 🟢 up |  |

| Certificate | Expires in |
|---|---|
| dashboard.hipphamster.net | 56 days |
| gold.hipphamster.net | 73 days |
| cs.hipphamster.net | 89 days |
| docs.hipphamster.net | 89 days |
| laptop.hipphamster.net | 89 days |

_Last change: 28 Nov 2026, 18:40 UK_
<!-- /status -->
