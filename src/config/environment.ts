import os from 'node:os';
import path from 'node:path';

// All entry points share the runtime, database, and legacy import paths.
function resolveEnvironment(env = process.env, home = os.homedir(), paths = path) {
  function absolute(value) {
    if (value === '~') return home;
    if (/^~[\\/]/.test(value)) return paths.resolve(home, value.slice(2));
    return paths.resolve(value);
  }
  const AGENT_GATEWAY_HOME = absolute(env.AGENT_GATEWAY_HOME || paths.join(home, '.agent-gateway'));
  const AGENT_GATEWAY_CODEX_HOME = absolute(env.AGENT_GATEWAY_CODEX_HOME ||
    paths.join(AGENT_GATEWAY_HOME, 'codex'));
  const AGENT_GATEWAY_CODEX_CONFIG = absolute(env.AGENT_GATEWAY_CODEX_CONFIG ||
    paths.join(AGENT_GATEWAY_CODEX_HOME, 'config.json'));
  const AGENT_GATEWAY_CODEX_DB = absolute(env.AGENT_GATEWAY_CODEX_DB ||
    paths.join(AGENT_GATEWAY_CODEX_HOME, 'app.db'));
  const AGENT_GATEWAY_CODEX_PORT = env.AGENT_GATEWAY_CODEX_PORT || '8899';
  if (!/^\d+$/.test(AGENT_GATEWAY_CODEX_PORT) || Number(AGENT_GATEWAY_CODEX_PORT) > 65535) {
    throw new Error('AGENT_GATEWAY_CODEX_PORT must be an integer between 0 and 65535');
  }
  return {
    AGENT_GATEWAY_HOME, AGENT_GATEWAY_CODEX_HOME, AGENT_GATEWAY_CODEX_CONFIG,
    AGENT_GATEWAY_CODEX_DB, AGENT_GATEWAY_CODEX_PORT,
  };
}

// Hooks and Windows scheduled tasks pass their saved install paths and port as separate arguments.
function launchEnvironment(args) {
  const overrides = {};
  for (const arg of args) {
    const match = /^(AGENT_GATEWAY_[A-Z_]+)=(.*)$/.exec(arg);
    if (match) overrides[match[1]] = match[2];
  }
  return resolveEnvironment({ ...process.env, ...overrides });
}

export { resolveEnvironment, launchEnvironment };
