const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'trailers', 'transfer-encoding', 'upgrade',
]);

function stripHeaders(headers) {
  const extra = (headers.connection || '').toLowerCase().split(',').map(name => name.trim());
  const result = Object.create(null);
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(name) && !extra.includes(name)) result[name] = value;
  }
  return result;
}

export { stripHeaders };
