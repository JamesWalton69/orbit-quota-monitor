'use strict';

// CommonJS on purpose: Node's ESM loader commits ~35 MB extra private memory
// on Windows, while require() keeps the process around ~18-20 MB private.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const quotaLogicMod = require('./.local-build/quotaLogic.js');

const {
  MAX_RESET_HISTORY,
  applyHistoryAndResetEvents,
  buildResetRadar,
  classifyWindowTier,
  parseQuotaSummaryPayload,
  parseUserStatusPayload,
} = quotaLogicMod.default ?? quotaLogicMod;

const PORT = 3456;
const POLL_INTERVAL_MS = 60_000; // Background polling (runs even when browser is closed)
const UI_REFRESH_MS = 30_000;    // Auto-refresh interval while dashboard tab is open
const DIST_DIR = path.resolve('./webview-ui/site');
const MIN_ON_DEMAND_SCAN_MS = 5_000; // Throttle scans triggered by /api/state
const STATE_FILE = path.resolve('./.orbit-state.json');
const LEGACY_STATE_FILE = path.resolve('./.orbit-local-state.json');

const ALLOWED_WINDOW_NAMES = new Set(['5-Hour Quota', 'Weekly Quota']);

let quotaData = { accounts: {}, activeEmail: null, resetHistory: [] };
let lastError = null;
let lastSyncTime = 0;
let lastScanAttempt = 0;
let inFlightScan = null;

