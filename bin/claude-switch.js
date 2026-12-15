#!/usr/bin/env node
// Logins never leave this machine: profiles live in the macOS Keychain, or in
// files next to Claude Code's own credentials file on Windows and Linux.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const HOME = os.homedir();
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude');
const STATE = process.env.CLAUDE_SWITCH_STATE || (process.env.CLAUDE_CONFIG_DIR ? path.join(CONFIG_DIR, '.claude.json') : path.join(HOME, '.claude.json'));
const MAC = process.platform === 'darwin' && !process.env.CLAUDE_SWITCH_FILE_BACKEND;
const WIN = process.platform === 'win32';

const USAGE = `claude-switch                 list profiles, mark the active one
claude-switch NAME            switch to NAME
claude-switch NAME --dry-run  show what a switch would do, change nothing
claude-switch NAME --force    switch even with sessions open (restart them right after)
claude-switch add NAME        sign in with a new account and save it as NAME
claude-switch save NAME       save the current login as NAME
claude-switch rename OLD NEW  rename a saved profile
claude-switch remove NAME     delete a saved profile (not the active one)
claude-switch usage           show 5-hour and weekly limits for every profile
claude-switch smart           switch to the account with the most room, if the active one is near its limit
claude-switch setup           add the \`cc\` shortcut to your shell`;

const die = (msg) => { console.error(msg); process.exit(1); };

