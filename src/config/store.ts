import type { GatewayDatabase } from './database';
import type { GatewayConfig, Upstream } from './types';

function createConfigStore(database: GatewayDatabase, log: (line: string) => void) {
  let { config: current, version } = database.readSnapshot();
  let healthTimer: NodeJS.Timeout | null = null;

  // Publish new configuration after a successful write. Its object identity detects stale route switches.
  function save(next: GatewayConfig) {
    let saved: boolean;
    try {
      saved = database.saveConfig(next, current, version);
      if (saved) current = next;
      else {
        ({ config: current, version } = database.readSnapshot());
        log('[Save failed] Configuration changed in another connection. Try again.');
      }
    } catch (err) {
      log('[Save failed] ' + ((err as NodeJS.ErrnoException).code || 'SQLITE_WRITE_FAILED'));
      return false;
    }
    if (healthTimer) clearTimeout(healthTimer);
    healthTimer = null;
    return saved;
  }

  function flush() {
    if (!healthTimer) return;
    clearTimeout(healthTimer);
    healthTimer = null;
    save(current);
  }

  // Health updates preserve the routing snapshot and batch changes for one second.
  function recordHealth(up: Upstream, error: string | null = null) {
    if (!current.upstreams.includes(up)) return;
    if (!error && !up.fail_count && !up.last_error && !up.last_error_at) return;
    up.fail_count = error ? (up.fail_count || 0) + 1 : 0;
    up.last_error = error;
    up.last_error_at = error ? Date.now() : null;
    if (error) log('[Failure] ' + up.name + ' ' + error + ' (consecutive failures: ' + up.fail_count + ')');
    if (!healthTimer) healthTimer = setTimeout(flush, 1000).unref();
  }

  return {
    get current() { return current; },
    save,
    recordHealth,
    flush,
  };
}

export { createConfigStore };
