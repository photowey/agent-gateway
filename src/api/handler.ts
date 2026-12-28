import type { AgentNavigation } from '../agents';
import type { ManagementErrorCode } from '../i18n/management';
import { DEFAULT_TEST_MODEL, validLogLimit } from '../config/defaults';
import { sendManagementError, sendJson } from '../http/messages';
import { publicConfig, editUpstream, removeUpstream } from './upstreams';
import { probeUpstream } from './probe';
import { summarizeRequests } from './stats';
import type { GatewaySettings } from '../config/types';

function parseSettings(body): { changes: Partial<GatewaySettings> } | { error: ManagementErrorCode; field?: string } {
  const changes: Partial<GatewaySettings> = {};
  if (body.mode !== undefined) {
    if (!['auto', 'manual'].includes(body.mode)) return { error: 'invalidMode' };
    changes.mode = body.mode;
  }
  for (const key of ['auto_failover', 'inject_cache_key', 'inject_breakpoint']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return { error: 'expectedBoolean', field: key };
    changes[key] = body[key];
  }
  if (body.test_model !== undefined) {
    if (typeof body.test_model !== 'string') return { error: 'invalidTestModel' };
    changes.test_model = body.test_model.trim() || DEFAULT_TEST_MODEL;
  }
  if (body.log_limit !== undefined) {
    if (!validLogLimit(body.log_limit)) return { error: 'invalidLogLimit' };
    changes.log_limit = body.log_limit;
  }
  return { changes };
}

function createApiHandler({ store, client, logger, agent, makeProbe }) {
  const agentNavigation: AgentNavigation = {
    current: agent.id,
    agents: [{ id: agent.id, name: agent.name, dashboard: '/' }],
  };

  function commit(res, changes, message, result = {}) {
    if (!store.save({ ...store.current, ...changes })) return sendManagementError(res, 500, 'configSaveFailed');
    logger.log(message);
    sendJson(res, 200, { ok: true, ...result });
  }

  function saveUpstream(res, body, previous?) {
    const { error, changes, upstream } = editUpstream(store.current, body, previous);
    if (error) return sendManagementError(res, 400, error, error === 'expectedBoolean' ? 'enabled' : undefined);
    commit(res, changes, (previous ? '[Upstream edited] ' : '[Upstream added] ') + upstream.name, { upstream });
  }

  async function testUpstream(up, res) {
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableFinished) controller.abort(); });
    const model = store.current.test_model || DEFAULT_TEST_MODEL;
    const result = await probeUpstream(client, up, makeProbe(model), controller.signal, logger.log);
    if (!result) return;
    store.recordHealth(up, result.ok ? null : result.detail);
    sendJson(res, 200, result);
  }

  return function handleApi(req, res, url, raw) {
    const { method } = req;
    const { pathname } = url;
    const config = store.current;
    if (method === 'GET' && pathname === '/api/agents') return sendJson(res, 200, agentNavigation);
    if (method === 'GET' && pathname === '/api/config') return sendJson(res, 200, publicConfig(config));
    if (method === 'GET' && pathname === '/api/logs') {
      return sendJson(res, 200, logger.recent(Number(url.searchParams.get('n'))));
    }
    if (method === 'GET' && pathname === '/api/stats') {
      const range = url.searchParams.get('range') === '1h' ? '1h' : '24h';
      return sendJson(res, 200, summarizeRequests(logger.recent(config.log_limit), range));
    }

    let body = {};
    if (raw.length) {
      try { body = JSON.parse(raw); } catch { return sendManagementError(res, 400, 'invalidJson'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return sendManagementError(res, 400, 'expectedJsonObject');
    }
    if (method === 'POST' && pathname === '/api/settings') {
      const result = parseSettings(body);
      if ('error' in result) return sendManagementError(res, 400, result.error, result.field);
      return commit(res, result.changes, '[Settings updated]');
    }
    if (method === 'POST' && pathname === '/api/upstreams') return saveUpstream(res, body);

    const seg = pathname.split('/').filter(Boolean);
    if (seg[1] === 'upstreams' && (seg.length === 3 || seg.length === 4)) {
      const up = config.upstreams.find(item => item.id === seg[2]);
      if (!up) return sendManagementError(res, 404, 'missingUpstream');
      const action = seg[3];
      if (method === 'GET' && action === 'key') return sendJson(res, 200, { api_key: up.api_key ?? '' });
      if (method === 'POST' && action === 'activate') {
        if (!up.enabled) return sendManagementError(res, 400, 'upstreamDisabled');
        return commit(res, { active: up.id }, '[Manual switch] ' + up.name, { active: up.id, name: up.name });
      }
      if (method === 'POST' && action === 'test') return testUpstream(up, res);
      if (method === 'PUT' && !action) return saveUpstream(res, body, up);
      if (method === 'DELETE' && !action) {
        return commit(res, removeUpstream(config, up), '[Upstream deleted] ' + up.name);
      }
    }
    sendManagementError(res, 404, 'unknownApi');
  };
}

export { createApiHandler };
