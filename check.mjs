// HippHamster uptime check — runs every 10 min on GitHub Actions (outside the VPS, so it still
// works when the VPS is down). DMs Adam via the HippHamster bot after 2 consecutive failures,
// again on recovery, and when a TLS certificate is close to expiring. State lives in state.json
// (committed only when something changes), and the status table in README.md is regenerated.
import fs from "node:fs";
import tls from "node:tls";
import { execSync } from "node:child_process";

const CHECKS = [
  { id: "dashboard", name: "VPS Dashboard", url: "https://dashboard.hipphamster.net/login" },
  { id: "gold", name: "ForeverGold", url: "https://gold.hipphamster.net/api/health", json: (j) => j.ok && j.worker?.alive !== false },
  { id: "cs", name: "CS2 Tracker", url: "https://cs.hipphamster.net/api/health" },
  { id: "docs", name: "Docs", url: "https://docs.hipphamster.net/api/health" },
  { id: "laptop", name: "Laptop finder", url: "https://laptop.hipphamster.net/api/health" },
  { id: "home", name: "hipphamster.net (homepage)", url: "https://hipphamster.net/api/health" },
  { id: "bot-site", name: "hipphamster.online", url: "https://www.hipphamster.online/" },
  { id: "website", name: "adameaston.co.uk", url: "https://adameaston.co.uk/" },
];
const CERT_HOSTS = ["dashboard.hipphamster.net", "gold.hipphamster.net", "cs.hipphamster.net", "docs.hipphamster.net", "laptop.hipphamster.net", "hipphamster.net"];
const FAILS_BEFORE_ALERT = 2;
const CERT_WARN_DAYS = 14;
const KEEPALIVE_DAYS = 45; // GitHub disables cron in public repos after 60 days without a commit

const STATE_FILE = new URL("./state.json", import.meta.url);
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : { checks: {}, certs: {} };
const changes = [];
const ukTime = (d = new Date()) => d.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });

async function probe(c) {
  const t0 = Date.now();
  try {
    const res = await fetch(c.url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "hipphamster-uptime" } });
    if (res.status !== 200) return { ok: false, why: `HTTP ${res.status}`, ms: Date.now() - t0 };
    if (c.json) {
      const body = await res.json().catch(() => null);
      if (!body || !c.json(body)) return { ok: false, why: "health check reported a problem", ms: Date.now() - t0 };
    }
    return { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, why: e.name === "TimeoutError" ? "timed out after 15s" : (e.cause?.code || e.message), ms: Date.now() - t0 };
  }
}

function certDaysLeft(host) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port: 443, servername: host, timeout: 10000 }, () => {
      const days = (new Date(sock.getPeerCertificate().valid_to) - Date.now()) / 86400000;
      sock.end();
      resolve(Math.floor(days));
    });
    sock.on("error", () => resolve(null));
    sock.on("timeout", () => { sock.destroy(); resolve(null); });
  });
}

async function dm(embed) {
  const token = process.env.DISCORD_BOT_TOKEN;
  const user = process.env.DISCORD_USER_ID;
  if (!token || !user) return console.log("(no Discord secrets — would have sent:", embed.title, ")");
  const h = { Authorization: `Bot ${token}`, "Content-Type": "application/json" };
  try {
    const ch = await (await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: h, body: JSON.stringify({ recipient_id: user }) })).json();
    const r = await fetch(`https://discord.com/api/v10/channels/${ch.id}/messages`, { method: "POST", headers: h, body: JSON.stringify({ embeds: [{ ...embed, footer: { text: "HippHamster uptime · GitHub Actions" } }] }) });
    console.log(`DM "${embed.title}": ${r.status}`);
  } catch (e) {
    console.log("DM failed:", e.message);
  }
}

if (process.env.TEST_DM === "true") {
  await dm({ title: "🧪 Uptime monitoring test", color: 0x6366f1, description: `This is a test from the HippHamster uptime checker (run by hand).\nIf you can read this, down/recovery alerts will reach you. Checking ${CHECKS.length} sites every 10 min.` });
}

