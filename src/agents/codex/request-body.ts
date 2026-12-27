import crypto from 'node:crypto';

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function stableCacheKey(body) {
  let text = typeof body.model === 'string' ? body.model : '';
  if (typeof body.instructions === 'string') text += body.instructions;
  for (const item of Array.isArray(body.input) ? body.input : []) {
    if (item?.role !== 'system') continue;
    if (typeof item.content === 'string') text += item.content;
    if (!Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (part?.type === 'input_text' && typeof part.text === 'string') text += part.text;
    }
  }
  return 'gw-' + sha256(text).slice(0, 32);
}

function injectBreakpoint(input) {
  if (!Array.isArray(input)) return false;
  const isText = part => part?.type === 'input_text' && typeof part.text === 'string';
  const user = input.find(item => item?.role === 'user' && Array.isArray(item.content) && item.content.some(isText));
  const parts = user ? user.content : input;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (isText(parts[i]) && parts[i].prompt_cache_breakpoint === undefined) {
      parts[i].prompt_cache_breakpoint = { mode: 'explicit' };
      return true;
    }
  }
  return false;
}

// Enhance Codex Responses requests. Keep the original bytes for compatibility retries.
function prepareBody(req, url, original, config) {
  const info = { raw: original, original, summary: 'bytes=' + original.length };
  if (req.method !== 'POST' || !/^\/(?:v1\/)?responses\/?$/.test(url.pathname) ||
      !original.length || req.headers['content-encoding']) return info;
  let body;
  try { body = JSON.parse(original); } catch { return info; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return info;

  const model = typeof body.model === 'string' ? body.model : '';
  const addKey = config.inject_cache_key && body.prompt_cache_key === undefined;
  if (addKey) body.prompt_cache_key = stableCacheKey(body);
  const addBreakpoint = config.inject_breakpoint && model.includes('5.6') &&
    !original.includes('"prompt_cache_breakpoint"') && injectBreakpoint(body.input);
  if (addKey || addBreakpoint) info.raw = Buffer.from(JSON.stringify(body));
  const key = typeof body.prompt_cache_key === 'string' ? sha256(body.prompt_cache_key).slice(0, 10) : '-';
  info.summary += ' model=' + (model.slice(0, 100) || '-') + ' msgs=' +
    (Array.isArray(body.input) ? body.input.length : 0) + ' key_hash=' + key + (addBreakpoint ? ' breakpoint=1' : '');
  return info;
}

export { prepareBody };
