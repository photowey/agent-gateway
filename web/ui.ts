import { formatManagementError, isManagementError, type ManagementErrorCode } from '../src/i18n/management';
import { getLocale, onLocaleChange, t, type MessageKey } from './i18n';

type InputId = 'search' | 'inpTestModel' | 'inpLogLimit' | 'swFailover' | 'swCacheKey' | 'swBreakpoint' |
  'fName' | 'fBase' | 'fKey' | 'fTimeout' | 'fEnabled';
type DialogId = 'guide' | 'modal' | 'confirmDelete' | 'errorDetail';
type ButtonId = 'theme' | 'copyToml' | 'copyUrl' | 'guideButton' | 'refresh' | 'pauseLogs' | 'copyLogs' |
  'expandLogs' | 'emptyAction' | 'btnAdd' | 'showKey' | 'btnSave' | 'deleteButton';
type Control<Id> = Id extends InputId ? HTMLInputElement :
  Id extends DialogId ? HTMLDialogElement : Id extends ButtonId ? HTMLButtonElement :
  Id extends 'preferences' ? HTMLFieldSetElement : Id extends 'form' ? HTMLFormElement : HTMLElement;

export function $<Id extends string>(id: Id): Control<Id> {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing dashboard element: ' + id);
  return element as Control<Id>;
}

export const icon = (name: string) =>
  '<svg class="icon" aria-hidden="true"><use href="/assets/icons.svg#' + name + '"/></svg>';

export function esc(value: unknown) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export class RequestError extends Error {
  constructor(
    private readonly key: MessageKey,
    private readonly params?: Record<string, string | number>,
    private readonly management?: { code: ManagementErrorCode; field?: string },
    fallback?: string,
  ) {
    super(fallback);
  }

  get status() {
    return this.key === 'requestFailed' ? this.params?.status : undefined;
  }

  describe() {
    if (this.management) return formatManagementError(this.management.code, getLocale(), this.management.field);
    return this.message || t(this.key, this.params);
  }
}

export function errorText(error: unknown): string {
  if (error instanceof RequestError) return error.describe();
  return error instanceof Error ? error.message : t('networkError');
}

export async function api<T = unknown>(path: string, method = 'GET', body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new RequestError('networkError');
  }
  if (res.status === 401 && !path.startsWith('/api/auth/')) location.reload();
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    const error = data?.error;
    const management = isManagementError(error?.code) ? { code: error.code, field: error.field } : undefined;
    throw new RequestError('requestFailed', { status: res.status }, management, error?.message);
  }
  return data;
}

export function setIcon(id: ButtonId, name: string, label: string) {
  const button = $(id);
  button.innerHTML = icon(name);
  button.setAttribute('aria-label', label);
  button.title = label;
}

let toastTimer: number;
export function toast(message: string, ok = true) {
  const t = $('toast');
  window.clearTimeout(toastTimer);
  t.hidden = false;
  t.innerHTML = icon(ok ? 'circle-check' : 'alert-circle') + '<span>' + esc(message) + '</span>';
  t.classList.toggle('error', !ok);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, 3000);
}

export async function copyText(text: string, button: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    if (button === $('copyToml')) {
      setIcon('copyToml', 'check', t('copied'));
      setTimeout(() => setIcon('copyToml', 'copy', t('copyConfig')), 1800);
    } else toast(t('clipboardSuccess'));
  } catch {
    const range = document.createRange();
    range.selectNodeContents(button === $('copyToml') ? $('toml') : button === $('copyUrl') ? $('gatewayUrl') : $('log'));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (!$('guide').open) toast(t('clipboardManual'), false);
  }
}

export function initToolbar() {
  const root = document.documentElement;
  function updateTheme() {
    const dark = root.dataset.theme === 'dark';
    setIcon('theme', dark ? 'sun' : 'moon', dark ? t('lightTheme') : t('darkTheme'));
  }
  updateTheme();
  onLocaleChange(updateTheme);
  $('theme').onclick = () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('gateway-theme', root.dataset.theme); } catch {}
    updateTheme();
  };

  $('gatewayUrl').textContent = location.origin + '/v1';
  $('toml').textContent = 'base_url = "' + $('gatewayUrl').textContent + '"';
  $('copyUrl').onclick = () => copyText($('gatewayUrl').textContent || '', $('copyUrl'));
  $('copyToml').onclick = () => copyText($('toml').textContent || '', $('copyToml'));
  $('guideButton').onclick = () => $('guide').showModal();
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
    button.onclick = () => button.closest('dialog')?.close();
  }
}