// ── HTTP checks (one retry inside the run to ride out blips) ──
for (const c of CHECKS) {
  let r = await probe(c);
  if (!r.ok) { await new Promise((res) => setTimeout(res, 5000)); r = await probe(c); }
  const prev = state.checks[c.id] ?? { status: "up", fails: 0, since: new Date().toISOString() };
  const s = { ...prev, lastMs: r.ms };
  if (r.ok) {
    if (prev.status === "down") {
      const mins = Math.round((Date.now() - new Date(prev.since)) / 60000);
      await dm({ title: `✅ ${c.name} is back up`, color: 0x22c55e, description: `${c.url}\nIt was down for about **${mins} min**.` });
      changes.push(`${c.id} up`);
      s.since = new Date().toISOString();
    }
    s.status = "up"; s.fails = 0; delete s.why;
  } else {
    s.fails = (prev.fails ?? 0) + 1; s.why = r.why;
    if (prev.status !== "down" && s.fails >= FAILS_BEFORE_ALERT) {
      await dm({ title: `🔴 ${c.name} is DOWN`, color: 0xef4444, description: `${c.url}\n**${r.why}** · failed ${s.fails} checks in a row (since ~${ukTime(new Date(Date.now() - (s.fails - 1) * 600000))} UK)` });
      s.status = "down"; s.since = new Date(Date.now() - (s.fails - 1) * 600000).toISOString();
      changes.push(`${c.id} down`);
    }
  }
  if (prev.status !== s.status || (prev.fails ?? 0) !== s.fails) changes.push(`${c.id} fails=${s.fails}`);
  state.checks[c.id] = s;
  console.log(`${r.ok ? "UP  " : "FAIL"} ${c.name.padEnd(20)} ${String(r.ms).padStart(5)}ms ${r.why ?? ""}`);
}

// ── Certificates (warn at most once a day per host) ──
for (const host of CERT_HOSTS) {
  const days = await certDaysLeft(host);
  const prev = state.certs[host] ?? {};
  if (days !== null && days < CERT_WARN_DAYS && Date.now() - (prev.warnedAt ?? 0) > 86400000) {
    await dm({ title: `⚠️ Certificate for ${host} expires in ${days} days`, color: 0xf59e0b, description: "Caddy normally renews ~30 days before expiry, so renewal is failing. Check `sudo journalctl -u caddy`." });
    state.certs[host] = { days, warnedAt: Date.now() };
    changes.push(`${host} cert warning`);
  } else if (days !== null && (prev.days === undefined || Math.abs(prev.days - days) >= 7)) {
    state.certs[host] = { ...prev, days }; // refresh the stored figure weekly-ish, not every run
    changes.push(`${host} cert ${days}d`);
  }
}

// ── Keepalive so GitHub doesn't disable the schedule ──
let lastCommit = Date.now();
try { lastCommit = Number(execSync("git log -1 --format=%ct", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim()) * 1000; } catch { /* not a git checkout (local run) */ }
if (Date.now() - lastCommit > KEEPALIVE_DAYS * 86400000) { state.keepalive = new Date().toISOString(); changes.push("keepalive"); }

if (changes.length) {
  state.updated = new Date().toISOString();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
  const rows = CHECKS.map((c) => {
    const s = state.checks[c.id];
    const icon = s.status === "down" ? "🔴 down" : s.fails ? "🟡 flaky" : "🟢 up";
    return `| ${c.name} | ${icon} | ${s.status === "down" ? `since ${ukTime(new Date(s.since))}` : ""} |`;
  });
  const certs = CERT_HOSTS.map((h) => `| ${h} | ${state.certs[h]?.days ?? "?"} days |`);
  const readme = fs.readFileSync(new URL("./README.md", import.meta.url), "utf8");
  const table = `<!-- status -->\n| Service | Status | |\n|---|---|---|\n${rows.join("\n")}\n\n| Certificate | Expires in |\n|---|---|\n${certs.join("\n")}\n\n_Last change: ${ukTime()} UK_\n<!-- /status -->`;
  fs.writeFileSync(new URL("./README.md", import.meta.url), readme.replace(/<!-- status -->[\s\S]*<!-- \/status -->/, table));
  fs.writeFileSync(new URL("./.last-change", import.meta.url), changes.slice(0, 4).join(", "));
}
