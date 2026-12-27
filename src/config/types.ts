export type GatewaySettings = {
  mode: 'auto' | 'manual';
  auto_failover: boolean;
  inject_cache_key: boolean;
  inject_breakpoint: boolean;
  test_model: string;
  log_limit: number;
};

export type Upstream = {
  id: string;
  name: string;
  base_url: string;
  api_key?: string;
  enabled?: boolean;
  timeout_ms?: number;
  fail_count?: number;
  last_error?: string | null;
  last_error_at?: number | null;
  created_at?: number;
};

export type GatewayConfig = GatewaySettings & { active: string | null; upstreams: Upstream[] };
