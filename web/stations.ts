import { onLocaleChange, t } from './i18n';
import { $, api, errorText, esc, icon, setIcon, toast } from './ui';
import type { GatewayConfig, Upstream } from './types';

const menu = $('stationMenu');
const testing = new Set<string>();
const latency = new Map<string, number>();
let cfg: Pick<GatewayConfig, 'upstreams' | 'active'> = { upstreams: [], active: null };
let selected: Upstream | undefined;
let menuButton: HTMLButtonElement | undefined;
let editingId: string | undefined;
let deletingId: string | undefined;
let revealedSavedKey = false;
let keyRequest: Promise<{ api_key: string }> | undefined;
let refresh: () => Promise<void>;

const endpoint = (id: string) => '/api/upstreams/' + encodeURIComponent(id);

// Generate each upstream's icon locally and keep it stable across searches, switches, and refreshes.
function avatar(id: string, index: number) {
  let seed = 17;
  for (const char of id) seed = (Math.imul(seed, 31) + (char.codePointAt(0) ?? 0)) | 0;
  let cells = '';
  for (let y = 0; y < 5; y++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    const bits = (seed >>> 16) % 6 + 1;
    for (const x of [0, 1, 2, 1, 0]) cells += bits & (1 << x) ? '<i class="on"></i>' : '<i></i>';
  }
  return '<span aria-hidden="true" class="avatar c' + (index % 6) + '">' + cells + '</span>';
}

function status(up: Upstream) {
  if (!up.enabled) return '<span class="status"><span class="dot"></span>' + t('stationDisabled') + '</span>';
  if (up.last_error) {
    return '<button class="ghost status error" data-action="detail" title="' + esc(up.last_error) + '">' +
      icon('alert-circle') + t('stationError') + '</button>';
  }
  return '<span class="status online"><span class="dot"></span>' + t('stationEnabled') + '</span>';
}

function testContent(id: string) {
  if (testing.has(id)) return icon('loader-2') + t('testing');
  if (latency.has(id)) return '<span data-latency>' + esc(latency.get(id)) + ' ms</span>';
  return icon('activity') + t('test');
}

function stationRow({ up, index }: { up: Upstream; index: number }) {
  const current = up.id === cfg.active && up.enabled;
  const count = Number(up.fail_count) || 0;
  const timeout = (up.timeout_ms || 600000) / 1000;
  const activate = current
    ? '<span id="activeBadge" class="current">' + icon('check') + t('stationActive') + '</span>'
    : '<button class="activate" data-action="activate"' + (up.enabled ? '' : ' disabled') + '>' + t('activateStation') + '</button>';
  return '<tr data-index="' + index + '" class="' + (up.enabled ? '' : 'disabled') + '">'
    + '<td><div class="station">' + avatar(up.id, index)
    + '<div class="station-data"><span class="station-name" title="' + esc(up.name) + '">' + esc(up.name) + '</span>'
    + '<span class="station-url" title="' + esc(up.base_url) + '">' + esc(up.base_url) + '</span></div></div></td>'
    + '<td>' + status(up) + '</td>'
    + '<td class="' + (count ? 'danger-text' : '') + '">' + count + '</td><td>' + timeout + ' s</td>'
    + '<td><div class="actions row-actions">'
    + '<span class="mobile-meta">' + t('mobileStats', { count, timeout }) + '</span>'
    + '<button class="ghost test" data-action="test" title="' + esc(t('testHint')) + '"'
    + (testing.has(up.id) ? ' disabled' : '') + '>' + testContent(up.id) + '</button>' + activate
    + '<button class="ghost icon-button" aria-label="' + esc(t('moreActions', { name: up.name })) + '" data-action="menu"'
    + ' aria-controls="stationMenu" aria-expanded="false">' + icon('dots') + '</button></div></td></tr>';
}

function renderList() {
  closeMenu();
  const query = $('search').value.trim().toLowerCase();
  const rows = cfg.upstreams.map((up, index) => ({ up, index }))
    .filter(({ up }) => (up.name + ' ' + up.base_url).toLowerCase().includes(query))
    .sort((a, b) => Number(b.up.id === cfg.active) - Number(a.up.id === cfg.active));
  $('count').textContent = query
    ? t('filteredStationCount', { shown: rows.length, total: cfg.upstreams.length })
    : t('stationCount', { count: cfg.upstreams.length });
  $('count').hidden = false;
  $('loading').hidden = true;
  $('stationTable').hidden = !rows.length;
  $('empty').hidden = !!rows.length;
  $('upstreams').innerHTML = rows.map(stationRow).join('');
  if (rows.length) return;
  $('emptyMark').innerHTML = icon(query ? 'zoom-cancel' : 'server');
  $('emptyTitle').textContent = t(query ? 'noMatches' : 'noStations');
  $('emptyDetail').textContent = t(query ? 'tryAnotherSearch' : 'addStationHint');
  $('emptyAction').textContent = t(query ? 'clearSearch' : 'viewGuide');
  $('emptyAction').onclick = () => {
    if (!query) return $('guide').showModal();
    $('search').value = '';
    renderList();
    $('search').focus();
  };
}