function formatCountdownWithSeconds(ms) {
  if (!ms || ms <= 0) return 'Available';
  const totalSec = Math.floor(ms / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${h}h ${pad(m)}m ${pad(s)}s`;
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

// ========================
// Collapse Per-Effort Variants into 1x 5-Hour + 1x Weekly Per Account
// ========================
function pickBestCandidate(candidates, now) {
  if (candidates.length === 0) return null;
  return candidates.reduce((best, cur) => {
    if (cur.percentage !== best.percentage) {
      return cur.percentage < best.percentage ? cur : best;
    }
    const curFuture = cur.resetTimestamp > now;
    const bestFuture = best.resetTimestamp > now;
    if (curFuture && !bestFuture) return cur;
    if (!curFuture && bestFuture) return best;
    if (curFuture && bestFuture) {
      return cur.resetTimestamp < best.resetTimestamp ? cur : best;
    }
    return best;
  });
}

function collapseToTwoWindows(accountData, now = Date.now()) {
  const fiveHourCandidates = [];
  const weeklyCandidates = [];

  for (const group of accountData.quotaGroups || []) {
    for (const b of group.buckets || []) {
      const entry = {
        percentage: typeof b.percentage === 'number' ? b.percentage : 0,
        resetTimestamp: Number(b.resetTimestamp) || 0,
        resetIn: b.resetIn || '',
      };
      if (b.window === 'weekly') {
        weeklyCandidates.push(entry);
      } else if (b.window === '5h') {
        fiveHourCandidates.push(entry);
      }
    }
  }

  for (const m of accountData.models || []) {
    const tier = m.windowTier || classifyWindowTier(m.resetTimestamp, now);
    const entry = {
      percentage: typeof m.percentage === 'number' ? m.percentage : 0,
      resetTimestamp: Number(m.resetTimestamp) || 0,
      resetIn: m.resetIn || '',
    };
    if (tier === 'weekly') {
      weeklyCandidates.push(entry);
    } else {
      fiveHourCandidates.push(entry);
    }
  }

  const collapsed = [];
  const best5h = pickBestCandidate(fiveHourCandidates, now);
  if (best5h) {
    collapsed.push({
      name: '5-Hour Quota',
      percentage: best5h.percentage,
      resetTimestamp: best5h.resetTimestamp,
      resetIn: formatCountdownWithSeconds(best5h.resetTimestamp - now),
      windowTier: '5h',
      history: [],
    });
  }

  const bestWeekly = pickBestCandidate(weeklyCandidates, now);
  if (bestWeekly) {
    collapsed.push({
      name: 'Weekly Quota',
      percentage: bestWeekly.percentage,
      resetTimestamp: bestWeekly.resetTimestamp,
      resetIn: formatCountdownWithSeconds(bestWeekly.resetTimestamp - now),
      windowTier: 'weekly',
      history: [],
    });
  }

  accountData.models = collapsed;
  return accountData;
}

// ========================
// Local Disk Persistence (Multi-Account History)
// ========================
function loadState() {
  try {
    // One-time migration from the old state filename if present
    const file = fs.existsSync(STATE_FILE) ? STATE_FILE : LEGACY_STATE_FILE;
    if (!fs.existsSync(file)) return;
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = Date.now();
    const accounts = stored.accounts || {};

    for (const acc of Object.values(accounts)) {
      acc.models = Array.isArray(acc.models) ? acc.models : [];
      const hasLegacyVariants = acc.models.some((m) => !ALLOWED_WINDOW_NAMES.has(m.name));
      if (hasLegacyVariants) {
        collapseToTwoWindows(acc, now);
      } else {
        for (const model of acc.models) {
          if (!model.windowTier) {
            model.windowTier = classifyWindowTier(model.resetTimestamp, now);
          }
        }
      }
    }

    const resetHistory = Array.isArray(stored.resetHistory)
      ? stored.resetHistory
          .filter((ev) => ALLOWED_WINDOW_NAMES.has(ev.modelName))
          .slice(-MAX_RESET_HISTORY)
      : [];

    quotaData = {
      accounts,
      activeEmail: stored.activeEmail ?? null,
      resetHistory,
    };
  } catch (err) {
    console.warn('[State Load Warning]', err.message);
  }
}

function saveState() {
  if (quotaData.resetHistory.length > MAX_RESET_HISTORY) {
    quotaData.resetHistory = quotaData.resetHistory.slice(-MAX_RESET_HISTORY);
  }
  try {
    // Compact JSON + atomic rename: smaller writes, never leaves a half-written state file
    const tmpFile = STATE_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(quotaData));
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.warn('[State Save Warning]', err.message);
  }
}

function applyOptimisticIfExpired() {
  const now = Date.now();
  for (const acc of Object.values(quotaData.accounts)) {
    for (const model of acc.models) {
      if (model.resetTimestamp > 0 && model.resetTimestamp <= now && model.percentage < 100) {
        model.percentage = 100;
        model.resetIn = 'Available';
        model.windowTier = classifyWindowTier(model.resetTimestamp, now);
        model.isOptimistic = true;
      }
    }
  }
}

// ========================
// Local Antigravity Daemon Scanner (Orbit Native Logic)
// ========================
function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function fetchRpc(port, csrfToken, protocol, methodName) {
  return new Promise((resolve) => {
    const payload =
      methodName === 'GetUserStatus'
        ? JSON.stringify({ metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' } })
        : '{}';
    const client = protocol === 'https' ? https : http;
    const req = client.request(
      {
        hostname: '127.0.0.1',
        port,
        path: `/exa.language_server_pb.LanguageServerService/${methodName}`,
        method: 'POST',
        headers: {
          'Connect-Protocol-Version': '1',
          'X-Codeium-Csrf-Token': csrfToken,
          'Content-Type': 'application/json',
        },
        timeout: 5000,
        rejectUnauthorized: false,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.write(payload);
    req.end();
  });
}

// Sync reads are intentional here: async fs.promises.readFile in a loop over the
// ~130 hub_*.json files retains ~33 MB of private buffers, sync reads stay flat.
// The netstat.exe spawn is gone too: hub_*.json already carries the ports and
// isProcessAlive(pid) is enough to skip stale descriptors.
function collectAgyHubTargets() {
  const daemonDir = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
  let entries;
  try {
    entries = fs.readdirSync(daemonDir);
  } catch {
    return [];
  }

  const targets = [];
  for (const name of entries) {
    if (!/^hub_\d+\.json$/i.test(name)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(daemonDir, name), 'utf8'));
      const pid = Number(parsed?.pid);
      const csrfToken = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken.trim() : '';
      if (!csrfToken) continue;
      if (!isProcessAlive(pid)) continue;

      const ports = [];
      const httpsPort = Number(parsed?.httpsPort);
      const httpPort = Number(parsed?.httpPort);
      if (Number.isInteger(httpsPort) && httpsPort > 0 && httpsPort <= 65535) {
        ports.push({ port: httpsPort, protocol: 'https' });
      }
      if (Number.isInteger(httpPort) && httpPort > 0 && httpPort <= 65535) {
        ports.push({ port: httpPort, protocol: 'http' });
      }
      if (ports.length > 0) targets.push({ csrfToken, ports });
    } catch {
      // Ignore transient/malformed daemon descriptor files
    }
  }
  return targets;
}

function applyParsedAccount(accountData) {
  const now = Date.now();
  const existing = quotaData.accounts[accountData.email];

  if (!accountData.quotaGroups && existing?.quotaGroups) {
    accountData.quotaGroups = existing.quotaGroups;
    accountData.quotaSummaryDescription = existing.quotaSummaryDescription;
  }

  collapseToTwoWindows(accountData, now);

  const result = applyHistoryAndResetEvents(
    existing?.models,
    accountData.models,
    accountData.email,
    quotaData.resetHistory
  );
  accountData.models = result.models;
  quotaData.resetHistory = result.resetHistory;
  quotaData.accounts[accountData.email] = accountData;
  quotaData.activeEmail = accountData.email;
}

async function runDaemonScan() {
  lastScanAttempt = Date.now();
  applyOptimisticIfExpired();
  const targets = collectAgyHubTargets();
  const seenKeys = new Set();
  let updated = false;

  for (const target of targets) {
    for (const ep of target.ports) {
      const key = `${ep.protocol}:${ep.port}:${target.csrfToken}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const statusResp = await fetchRpc(ep.port, target.csrfToken, ep.protocol, 'GetUserStatus');
      if (!statusResp) continue;

      const accountData = parseUserStatusPayload(statusResp);
      if (!accountData) continue;

      const summaryResp = await fetchRpc(ep.port, target.csrfToken, ep.protocol, 'RetrieveUserQuotaSummary');
      const summary = summaryResp ? parseQuotaSummaryPayload(summaryResp) : null;
      if (summary) {
        accountData.quotaGroups = summary.groups;
        accountData.quotaSummaryDescription = summary.description;
      }

      applyParsedAccount(accountData);
      updated = true;
      break;
    }
  }

  if (updated) {
    lastError = null;
    lastSyncTime = Date.now();
    saveState();
    console.log(
      `[${new Date().toLocaleTimeString()}] Synced active: ${quotaData.activeEmail} (${Object.keys(quotaData.accounts).length} total account(s) cached)`
    );
  } else if (Object.keys(quotaData.accounts).length === 0) {
    lastError = 'No active Antigravity daemon found in ~/.gemini/antigravity/daemon/hub_*.json. Make sure Antigravity is running and signed in.';
  }
}

