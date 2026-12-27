import { onLocaleChange, t, type MessageKey } from './i18n';
import { $ } from './ui';

const pages = {
  overview: 'overview',
  upstreams: 'stations',
  settings: 'gatewaySettings',
  logs: 'requestLogs',
} as const satisfies Record<string, MessageKey>;

type Page = keyof typeof pages;

export function initWorkspace(onNavigate: () => void) {
  const sidebar = document.getElementById('workspaceNav');
  if (!sidebar) return;
  const toggle = $('navToggle');
  const main = $('main');
  const views = document.querySelectorAll<HTMLElement>('[data-view]');
  const links = sidebar.querySelectorAll<HTMLAnchorElement>('[data-page]');
  let current: Page = 'overview';

  function updateTitle() {
    const label = t(pages[current]);
    $('pageTitle').textContent = label;
    $('breadcrumbPage').textContent = label;
  }

  const setSidebar = (open: boolean) => {
    sidebar.toggleAttribute('data-open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };

  function showPage(focus = false) {
    const route = location.hash.slice(2);
    current = location.hash.startsWith('#/') && Object.hasOwn(pages, route) ? route as Page : 'overview';
    for (const view of views) view.hidden = view.dataset.view !== current;
    for (const link of links) {
      if (link.dataset.page === current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    updateTitle();
    setSidebar(false);
    if (focus) {
      main.focus();
      onNavigate();
    }
  }

  toggle.onclick = () => setSidebar(!sidebar.hasAttribute('data-open'));
  sidebar.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && sidebar.hasAttribute('data-open')) {
      setSidebar(false);
      toggle.focus();
    }
  });
  for (const link of links) {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (link.hash === location.hash) {
        event.preventDefault();
        setSidebar(false);
        main.focus();
      }
    });
  }
  document.querySelector('.skip')?.addEventListener('click', event => {
    event.preventDefault();
    main.focus();
  });
  window.addEventListener('hashchange', () => showPage(true));
  onLocaleChange(updateTitle);
  showPage();
}