// Keychain names match the original Python tool, so existing Mac profiles carry over.
const LIVE = 'Claude Code-credentials';
const PREFIX = 'Claude Code-profile-';
const keychain = {
  read(service) {
    const r = spawnSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8' });
    return r.status === 0 && r.stdout.trim() ? JSON.parse(r.stdout) : null;
  },
  write(service, data) {
    // The secret goes on argv: `security -i` truncates input near 4 KB, and the live item
    // (with MCP logins) is far larger. Only same-user processes can read argv on macOS,
    // and they can already read this item with `security find-generic-password`.
    execFileSync('security', ['add-generic-password', '-U', '-a', os.userInfo().username,
      '-s', service, '-w', JSON.stringify(data)], { stdio: 'ignore' });
  },
  remove(service) {
    spawnSync('security', ['delete-generic-password', '-s', service], { stdio: 'ignore' });
  },
  names() {
    const out = spawnSync('security', ['dump-keychain'], { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout || '';
    const tag = `"svce"<blob>="${PREFIX}`;
    return [...new Set(out.split('\n').filter((l) => l.includes(tag))
      .map((l) => l.split(PREFIX)[1].replace(/"\s*$/, '')))].sort();
  },
};

const PROFILE_DIR = path.join(CONFIG_DIR, 'switch-profiles');
const LIVE_FILE = path.join(CONFIG_DIR, '.credentials.json');
const fileOf = (service) => service === LIVE ? LIVE_FILE : path.join(PROFILE_DIR, service.slice(PREFIX.length) + '.json');
const files = {
  read(service) {
    try { return JSON.parse(fs.readFileSync(fileOf(service), 'utf8')); } catch { return null; }
  },
  write(service, data) {
    fs.mkdirSync(path.dirname(fileOf(service)), { recursive: true, mode: 0o700 });
    atomicWrite(fileOf(service), JSON.stringify(data));
  },
  remove(service) {
    fs.rmSync(fileOf(service), { force: true });
  },
  names() {
    try { return fs.readdirSync(PROFILE_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort(); }
    catch { return []; }
  },
};

const store = MAC ? keychain : files;

function atomicWrite(file, text) {
  const tmp = `${file}.switch-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  // Windows refuses a rename over a file another process has open; live sessions hold these briefly.
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (!WIN || i >= 20) { fs.rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

const uuidOf = (oauth) => (oauth || {}).accountUuid;
const readState = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const readStateAccount = () => readState().oauthAccount;
function writeStateAccount(account) {
  // Live sessions rewrite this file; change one key only.
  const state = readState();
  state.oauthAccount = account;
  atomicWrite(STATE, JSON.stringify(state, null, 2));
}

function activeName(live) {
  const u = uuidOf(live.claudeAiOauth);
  return store.names().find((n) => uuidOf((store.read(PREFIX + n) || {}).claudeAiOauth) === u) || null;
}

function saveCurrent(name, live) {
  live = live || store.read(LIVE);
  if (!live || !live.claudeAiOauth) die('No Claude Code login found; run `claude` and log in first.');
  let acct = readStateAccount();
  if (uuidOf(acct) !== uuidOf(live.claudeAiOauth)) acct = (store.read(PREFIX + name) || {}).oauthAccount || acct;
  store.write(PREFIX + name, { claudeAiOauth: live.claudeAiOauth, oauthAccount: acct });
}

// Refresh tokens rotate, so the outgoing profile must get the latest ones.
function resaveActive(live) {
  const n = activeName(live);
  if (n) saveCurrent(n, live);
  return n;
}

function status() {
  const live = store.read(LIVE) || {};
  const cur = activeName(live);
  const names = store.names();
  if (!names.length) return console.log('No saved profiles. Run: claude-switch save NAME');
  for (const n of names) {
    const email = ((store.read(PREFIX + n) || {}).oauthAccount || {}).emailAddress || '?';
    console.log(`${n === cur ? '*' : ' '} ${n.padEnd(10)} ${email}`);
  }
  if (live.claudeAiOauth && !cur) console.log('! the active login matches no saved profile; save it with: claude-switch save NAME');
}

function openSessions() {
  if (WIN) {
    // ponytail: counts claude.exe (native install) only; an npm-installed claude runs as node.exe and is missed.
    const out = spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout || '';
    return out.split('\n').filter((l) => /^"claude\.exe"/i.test(l)).length;
  }
  const out = spawnSync('ps', ['-axo', 'command='], { encoding: 'utf8' }).stdout || '';
  return out.split('\n').filter((c) => path.basename(c.split(' ')[0]) === 'claude' && !c.includes('--chrome-native-host')).length;
}

function sameKeys(a, b) {
  const ka = Object.keys(a || {}).sort().join(), kb = Object.keys(b || {}).sort().join();
  return ka === kb;
}

function switchTo(name, dry, force) {
  const target = store.read(PREFIX + name);
  if (!target) die(`No profile '${name}'. Saved: ${store.names().join(', ') || 'none'}`);
  const live = store.read(LIVE) || {};
  const cur = activeName(live);
  if (cur === name) return console.log(`Already on ${name}.`);
  if (dry) {
    return console.log(`Would save the current login to '${cur || '(unsaved!)'}', then load '${name}' ` +
      `(${target.oauthAccount.emailAddress}); ${Object.keys(live.mcpOAuth || {}).length} MCP logins kept.`);
  }
  if (live.claudeAiOauth && !cur) die('The active login is not saved under any profile; switching would lose it.\nSave it first: claude-switch save NAME');
  const running = openSessions();
  if (running && !force) {
    die(`${running} Claude session(s) still open. Each keeps its login in memory and writes it back when it renews, which undoes the switch.\n` +
      'Close them (quit VS Code, exit terminal sessions), then run this again. --force switches anyway.');
  }
  resaveActive(live);
  store.write(LIVE, { ...live, claudeAiOauth: target.claudeAiOauth });
  const check = store.read(LIVE) || {};
  if (uuidOf(check.claudeAiOauth) !== uuidOf(target.claudeAiOauth) || !sameKeys(check.mcpOAuth, live.mcpOAuth)) {
    store.write(LIVE, live);
    die('Write did not verify; restored the previous login.');
  }
  writeStateAccount(target.oauthAccount);
  console.log(`Switched to ${name} (${target.oauthAccount.emailAddress}). Restart open sessions and reload VS Code windows to pick it up.`);
}

function add(name) {
  if (store.names().includes(name)) die(`Profile '${name}' already exists.`);
  const live = store.read(LIVE) || {};
  if (live.claudeAiOauth && !resaveActive(live)) die('The active login is not saved under any profile; save it first: claude-switch save NAME');
  const r = spawnSync('claude', ['auth', 'login'], { stdio: 'inherit', shell: WIN });
  if (r.status !== 0) die('Login did not finish.');
  saveCurrent(name);
  console.log(`Saved the new login as ${name}.`);
}

function rename(from, to) {
  const data = store.read(PREFIX + from);
  if (!data) die(`No profile '${from}'. Saved: ${store.names().join(', ') || 'none'}`);
  if (store.names().includes(to)) die(`Profile '${to}' already exists.`);
  store.write(PREFIX + to, data);
  if (!store.read(PREFIX + to)) die('Could not save the new name; nothing was changed.');
  store.remove(PREFIX + from);
  console.log(`Renamed ${from} to ${to}.`);
}

function remove(name) {
  if (!store.read(PREFIX + name)) die(`No profile '${name}'. Saved: ${store.names().join(', ') || 'none'}`);
  if (activeName(store.read(LIVE) || {}) === name) {
    die(`'${name}' is the active account; removing it would leave the current login unsaved. Switch to another account first.`);
  }
  store.remove(PREFIX + name);
  console.log(`Removed ${name}. Sign in again with \`cc add ${name}\` if you need it back.`);
}

// Undocumented endpoints (taken from Claude Code itself); they may change without notice.
const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const TOKEN_URL = localOverride('CLAUDE_SWITCH_TOKEN_URL', 'https://platform.claude.com/v1/oauth/token');
const USAGE_URL = localOverride('CLAUDE_SWITCH_USAGE_URL', 'https://api.anthropic.com/api/oauth/usage');

// Overrides exist for testing against a local stub; anything else could leak a refresh token.
function localOverride(env, def) {
  const v = process.env[env];
  if (!v) return def;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(v)) die(`${env} may only point at http://127.0.0.1 or http://localhost.`);
  return v;
}

const expired = (o) => !o.expiresAt || o.expiresAt < Date.now() + 60e3;

function until(iso) {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60e3);
  if (!(m > 0)) return 'now';
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return d ? `${d}d${h}h` : `${h}h${String(m % 60).padStart(2, '0')}m`;
}
function at(iso) {
  const d = new Date(iso), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}
// A null window means none has started yet; a missing one means the reply changed shape.
const pct = (w) => w === null ? '  0%' : w && typeof w.utilization === 'number'
  ? `${Math.round(w.utilization)}%`.padStart(4) + (w.resets_at ? ` (resets ${at(w.resets_at)}, in ${until(w.resets_at)})` : '') : '   ?';

// The token server rotates the refresh token, so a lost response cannot be retried: one attempt only.
async function renew(name, data) {
  const o = data.claudeAiOauth;
  let r;
  try {
    r = await fetch(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15e3),
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: o.refreshToken, client_id: CLIENT_ID, scope: (o.scopes || []).join(' ') }),
    });
  } catch { throw new Error('could not reach the login server to renew this login'); }
  if (!r.ok) throw new Error(`login renewal refused (HTTP ${r.status}); sign in again: cc remove ${name} && cc add ${name}`);
  const j = await r.json().catch(() => ({}));
  if (typeof j.access_token !== 'string' || typeof j.expires_in !== 'number') throw new Error('login server sent an unexpected reply; nothing saved');
  const fresh = { ...o, accessToken: j.access_token, refreshToken: j.refresh_token || o.refreshToken, expiresAt: Date.now() + j.expires_in * 1000 };
  if (typeof j.scope === 'string' && j.scope) fresh.scopes = j.scope.split(' ');
  if (typeof j.refresh_token_expires_in === 'number') fresh.refreshTokenExpiresAt = Date.now() + j.refresh_token_expires_in * 1000;
  store.write(PREFIX + name, { ...data, claudeAiOauth: fresh });
  const check = (store.read(PREFIX + name) || {}).claudeAiOauth || {};
  if (check.accessToken !== fresh.accessToken || check.refreshToken !== fresh.refreshToken) {
    throw new Error(`renewed, but saving the new login failed; sign in again: cc remove ${name} && cc add ${name}`);
  }
  return fresh;
}