function scanLocalDaemons() {
  if (!inFlightScan) {
    inFlightScan = runDaemonScan().finally(() => {
      inFlightScan = null;
    });
  }
  return inFlightScan;
}

// ========================
// WebviewStatePayload Builder
// ========================
function buildWebviewState() {
  const now = Date.now();
  const emptyToggles = {
    notifyOnRadar60m: false,
    notifyOnWarning: false,
    notifyOnEmpty: false,
    notifyOnRestored: false,
  };
  return {
    quota: quotaData,
    radar: buildResetRadar(quotaData.accounts, quotaData.activeEmail, quotaData.resetHistory, now),
    pinnedModels: [],
    themeConfig: {
      theme: 'classic',
      customTheme: {
        background: '#0f172a',
        card: '#1e293b',
        accent: '#38bdf8',
        textPrimary: '#f8fafc',
        textSecondary: '#94a3b8',
      },
    },
    bots: {
      enableRadarNotification: false,
      telegram: { enabled: false, chatId: '', hasBotToken: false, ...emptyToggles },
      whatsapp: {
        enabled: false,
        mode: 'meta-cloud',
        phoneNumberId: '',
        recipientPhone: '',
        bridgeUrl: '',
        hasAccessToken: false,
        hasBridgeApiKey: false,
        ...emptyToggles,
      },
      cloudflare: { enabled: false, syncUrl: '', hasSyncSecret: false },
    },
    thresholds: {
      warning: 70,
      critical: 90,
      notificationWarning: 20,
    },
    generatedAt: now,
    syncedAt: lastSyncTime || now,
    awaitingFirstSync: false,
    awaitingManualRefresh: false,
    ...(lastError ? { hostingError: lastError } : {}),
  };
}

