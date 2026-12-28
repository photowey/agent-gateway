import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTargetUrl, prepareBody } from '../src/agents/codex';
import { candidatesFor, canRetry } from '../src/proxy/routing';

test('Candidate order is stable and in-flight requests honor routing changes before retrying', () => {
  const a = { id: 'a', enabled: true };
  const b = { id: 'b', enabled: false };
  const c = { id: 'c', enabled: true };
  const route = { mode: 'auto', active: 'c', auto_failover: true, upstreams: [a, b, c] };
  assert.deepEqual(candidatesFor(route), [c, a]);
  assert.deepEqual(route.upstreams, [a, b, c]);
  assert.deepEqual(candidatesFor({ ...route, auto_failover: false }), [c]);
  assert.deepEqual(candidatesFor({ ...route, mode: 'manual', active: 'b' }), []);
  assert.equal(canRetry(route, a), true);
  assert.equal(canRetry({ ...route, mode: 'manual' }, a), false);
  assert.equal(canRetry({ ...route, upstreams: [{ ...a }, c] }, a), false);
});

test('The upstream path prefix and query parameters are appended once', () => {
  const up = { base_url: 'https://example.test/gateway/v1/?region=east' };
  const url = new URL('http://127.0.0.1/v1/responses?x=a%2Fb&x=1');
  assert.equal(buildTargetUrl(up, url).href, 'https://example.test/gateway/v1/responses?region=east&x=a%2Fb&x=1');
});

test('The cache key survives input changes and changes with system instructions', () => {
  const req = { method: 'POST', headers: {} };
  const url = new URL('http://127.0.0.1/v1/responses');
  const key = (instructions, input) => {
    const raw = Buffer.from(JSON.stringify({ model: 'test', instructions, input }));
    const prepared = prepareBody(req, url, raw, { inject_cache_key: true });
    assert.equal(prepared.original, raw);
    return JSON.parse(prepared.raw).prompt_cache_key;
  };
  assert.equal(key('A', 'hello'), key('A', 'world'));
  assert.notEqual(key('A', 'hello'), key('B', 'hello'));
});