export function renderStations(next: GatewayConfig) {
  if (cfg.active === next.active && JSON.stringify(cfg.upstreams) === JSON.stringify(next.upstreams) && $('loading').hidden) return;
  cfg = next;
  for (const up of cfg.upstreams) if (up.last_error) latency.delete(up.id);
  renderList();
}

function closeMenu(restore = false) {
  if (menu.hidden) return;
  menu.hidden = true;
  menuButton?.setAttribute('aria-expanded', 'false');
  if (restore) menuButton?.focus({ preventScroll: true });
}

function showMenu(button: HTMLButtonElement, up: Upstream) {
  const same = !menu.hidden && button === menuButton;
  closeMenu();
  if (same) return;
  selected = up;
  menuButton = button;
  button.setAttribute('aria-expanded', 'true');
  $('maskedKey').textContent = up.api_key || t('noKey');
  $('toggleLabel').textContent = t(up.enabled ? 'disableStation' : 'enableStation');
  menu.hidden = false;
  const rect = button.getBoundingClientRect();
  menu.style.left = Math.max(8, rect.right - menu.offsetWidth) + 'px';
  menu.style.top = (rect.bottom + menu.offsetHeight + 10 < innerHeight ? rect.bottom + 5 : rect.top - menu.offsetHeight - 5) + 'px';
  menu.querySelector('button')?.focus({ preventScroll: true });
}

async function requestChange(path: string, method: string, body: object | undefined, message: () => string) {
  try {
    await api(path, method, body);
    toast(message());
    await refresh();
  } catch (err) { toast(errorText(err), false); }
}

async function testUpstream(up: Upstream, button: HTMLButtonElement) {
  if (testing.has(up.id)) return;
  testing.add(up.id);
  button.disabled = true;
  button.innerHTML = testContent(up.id);
  latency.delete(up.id);
  try {
    const result = await api<{ ok: boolean; name: string; detail: string; latency_ms: number }>(endpoint(up.id) + '/test', 'POST');
    if (result.ok) latency.set(up.id, result.latency_ms);
    toast(result.name + ' · ' + (result.ok ? t('testSuccess') : result.detail) + ' · ' + result.latency_ms + ' ms', result.ok);
  } catch (err) { toast(errorText(err), false); }
  finally {
    testing.delete(up.id);
    const index = cfg.upstreams.findIndex(item => item.id === up.id);
    const current = $('upstreams').querySelector<HTMLButtonElement>('tr[data-index="' + index + '"] .test');
    if (current) {
      current.disabled = false;
      current.innerHTML = testContent(up.id);
    }
    refresh();
  }
}

function setKeyVisibility(visible: boolean) {
  $('fKey').type = visible ? 'text' : 'password';
  setIcon('showKey', visible ? 'eye-off' : 'eye', t(visible ? 'hideKey' : 'showKey'));
}

function discardKeyRequest() {
  keyRequest = undefined;
  $('showKey').disabled = false;
}

function resetKeyField() {
  discardKeyRequest();
  revealedSavedKey = false;
  $('fKey').value = '';
  setKeyVisibility(false);
}

function showFormError(error: unknown) {
  $('formError').textContent = errorText(error);
  $('formError').hidden = false;
}

async function toggleKeyVisibility() {
  const input = $('fKey');
  if (input.type === 'text') {
    if (revealedSavedKey) input.value = '';
    revealedSavedKey = false;
    return setKeyVisibility(false);
  }
  if (input.value || !editingId) return setKeyVisibility(true);

  const request = api<{ api_key: string }>(endpoint(editingId) + '/key');
  keyRequest = request;
  $('showKey').disabled = true;
  $('formError').hidden = true;
  try {
    const { api_key } = await request;
    if (keyRequest !== request || !$('modal').open) return;
    input.value = api_key;
    revealedSavedKey = true;
    setKeyVisibility(true);
  } catch (err) {
    if (keyRequest === request && $('modal').open) showFormError(err);
  } finally {
    if (keyRequest === request) discardKeyRequest();
  }
}