// ========================
// Auto-Refresh + No Avg + Numeric 5h Limit + Live 1s Countdowns
// ========================
const LIVE_CLIENT_SCRIPT = String.raw`
<style>
  .orbit-hide-col { display: none !important; }
  .orbit-managed-cell > :not(.orbit-custom-cell) { display: none !important; }
  .orbit-custom-cell { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .orbit-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.45;
    white-space: nowrap;
  }
  .orbit-pill-5h-high { background: rgba(34, 197, 94, 0.16); color: #4ade80; }
  .orbit-pill-5h-mid  { background: rgba(245, 158, 11, 0.18); color: #fbbf24; }
  .orbit-pill-5h-low  { background: rgba(239, 68, 68, 0.18); color: #f87171; }
  .orbit-pill-wk-high { background: rgba(139, 92, 246, 0.22); color: #c4b5fd; }
  .orbit-pill-wk-mid  { background: rgba(245, 158, 11, 0.18); color: #fbbf24; }
  .orbit-pill-wk-low  { background: rgba(234, 88, 12, 0.24); color: #fb923c; }
  .orbit-sub {
    margin-top: 3px;
    font-size: 11px;
    color: #94a3b8;
    white-space: nowrap;
  }
  .orbit-age-fresh { font-size: 12px; color: #94a3b8; white-space: nowrap; }
  .orbit-age-stale { font-size: 12px; font-weight: 600; color: #f59e0b; white-space: nowrap; }
  html[data-agq-theme="light"] .orbit-pill-5h-high { background: rgba(22, 163, 74, 0.14); color: #15803d; }
  html[data-agq-theme="light"] .orbit-pill-5h-mid  { background: rgba(217, 119, 6, 0.14); color: #b45309; }
  html[data-agq-theme="light"] .orbit-pill-5h-low  { background: rgba(220, 38, 38, 0.12); color: #b91c1c; }
  html[data-agq-theme="light"] .orbit-pill-wk-high { background: rgba(124, 58, 237, 0.12); color: #6d28d9; }
  html[data-agq-theme="light"] .orbit-pill-wk-mid  { background: rgba(217, 119, 6, 0.14); color: #b45309; }
  html[data-agq-theme="light"] .orbit-pill-wk-low  { background: rgba(234, 88, 12, 0.14); color: #c2410c; }
  html[data-agq-theme="light"] .orbit-sub { color: #64748b; }
  html[data-agq-theme="light"] .orbit-age-fresh { color: #64748b; }
  html[data-agq-theme="light"] .orbit-age-stale { color: #b45309; }
</style>
<script>
(function () {
  var intervalMs = __UI_REFRESH_MS__;
  var lastFetchAt = Date.now();
  var latestState = window.__ORBIT_SNAPSHOT__ || null;
  var origFetch = window.fetch.bind(window);
  var observer = null;
  var rafScheduled = false;

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var p = origFetch(input, init);
    if (url.indexOf('/api/state') !== -1) {
      lastFetchAt = Date.now();
      p.then(function (res) {
        if (!res || !res.ok) return null;
        return res.clone().json();
      }).then(function (data) {
        if (data && data.quota) {
          latestState = data;
          schedulePatch();
        }
      }).catch(function () {});
    }
    return p;
  };

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function fmtCountdown(ms) {
    if (!ms || ms <= 0) return 'Ready';
    var totalSec = Math.floor(ms / 1000);
    var d = Math.floor(totalSec / 86400);
    var h = Math.floor((totalSec % 86400) / 3600);
    var m = Math.floor((totalSec % 3600) / 60);
    var s = totalSec % 60;
    if (d > 0) return d + 'd ' + h + 'h ' + pad2(m) + 'm ' + pad2(s) + 's';
    if (h > 0) return h + 'h ' + pad2(m) + 'm ' + pad2(s) + 's';
    if (m > 0) return m + 'm ' + pad2(s) + 's';
    return s + 's';
  }

  function fmtAge(ms) {
    if (!ms || ms < 0) return '0s ago';
    var totalSec = Math.floor(ms / 1000);
    var h = Math.floor(totalSec / 3600);
    var m = Math.floor((totalSec % 3600) / 60);
    var s = totalSec % 60;
    if (h > 0) return h + 'h ' + pad2(m) + 'm ' + pad2(s) + 's ago';
    if (m > 0) return m + 'm ' + pad2(s) + 's ago';
    return s + 's ago';
  }

  function fmtClock(ts, includeDate) {
    if (!ts || ts <= 0) return '';
    var dt = new Date(ts);
    var hm = pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
    if (!includeDate) return 'at ' + hm;
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return 'at ' + months[dt.getMonth()] + ' ' + dt.getDate() + ', ' + hm;
  }

  function getMetrics(acc, now) {
    var pct5h = null;
    var ts5h = 0;
    var pctWeekly = null;
    var tsWeekly = 0;
    var weeklyLabel = 'Weekly Quota';

    var models = acc.models || [];
    for (var i = 0; i < models.length; i++) {
      var m = models[i];
      if (m.windowTier === '5h' || m.name === '5-Hour Quota') {
        pct5h = typeof m.percentage === 'number' ? Math.round(m.percentage) : pct5h;
        ts5h = Number(m.resetTimestamp) || ts5h;
      } else if (m.windowTier === 'weekly' || m.name === 'Weekly Quota') {
        pctWeekly = typeof m.percentage === 'number' ? Math.round(m.percentage) : pctWeekly;
        tsWeekly = Number(m.resetTimestamp) || tsWeekly;
      }
    }

    var groups = acc.quotaGroups || [];
    for (var g = 0; g < groups.length; g++) {
      if (groups[g].displayName) weeklyLabel = groups[g].displayName;
      var buckets = groups[g].buckets || [];
      for (var b = 0; b < buckets.length; b++) {
        var bk = buckets[b];
        if (bk.window === '5h') {
          if (pct5h === null && typeof bk.percentage === 'number') pct5h = Math.round(bk.percentage);
          if (!ts5h && bk.resetTimestamp) ts5h = Number(bk.resetTimestamp);
        } else if (bk.window === 'weekly') {
          if (pctWeekly === null && typeof bk.percentage === 'number') pctWeekly = Math.round(bk.percentage);
          if (!tsWeekly && bk.resetTimestamp) tsWeekly = Number(bk.resetTimestamp);
        }
      }
    }

    if (ts5h > 0 && ts5h <= now && (pct5h === null || pct5h < 100)) pct5h = 100;
    if (tsWeekly > 0 && tsWeekly <= now && (pctWeekly === null || pctWeekly < 100)) pctWeekly = 100;

    return {
      pct5h: pct5h,
      ts5h: ts5h,
      pctWeekly: pctWeekly,
      tsWeekly: tsWeekly,
      weeklyLabel: weeklyLabel,
      lastUpdated: Number(acc.lastUpdated) || 0,
    };
  }

  function ensureCustomBox(cell, role) {
    if (!cell.classList.contains('orbit-managed-cell')) {
      cell.classList.add('orbit-managed-cell');
    }
    var box = cell.querySelector(':scope > .orbit-custom-cell[data-orbit-role="' + role + '"]');
    if (!box) {
      box = document.createElement('div');
      box.className = 'orbit-custom-cell';
      box.setAttribute('data-orbit-role', role);
      cell.appendChild(box);
    }
    return box;
  }

  function setTwoLineBox(box, pillClass, pillText, subText) {
    var pill = box.querySelector('.orbit-pill');
    var sub = box.querySelector('.orbit-sub');
    if (!pill) {
      pill = document.createElement('div');
      box.appendChild(pill);
    }
    if (!sub) {
      sub = document.createElement('div');
      sub.className = 'orbit-sub';
      box.appendChild(sub);
    }
    if (pill.className !== 'orbit-pill ' + pillClass) pill.className = 'orbit-pill ' + pillClass;
    if (pill.textContent !== pillText) pill.textContent = pillText;
    if (sub.textContent !== subText) sub.textContent = subText;
  }

  function render5hCell(cell, m, now) {
    var box = ensureCustomBox(cell, '5h');
    var pct = m.pct5h !== null ? m.pct5h : 100;
    var hasFuture = m.ts5h > now;
    var isFull = pct >= 100;
    // A full, unused window is not counting down to anything: show "Full" with
    // a static reset clock instead of a live timer that looks like usage.
    var timerText = isFull ? 'Full' : (hasFuture ? fmtCountdown(m.ts5h - now) : 'Ready');
    var pillText = pct + '% left \u00b7 ' + timerText;
    // Google rolls an unused window's reset timestamp forward with the clock,
    // so showing it for a 100% window looks like a slow countdown. Hide it.
    var subText = isFull ? '5h window full' : (hasFuture ? fmtClock(m.ts5h, false) : '5h ready');
    var pillClass = pct >= 50 ? 'orbit-pill-5h-high' : (pct >= 20 ? 'orbit-pill-5h-mid' : 'orbit-pill-5h-low');
    setTwoLineBox(box, pillClass, pillText, subText);
  }

  function renderWeeklyCell(cell, m, now) {
    var box = ensureCustomBox(cell, 'weekly');
    if (m.pctWeekly === null && !m.tsWeekly) {
      setTwoLineBox(box, 'orbit-pill-wk-high', 'No weekly cap', '5h window only');
      return;
    }
    var pct = m.pctWeekly !== null ? m.pctWeekly : 100;
    var hasFuture = m.tsWeekly > now;
    var isFull = pct >= 100;
    var timerText = isFull ? 'Full' : (hasFuture ? fmtCountdown(m.tsWeekly - now) : 'Ready');
    var pillText = pct + '% left \u00b7 ' + timerText;
    var subText = isFull ? m.weeklyLabel : ((hasFuture ? fmtClock(m.tsWeekly, true) + ' \u00b7 ' : '') + m.weeklyLabel);
    var pillClass = pct >= 50 ? 'orbit-pill-wk-high' : (pct >= 20 ? 'orbit-pill-wk-mid' : 'orbit-pill-wk-low');
    setTwoLineBox(box, pillClass, pillText, subText);
  }

  function renderAgeCell(cell, m, now) {
    var box = ensureCustomBox(cell, 'age');
    var ageMs = m.lastUpdated > 0 ? Math.max(0, now - m.lastUpdated) : 0;
    var text = fmtAge(ageMs);
    var cls = ageMs >= 1800000 ? 'orbit-custom-cell orbit-age-stale' : 'orbit-custom-cell orbit-age-fresh';
    if (box.className !== cls) box.className = cls;
    if (box.textContent !== text) box.textContent = text;
  }

  function patchDashboard() {
    if (!latestState || !latestState.quota || !latestState.quota.accounts || !document.body) return;
    var accounts = latestState.quota.accounts;
    var emails = Object.keys(accounts).sort(function (a, b) { return b.length - a.length; });
    if (emails.length === 0) return;

    if (observer) observer.disconnect();
    try {
      var now = Date.now();
      var tables = document.querySelectorAll('table');
      for (var t = 0; t < tables.length; t++) {
        var table = tables[t];
        var ths = table.querySelectorAll('thead tr th');
        if (ths.length === 0) continue;

        var avgIdx = -1;
        var fiveHIdx = -1;
        var weeklyIdx = -1;
        var ageIdx = -1;

        for (var c = 0; c < ths.length; c++) {
          var label = (ths[c].textContent || '').trim();
          if (/^avg$/i.test(label)) avgIdx = c;
          else if (/^5h\s*(reset|limit|quota)/i.test(label)) fiveHIdx = c;
          else if (/^weekly\s*reset/i.test(label)) weeklyIdx = c;
          else if (/^snapshot\s*age/i.test(label)) ageIdx = c;
        }

        if (avgIdx !== -1) ths[avgIdx].classList.add('orbit-hide-col');
        // The React table already labels this column "5h reset"; the old vanilla
        // dashboard needed a rename, but appending a second label stacks two
        // headers on top of each other here, so leave it alone.

        var rows = table.querySelectorAll('tbody tr');
        for (var r = 0; r < rows.length; r++) {
          var row = rows[r];
          var tds = row.querySelectorAll('td');
          if (tds.length === 0) continue;

          if (avgIdx !== -1 && tds[avgIdx]) {
            tds[avgIdx].classList.add('orbit-hide-col');
          }

          var rowText = row.textContent || '';
          var matchedAcc = null;
          for (var e = 0; e < emails.length; e++) {
            if (rowText.indexOf(emails[e]) !== -1) {
              matchedAcc = accounts[emails[e]];
              break;
            }
          }
          if (!matchedAcc) continue;

          var metrics = getMetrics(matchedAcc, now);
          if (fiveHIdx !== -1 && tds[fiveHIdx]) render5hCell(tds[fiveHIdx], metrics, now);
          if (weeklyIdx !== -1 && tds[weeklyIdx]) renderWeeklyCell(tds[weeklyIdx], metrics, now);
          if (ageIdx !== -1 && tds[ageIdx]) renderAgeCell(tds[ageIdx], metrics, now);
        }
      }
    } finally {
      if (observer && document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
      }
    }
  }

  function schedulePatch() {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(function () {
      rafScheduled = false;
      patchDashboard();
    });
  }

  function triggerAutoRefresh() {
    if (document.visibilityState !== 'visible') return;
    var before = lastFetchAt;
    window.dispatchEvent(new CustomEvent('agq:browserRefresh'));
    setTimeout(function () {
      if (lastFetchAt === before) {
        var btns = document.querySelectorAll('button');
        for (var i = 0; i < btns.length; i++) {
          if (!btns[i].disabled && /refresh/i.test(btns[i].textContent || '')) {
            btns[i].click();
            break;
          }
        }
      }
    }, 400);
  }

  function initObserver() {
    if (!document.body) {
      setTimeout(initObserver, 50);
      return;
    }
    observer = new MutationObserver(schedulePatch);
    observer.observe(document.body, { childList: true, subtree: true });
    patchDashboard();
  }

  initObserver();
  setInterval(patchDashboard, 1000);
  setInterval(triggerAutoRefresh, intervalMs);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      patchDashboard();
      if (Date.now() - lastFetchAt > 5000) triggerAutoRefresh();
    }
  });
})();
</script>`.replace('__UI_REFRESH_MS__', String(UI_REFRESH_MS));

