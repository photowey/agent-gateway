function candidatesFor(route) {
  const enabled = route.upstreams.filter(up => up.enabled);
  const active = enabled.find(up => up.id === route.active);
  if (route.mode === 'manual') return active ? [active] : [];
  const ordered = active ? [active, ...enabled.filter(up => up !== active)] : enabled;
  return route.auto_failover ? ordered : ordered.slice(0, 1);
}

// A concurrent request may already have switched upstreams. Skip retries only when the user revoked the route.
function canRetry(config, up) {
  return config.mode === 'auto' && config.auto_failover && config.upstreams.includes(up);
}

export { candidatesFor, canRetry };