async function limitsOf(name, live) {
  let o;
  if (live) {
    // The active login belongs to the open sessions; renewing it here would race them.
    o = live.claudeAiOauth;
    if (expired(o)) throw new Error('login expired; open Claude Code once to renew it');
  } else {
    const data = store.read(PREFIX + name);
    o = data.claudeAiOauth;
    if (expired(o)) o = await renew(name, data);
  }
  let r;
  try {
    r = await fetch(USAGE_URL, { headers: { Authorization: `Bearer ${o.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(15e3) });
  } catch { throw new Error('could not reach the usage server'); }
  if (!r.ok) throw new Error(`usage request failed (HTTP ${r.status})`);
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('usage server sent an unexpected reply');
  return j;
}

async function allLimits(each) {
  const live = store.read(LIVE) || {};
  const cur = activeName(live);
  const names = store.names();
  if (!names.length) die('No saved profiles. Run: claude-switch save NAME');
  const rows = [];
  for (const n of names) {
    const row = { n, active: n === cur };
    try { row.j = await limitsOf(n, row.active ? live : null); } catch (e) { row.err = e.message; }
    rows.push(row);
    if (each) each(row);
  }
  return { cur, rows };
}

const mark = (r) => `${r.active ? '*' : ' '} ${r.n.padEnd(10)} `;

async function usage() {
  await allLimits((r) => console.log(mark(r) + (r.err || `5h ${pct(r.j.five_hour)}   week ${pct(r.j.seven_day)}`)));
}

const util = (w) => w === null ? 0 : w && typeof w.utilization === 'number' ? w.utilization : null;
// ponytail: fixed 90% cutoff; make it a flag if people want a different margin.
const NEAR = 90;

// The worse of the two windows decides; an account is usable while both are under NEAR.
function load(j) {
  const a = util(j.five_hour), b = util(j.seven_day);
  return a === null || b === null ? null : Math.max(a, b);
}
// When a full account drops back under NEAR: the latest reset among its full windows.
function freeAt(j) {
  return Math.max(...[j.five_hour, j.seven_day].filter((w) => util(w) >= NEAR).map((w) => Date.parse(w.resets_at) || Infinity));
}

async function smart(dry, force) {
  const { cur, rows } = await allLimits((r) => console.log(mark(r) + (r.err || `5h ${pct(r.j.five_hour)}   week ${pct(r.j.seven_day)}`)));
  for (const r of rows) r.load = r.j ? load(r.j) : null;
  const mine = rows.find((r) => r.active);
  if (!mine || mine.load === null) die(`\nCould not read the limits of the active account${cur ? ` (${cur})` : ''}; not switching.`);
  if (mine.load < NEAR) return console.log(`\n${cur} still has room (${Math.round(mine.load)}% used); staying on it.`);
  const best = rows.filter((r) => !r.active && r.load !== null && r.load < NEAR).sort((x, y) => x.load - y.load)[0];
  if (!best) {
    const next = rows.filter((r) => r.load !== null).map((r) => ({ n: r.n, t: freeAt(r.j) })).sort((x, y) => x.t - y.t)[0];
    return console.log(`\nEvery account is near its limit.` + (next && isFinite(next.t) ? ` ${next.n} frees up first, at ${at(new Date(next.t).toISOString())}.` : ''));
  }
  console.log(`\n${cur} is at ${Math.round(mine.load)}%; ${best.n} has the most room (${Math.round(best.load)}% used).`);
  switchTo(best.n, dry, force);
}

function setup() {
  if (WIN) {
    const prof = spawnSync('powershell', ['-NoProfile', '-Command', '$PROFILE'], { encoding: 'utf8' }).stdout.trim();
    if (!prof) die('Could not find your PowerShell profile path.');
    const line = 'function cc { claude-switch @args }';
    return appendOnce(prof, line, `\n# Claude Code account switch\n${line}\n`, 'Open a new PowerShell window, then run: cc');
  }
  // `cc` is the C compiler on macOS and Linux, so it is a shell function rather than an installed command.
  const rc = path.join(HOME, (process.env.SHELL || '').endsWith('bash') ? '.bashrc' : '.zshrc');
  const line = 'cc() { claude-switch "$@"; }';
  appendOnce(rc, line, `\n# Claude Code account switch: \`cc\` lists, \`cc NAME\` switches, \`cc add NAME\` adds\n${line}\n`,
    'Open a new terminal, then run: cc');
}

function appendOnce(file, marker, text, next) {
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur.includes(marker)) return console.log(`\`cc\` is already set up in ${file}.`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, text);
  console.log(`Added \`cc\` to ${file}. ${next}`);
}

const argv = process.argv.slice(2);
const dry = argv.includes('--dry-run'), force = argv.includes('--force');
const args = argv.filter((a) => a !== '--dry-run' && a !== '--force');
if (!args.length) status();
else if (args[0] === 'setup' && args.length === 1) setup();
else if ((args[0] === 'add' || args[0] === 'save') && args.length === 2) {
  if (args[0] === 'add') add(args[1]); else { saveCurrent(args[1]); console.log(`Saved the current login as ${args[1]}.`); }
} else if (args[0] === 'rename' && args.length === 3) rename(args[1], args[2]);
else if (args[0] === 'remove' && args.length === 2) remove(args[1]);
else if (args[0] === 'usage' && args.length === 1) usage().catch((e) => die(e.message));
else if (args[0] === 'smart' && args.length === 1) smart(dry, force).catch((e) => die(e.message));
else if (args.length === 1 && !args[0].startsWith('-') && !['add', 'save', 'rename', 'remove', 'setup', 'usage', 'smart'].includes(args[0]) && !['help', '--help', '-h'].includes(args[0])) switchTo(args[0], dry, force);
else console.log(USAGE);
