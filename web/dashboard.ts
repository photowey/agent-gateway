import { getLocale, initLocale, onLocaleChange, t, type MessageKey } from './i18n';
import { logTags } from './messages';
import { $, api, copyText, errorText, esc, initToolbar, setIcon, toast } from './ui';
import { initStations, renderStations } from './stations';
import { initWorkspace } from './workspace';
import { initRequestOverview } from './request-overview';
import type { GatewayConfig, LogEntry, Settings } from './types';

const fields = {
  swFailover: 'auto_failover',
  swCacheKey: 'inject_cache_key',
  swBreakpoint: 'inject_breakpoint',
  inpTestModel: 'test_model',
  inpLogLimit: 'log_limit',
} as const;
const modes = Array.from(document.querySelectorAll<HTMLInputElement>('input[name=mode]'));
const pending = new Set<keyof Settings>();
let revision = 0;
let paused = false;
let lastLogs: LogEntry[] = [];
let settings: Settings;
let currentConfig: GatewayConfig | undefined;
let savedTimer: number;
let connected: boolean | undefined;
let saveStatus: MessageKey = 'autosave';

function setSaveStatus(status: MessageKey) {
  saveStatus = status;
  $('saveState').textContent = t(status);
}

function updateMode() {
  const manual = modes[0].checked;
  $('swFailover').disabled = manual || pending.has('auto_failover');
  $('swFailover').checked = !manual && settings.auto_failover;
  $('modeHint').textContent = t(manual ? 'manualHint' : 'autoHint');
}

function renderOverview(cfg: GatewayConfig) {
  if (!document.getElementById('summaryActive')) return;
  const active = cfg.upstreams.find(up => up.id === cfg.active && up.enabled);
  $('summaryActive').textContent = active?.name || t('noActiveUpstream');
  $('summaryEnabled').textContent = String(cfg.upstreams.filter(up => up.enabled).length);
  $('summaryMode').textContent = t(cfg.mode === 'manual' ? 'manual' : 'auto');
}

function renderSettings(cfg: Settings) {
  settings = cfg;
  for (const radio of modes) radio.checked = radio.value === cfg.mode;
  $('swCacheKey').checked = !!cfg.inject_cache_key;
  $('swBreakpoint').checked = !!cfg.inject_breakpoint;
  if ($('inpTestModel') !== document.activeElement) $('inpTestModel').value = cfg.test_model || '';
  if ($('inpLogLimit') !== document.activeElement) $('inpLogLimit').value = String(cfg.log_limit);
  updateMode();
}

async function saveSetting<Key extends keyof Settings>(key: Key, value: Settings[Key], inputs: HTMLInputElement[]) {
  ++revision;
  pending.add(key);
  for (const field of inputs) field.disabled = true;
  setSaveStatus('saving');
  window.clearTimeout(savedTimer);
  try {
    await api('/api/settings', 'POST', { [key]: value });
    settings[key] = value;
    setSaveStatus('saved');
  } catch (err) {
    toast(errorText(err), false);
    setSaveStatus('notSaved');
  } finally {
    pending.delete(key);
    for (const field of inputs) field.disabled = false;
    if (!pending.size) {
      renderSettings(settings);
      savedTimer = window.setTimeout(() => setSaveStatus('autosave'), 2500);
      refresh();
    }
  }
}

function logLine(entry: LogEntry) {
  const match = /^\[([^\]]+)\]\s*(.*)$/.exec(entry.msg);
  const tag = match?.[1];
  const category = tag && Object.hasOwn(logTags, tag) ? logTags[tag] : undefined;
  const type = tag ? (getLocale() === 'en' ? category?.en ?? tag : tag) : t('systemLog');
  const msg = match?.[2] ?? entry.msg;
  const style = category?.tone ?? (/HTTP 5\d\d/.test(entry.msg) ? 'error' : '');
  return '<div class="log-line ' + style + '"><time title="' + esc(entry.time) + '">' + esc(entry.time.slice(-8)) +
    '</time><span class="log-label">' + esc(type) + '</span><span class="message">' + esc(msg) + '</span></div>';
}

