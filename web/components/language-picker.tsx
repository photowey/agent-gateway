import { useSyncExternalStore } from 'react';
import { useDisclosure } from './disclosure';
import { getLocale, languages, onLocaleChange, setLocale, t, type Locale } from '../i18n';

export function useLocale() {
  return useSyncExternalStore(onLocaleChange, getLocale);
}

export function LanguagePicker() {
  const locale = useLocale();
  const active = languages[locale];
  const { ref, close, onKeyDown } = useDisclosure();

  return <details className="language-picker" ref={ref} onKeyDown={onKeyDown}>
    <summary aria-label={t('language') + ' · ' + active.name} title={t('language')}>
      <svg className="icon" aria-hidden="true"><use href="/assets/icons.svg#language" /></svg>
      <span className="language-current" lang={locale}>{active.label}</span>
    </summary>
    <div className="language-options" role="group" aria-label={t('language')}>
      {(Object.keys(languages) as Locale[]).map(value => <button key={value} type="button" lang={value}
        aria-pressed={locale === value} onClick={() => { setLocale(value); close(); }}>
        <span className="language-indicator" aria-hidden="true" />
        <svg className="language-flag" aria-hidden="true"><use href={'/assets/icons.svg#' + languages[value].icon} /></svg>
        {languages[value].name}
      </button>)}
    </div>
  </details>;
}
