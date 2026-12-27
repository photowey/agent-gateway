import { useEffect, useState } from 'react';
import type { AgentNavigation } from '../../src/agents';
import { t } from '../i18n';
import { api } from '../ui';
import { useDisclosure } from './disclosure';
import { useLocale } from './language-picker';

function icon(name: string) {
  return <svg className="icon" aria-hidden="true"><use href={'/assets/icons.svg#' + name} /></svg>;
}

export function AgentPicker() {
  useLocale();
  const { ref, close, onKeyDown } = useDisclosure();
  const [navigation, setNavigation] = useState<AgentNavigation | 'loading' | 'error'>('loading');

  function load() {
    setNavigation('loading');
    api<AgentNavigation>('/api/agents').then(setNavigation).catch(() => setNavigation('error'));
  }

  useEffect(load, []);

  if (navigation === 'loading') return <div className="agent-loading" role="status">{t('loadingAgents')}</div>;

  const current = navigation === 'error' ? undefined : navigation.agents.find(agent => agent.id === navigation.current);
  if (navigation === 'error' || !current) {
    return <button className="agent-retry" onClick={load}>{icon('refresh')}{t('retryAgents')}</button>;
  }

  return <details ref={ref} className="agent-picker" onKeyDown={onKeyDown}>
    <summary aria-label={t('selectAgent', { name: current.name })}>
      <span className="agent-icon">{icon('terminal-2')}</span>
      <span className="agent-text"><span className="agent-caption">Agent</span><strong>{current.name}</strong></span>
      {icon('chevron-down')}
    </summary>
    <div className="agent-options" role="group" aria-label={t('availableAgents')}>
      {navigation.agents.map(agent => <a key={agent.id} href={agent.dashboard}
        aria-current={agent.id === current.id ? 'page' : undefined}
        onClick={event => {
          if (agent.id !== current.id) return;
          event.preventDefault();
          close();
        }}>
        {icon('terminal-2')}
        <span>{agent.name}</span>
        {agent.id === current.id && icon('check')}
      </a>)}
    </div>
  </details>;
}
