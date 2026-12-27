import { messages } from './messages';

export type Locale = 'zh-CN' | 'en';
export type MessageKey = keyof typeof messages;
const storageKey = 'gateway-language';
const localeEvent = 'gateway-language-change';

export const languages = {
  'zh-CN': { name: '简体中文', label: '中文', icon: 'flag-cn' },
  en: { name: 'English', label: 'English', icon: 'flag-us' },
} as const;

export function getLocale(): Locale {
  return document.documentElement.lang === 'en' ? 'en' : 'zh-CN';
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template = messages[key][getLocale() === 'en' ? 1 : 0];
  return params ? template.replace(/\{(\w+)\}/g, (match, name) => String(params[name] ?? match)) : template;
}

function applyStaticMessages() {
  const attributes = {
    'data-i18n': 'textContent',
    'data-i18n-label': 'aria-label',
    'data-i18n-title': 'title',
    'data-i18n-placeholder': 'placeholder',
    'data-i18n-content': 'content',
  } as const;
  for (const [source, target] of Object.entries(attributes)) {
    for (const element of document.querySelectorAll('[' + source + ']')) {
      const key = element.getAttribute(source) as MessageKey;
      if (target === 'textContent') element.textContent = t(key);
      else element.setAttribute(target, t(key));
    }
  }
}

function applyLocale(locale: Locale) {
  document.documentElement.lang = locale;
  applyStaticMessages();
  document.dispatchEvent(new Event(localeEvent));
}

export function initLocale() {
  let stored: string | null = null;
  try { stored = localStorage.getItem(storageKey); } catch {}
  applyLocale(stored === 'en' ? 'en' : 'zh-CN');
}

export function setLocale(locale: Locale) {
  if (getLocale() === locale) return;
  try { localStorage.setItem(storageKey, locale); } catch {}
  applyLocale(locale);
}

export function onLocaleChange(listener: () => void) {
  document.addEventListener(localeEvent, listener);
  return () => document.removeEventListener(localeEvent, listener);
}