function serveIndexHtml(res) {
  const indexPath = path.join(DIST_DIR, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const snapshotJson = JSON.stringify(buildWebviewState()).replace(/<\//g, '<\\/');
  // Apply a saved browser theme before first paint so Light mode never flashes dark.
  const earlyTheme = `<script>(function(){try{var t=localStorage.getItem('agq.pages.theme');var r=document.documentElement;if(t==='light'){r.classList.remove('dark');r.setAttribute('data-agq-theme','light');}else if(t==='classic'||t==='vibrant'||t==='native'||t==='custom'){r.setAttribute('data-agq-theme',t);}}catch(e){}})();</script>`;
  const injected = `${earlyTheme}\n<script>window.__ORBIT_SNAPSHOT__ = ${snapshotJson};</script>\n${LIVE_CLIENT_SCRIPT}`;
  if (html.includes('</head>')) {
    html = html.replace('</head>', `${injected}\n</head>`);
  } else if (html.includes('</body>')) {
    html = html.replace('</body>', `${injected}\n</body>`);
  } else {
    html = `${html}\n${injected}`;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

// ========================
// Local HTTP Server (127.0.0.1 only)
// ========================
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/state') {
    if (Date.now() - Math.max(lastSyncTime, lastScanAttempt) > MIN_ON_DEMAND_SCAN_MS) {
      await scanLocalDaemons();
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    return res.end(JSON.stringify(buildWebviewState()));
  }

  if (urlPath === '/' || urlPath === '/index.html') {
    return serveIndexHtml(res);
  }

  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(DIST_DIR, safePath);

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath);
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    // Vite emits content-hashed filenames under /assets/, so they can be cached forever
    if (urlPath.startsWith('/assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    }
    res.writeHead(200, headers);
    // Sync read on purpose: createReadStream/fs.promises wake Node's async fs pool,
    // which commits ~32 MB extra private memory on Windows. Local assets are tiny.
    return res.end(fs.readFileSync(filePath));
  }

  return serveIndexHtml(res);
});

loadState();
void scanLocalDaemons();
setInterval(scanLocalDaemons, POLL_INTERVAL_MS);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Orbit 100% local dashboard running at http://127.0.0.1:${PORT}`);
});

function shutdown() {
  try {
    saveState();
  } catch {
    // ignore
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
