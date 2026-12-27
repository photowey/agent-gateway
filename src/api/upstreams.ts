import type { ManagementErrorCode } from '../i18n/management';
import crypto from 'node:crypto';
import { DEFAULT_TIMEOUT } from '../config/defaults';

function publicUpstream(up) {
  const key = up.api_key || '';
  const masked = !key ? '' : key.length <= 8 ? '****' : key.slice(0, 4) + '****' + key.slice(-4);
  return { ...up, api_key: masked };
}

function validateUpstream(up): ManagementErrorCode | undefined {
  if (typeof up.name !== 'string' || !up.name.trim()) return 'missingUpstreamName';
  if (typeof up.base_url !== 'string') return 'missingBaseUrl';
  let url;
  try { url = new URL(up.base_url); } catch { return 'invalidBaseUrl'; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    return 'unsafeBaseUrl';
  }
  if (typeof up.api_key !== 'string' || /[^\x20-\x7e]/.test(up.api_key)) return 'invalidApiKey';
  if (typeof up.enabled !== 'boolean') return 'expectedBoolean';
  if (!Number.isInteger(up.timeout_ms) || up.timeout_ms < 1 || up.timeout_ms > 2147483647) {
    return 'invalidTimeout';
  }
  up.name = up.name.trim();
  up.base_url = up.base_url.trim();
}

function publicConfig(config) {
  const { active, mode, auto_failover, inject_cache_key, inject_breakpoint, test_model, log_limit } = config;
  return {
    active, mode, auto_failover, inject_cache_key, inject_breakpoint, test_model, log_limit,
    upstreams: config.upstreams.map(publicUpstream),
  };
}

function replacementActive(config, upstreams) {
  if (config.mode === 'manual') return null;
  return upstreams.find(item => item.enabled)?.id || null;
}

function removeUpstream(config, up) {
  const upstreams = config.upstreams.filter(item => item !== up);
  const active = config.active === up.id ? replacementActive(config, upstreams) : config.active;
  return { upstreams, active };
}

function editUpstream(config, body, previous) {
  const up = {
    id: 'u' + crypto.randomUUID(), api_key: '', enabled: true, timeout_ms: DEFAULT_TIMEOUT,
    fail_count: 0, last_error: null, last_error_at: null, created_at: Date.now(),
    ...previous,
  };
  for (const key of ['name', 'base_url', 'api_key', 'enabled', 'timeout_ms']) {
    if (body[key] !== undefined) up[key] = body[key];
  }
  const error = validateUpstream(up);
  if (error) return { error };
  if (previous && (up.base_url !== previous.base_url || up.api_key !== previous.api_key)) {
    Object.assign(up, { fail_count: 0, last_error: null, last_error_at: null });
  }
  const upstreams = previous
    ? config.upstreams.map(item => item === previous ? up : item)
    : [...config.upstreams, up];
  let active = config.active;
  if (!active && up.enabled && (config.mode === 'auto' || !config.upstreams.length)) active = up.id;
  if (active === up.id && !up.enabled) active = replacementActive(config, upstreams);
  return { changes: { upstreams, active }, upstream: publicUpstream(up) };
}

export { publicConfig, editUpstream, removeUpstream };
