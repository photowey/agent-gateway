import { prepareBody } from './request-body';

function buildTargetUrl(up, url) {
  const base = new URL(up.base_url);
  // The upstream base_url supplies any version prefix it needs.
  const suffix = url.pathname.replace(/^\/v1(?=\/|$)/, '') || '/';
  base.pathname = base.pathname.replace(/\/+$/, '') + suffix;
  if (url.search) base.search = base.search ? base.search + '&' + url.search.slice(1) : url.search;
  return base;
}

function makeProbe(model) {
  return {
    pathname: '/v1/responses',
    body: { model, input: 'ping', max_output_tokens: 16, stream: false },
  };
}

const codex = {
  id: 'codex',
  name: 'Codex',
  healthService: 'codex-gateway',
  matchesProxyPath: pathname => /^\/(v1\/|responses(?:\/|$))/.test(pathname),
  prepareBody,
  buildTargetUrl,
  makeProbe,
};

export default codex;
export { buildTargetUrl, prepareBody };