function renderLogs(entries: LogEntry[], force = false) {
  if (!force && (paused || (lastLogs.length && JSON.stringify(entries) === JSON.stringify(lastLogs)))) return;
  const box = $('log');
  const follow = !lastLogs.length || box.scrollHeight - box.scrollTop - box.clientHeight < 24;
  lastLogs = entries;
  box.innerHTML = entries.map(logLine).join('') || '<p class="muted">' + t('noLogs') + '</p>';
  $('copyLogs').disabled = !entries.length;
  if (follow) box.scrollTop = box.scrollHeight;
}

function connectionState(online: boolean) {
  connected = online;
  $('online').className = 'status ' + (online ? 'live' : 'error');
  $('onlineText').textContent = t(online ? 'online' : 'offline');
  $('notice').hidden = online;
  $('notice').textContent = online ? '' : t('reconnecting');
  $('preferences').disabled = !online;
}

// Keep pending settings when a stale poll returns. Sync routing state even while logs are paused.
async function refresh() {
  void refreshRequestStats();
  const version = ++revision;
  try {
    const [cfg, logs] = await Promise.all([
      api<GatewayConfig>('/api/config'),
      paused || $('logPanel').hidden ? null : api<LogEntry[]>('/api/logs'),
    ]);
    if (version !== revision) return;
    connectionState(true);
    if (!pending.size) renderSettings(cfg);
    currentConfig = cfg;
    renderOverview(cfg);
    renderStations(cfg);
    if (logs) renderLogs(logs);
  } catch {
    if (version === revision) connectionState(false);
  }
}

for (const id of Object.keys(fields) as (keyof typeof fields)[]) {
  const key = fields[id];
  const field = $(id);
  field.onchange = () => {
    if (!field.reportValidity()) return;
    const value = field.type === 'checkbox' ? field.checked : field.type === 'number' ? field.valueAsNumber : field.value.trim();
    return saveSetting(key, value, [field]);
  };
}
$('inpTestModel').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) $('inpTestModel').blur();
};
$('inpLogLimit').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) $('inpLogLimit').blur();
};
for (const mode of modes) {
  mode.onchange = () => {
    updateMode();
    const value = mode.value;
    if (value === 'auto' || value === 'manual') saveSetting('mode', value, modes);
  };
}
$('refresh').onclick = async () => {
  $('refresh').disabled = true;
  $('refresh').querySelector('.icon')?.classList.add('spin');
  await Promise.all([refresh(), new Promise(resolve => setTimeout(resolve, 400))]);
  $('refresh').querySelector('.icon')?.classList.remove('spin');
  $('refresh').disabled = false;
};
function updateLogControls() {
  const full = $('logPanel').classList.contains('expanded');
  setIcon('pauseLogs', paused ? 'player-play' : 'player-pause', t(paused ? 'resumeLogs' : 'pauseLogs'));
  $('refreshState').textContent = t(paused ? 'logsPaused' : 'logRefresh');
  setIcon('expandLogs', full ? 'minimize' : 'maximize', t(full ? 'collapseLogs' : 'expandLogs'));
}

$('pauseLogs').onclick = () => {
  paused = !paused;
  updateLogControls();
  if (!paused) refresh();
};
$('copyLogs').onclick = () => copyText(lastLogs.map(l => l.time + ' ' + l.msg).join('\n'), $('copyLogs'));
$('expandLogs').onclick = () => {
  $('logPanel').classList.toggle('expanded');
  updateLogControls();
};

initLocale();
initToolbar();
const refreshRequestStats = initRequestOverview();
initWorkspace(refresh);
initStations(refresh);
updateLogControls();
onLocaleChange(() => {
  if (connected !== undefined) connectionState(connected);
  if (settings) updateMode();
  if (currentConfig) renderOverview(currentConfig);
  setSaveStatus(saveStatus);
  updateLogControls();
  renderLogs(lastLogs, true);
});
setInterval(() => { if (!document.hidden) refresh(); }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
refresh();
