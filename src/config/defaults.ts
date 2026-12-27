import type { GatewayConfig } from './types';

const DEFAULT_TIMEOUT = 600000;
const DEFAULT_TEST_MODEL = 'gpt-4o-mini';
const DEFAULT_LOG_LIMIT = 1000;
const MAX_LOG_LIMIT = 5000;

function validLogLimit(limit: unknown): limit is number {
  return typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= MAX_LOG_LIMIT;
}

function defaultConfig(): GatewayConfig {
  return {
    active: null,
    mode: 'auto',
    auto_failover: true,
    inject_cache_key: true,
    inject_breakpoint: false,
    test_model: DEFAULT_TEST_MODEL,
    log_limit: DEFAULT_LOG_LIMIT,
    upstreams: [],
  };
}

export { DEFAULT_TIMEOUT, DEFAULT_TEST_MODEL, DEFAULT_LOG_LIMIT, MAX_LOG_LIMIT, defaultConfig, validLogLimit };
