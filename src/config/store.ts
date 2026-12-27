import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultConfig, DEFAULT_LOG_LIMIT, validLogLimit } from './defaults';
import type { GatewayConfig, Upstream } from './types';

function loadConfig(file: string): GatewayConfig {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        (data.upstreams !== undefined && (!Array.isArray(data.upstreams) ||
          data.upstreams.some(u => !u || typeof u.id !== 'string' || typeof u.base_url !== 'string')))) {
      throw new Error('配置结构不正确');
    }
    return { ...defaultConfig(), ...data, log_limit: validLogLimit(data.log_limit) ? data.log_limit : DEFAULT_LOG_LIMIT };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return defaultConfig();
    // JSON parse errors may contain secrets. Report only the file path and error type to the caller.
    throw new Error('[配置读取失败] 请检查文件内容和权限 ' + file + ' (' + (code || '格式错误') + ')');
  }
}

function writeConfig(file: string, config: GatewayConfig) {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const temp = target + '.' + randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, target);
  } catch (err) {
    try { fs.unlinkSync(temp); } catch {}
    throw err;
  }
}

function createConfigStore(file: string, log: (line: string) => void) {
  let current = loadConfig(file);
  let healthTimer: NodeJS.Timeout | null = null;

  // Publish new configuration after a successful write. Its object identity detects stale route switches.
  function save(next: GatewayConfig) {
    try {
      writeConfig(file, next);
    } catch (err) {
      log('[配置保存失败] ' + (err as NodeJS.ErrnoException).code);
      return false;
    }
    current = next;
    if (healthTimer) clearTimeout(healthTimer);
    healthTimer = null;
    return true;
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
    if (error) log('[失败] ' + up.name + ' ' + error + ' (连续失败 ' + up.fail_count + ' 次)');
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