function openModal(up?: Upstream) {
  editingId = up?.id;
  $('modalTitle').textContent = t(up ? 'editStation' : 'addStation');
  $('fName').value = up?.name || '';
  $('fBase').value = up?.base_url || '';
  resetKeyField();
  $('fKey').placeholder = up?.api_key || 'sk-...';
  $('keyHint').textContent = t(up ? 'keepKeyHint' : 'keyStorageHint');
  $('fTimeout').value = String(up?.timeout_ms || 600000);
  $('fEnabled').checked = up ? !!up.enabled : true;
  $('formError').hidden = true;
  $('modal').showModal();
}

async function saveUpstream(event: SubmitEvent) {
  event.preventDefault();
  discardKeyRequest();
  // Viewing a saved key should not overwrite a newer key when saving other fields.
  const apiKey = revealedSavedKey ? '' : $('fKey').value.trim();
  const body = {
    name: $('fName').value.trim(), base_url: $('fBase').value.trim(),
    timeout_ms: $('fTimeout').valueAsNumber, enabled: $('fEnabled').checked,
    ...(apiKey ? { api_key: apiKey } : {}),
  };
  $('btnSave').disabled = true;
  try {
    if (editingId) await api(endpoint(editingId), 'PUT', body);
    else await api('/api/upstreams', 'POST', body);
    if (editingId) latency.delete(editingId);
    $('search').value = '';
    $('modal').close();
    toast(t(editingId ? 'saved' : 'stationAdded'));
    await refresh();
    renderList();
  } catch (err) { showFormError(err); }
  finally { $('btnSave').disabled = false; }
}

export function initStations(reload: () => Promise<void>) {
  refresh = reload;
  onLocaleChange(() => {
    if ($('loading').hidden) renderList();
  });
  $('search').oninput = renderList;
  $('btnAdd').onclick = () => openModal();
  $('modal').onclose = () => {
    if (!$('modal').open) resetKeyField();
  };
  $('fKey').oninput = () => {
    revealedSavedKey = false;
    if (keyRequest) discardKeyRequest();
  };
  $('showKey').onclick = toggleKeyVisibility;
  $('form').onsubmit = saveUpstream;
  $('upstreams').onclick = async event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
    if (!button) return;
    const up = cfg.upstreams[Number(button.closest('tr')?.dataset.index)];
    if (!up) return;
    switch (button.dataset.action) {
      case 'menu': return showMenu(button, up);
      case 'detail':
        $('errorTitle').textContent = t('latestError', { name: up.name });
        $('errorMessage').textContent = up.last_error || '';
        return $('errorDetail').showModal();
      case 'test': return testUpstream(up, button);
      case 'activate':
        button.disabled = true;
        await requestChange(endpoint(up.id) + '/activate', 'POST', undefined, () => t('stationActivated', { name: up.name }));
        button.disabled = false;
    }
  };
  menu.onclick = event => {
    const item = (event.target as Element).closest<HTMLElement>('[data-item]');
    if (!item || !selected) return;
    closeMenu(true);
    const up = selected;
    switch (item.dataset.item) {
      case 'edit': return openModal(up);
      case 'enabled': return requestChange(endpoint(up.id), 'PUT', { enabled: !up.enabled },
        () => t(up.enabled ? 'stationWasDisabled' : 'stationWasEnabled', { name: up.name }));
      case 'delete':
        deletingId = up.id;
        $('removeDetail').textContent = t('deleteDetail', { name: up.name });
        $('confirmDelete').showModal();
    }
  };
  $('deleteButton').onclick = () => {
    if (!deletingId) return;
    $('confirmDelete').close();
    latency.delete(deletingId);
    requestChange(endpoint(deletingId), 'DELETE', undefined, () => t('stationDeleted'));
  };
  document.addEventListener('pointerdown', e => {
    if (e.target instanceof Node && !menu.contains(e.target) && !menuButton?.contains(e.target)) closeMenu();
  });
  document.addEventListener('focusin', e => {
    if (e.target instanceof Node && !menu.contains(e.target) && e.target !== menuButton) closeMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeMenu(true);
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey &&
        !$('stationTable').closest('[data-view]')?.hasAttribute('hidden') &&
        !document.querySelector('dialog[open]') && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      $('search').focus();
    }
  });
  window.addEventListener('scroll', () => closeMenu(), { passive: true });
  window.addEventListener('resize', () => closeMenu());
}
