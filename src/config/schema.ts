export const SCHEMA_VERSION = 1;

export const schema = `
CREATE TABLE upstreams (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  base_url TEXT NOT NULL CHECK (length(trim(base_url)) > 0),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  timeout_ms INTEGER NOT NULL DEFAULT 600000 CHECK (timeout_ms BETWEEN 1 AND 2147483647),
  sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order >= 0),
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  last_error TEXT,
  last_error_at_ms INTEGER CHECK (last_error_at_ms >= 0),
  created_at_ms INTEGER CHECK (created_at_ms >= 0)
) STRICT;

CREATE TABLE upstream_api_keys (
  upstream_id TEXT PRIMARY KEY NOT NULL REFERENCES upstreams(id) ON DELETE CASCADE,
  encryption_key_id TEXT NOT NULL CHECK (length(trim(encryption_key_id)) > 0),
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) > 0),
  nonce BLOB NOT NULL CHECK (length(nonce) = 12),
  auth_tag BLOB NOT NULL CHECK (length(auth_tag) = 16)
) STRICT;

CREATE TABLE gateway_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_upstream_id TEXT REFERENCES upstreams(id) ON DELETE SET NULL,
  mode TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'manual')),
  auto_failover INTEGER NOT NULL DEFAULT 1 CHECK (auto_failover IN (0, 1)),
  inject_cache_key INTEGER NOT NULL DEFAULT 1 CHECK (inject_cache_key IN (0, 1)),
  inject_breakpoint INTEGER NOT NULL DEFAULT 0 CHECK (inject_breakpoint IN (0, 1)),
  test_model TEXT NOT NULL DEFAULT 'gpt-4o-mini' CHECK (length(trim(test_model)) > 0),
  log_limit INTEGER NOT NULL DEFAULT 1000 CHECK (log_limit BETWEEN 1 AND 5000)
) STRICT;

CREATE TABLE web_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  username TEXT NOT NULL DEFAULT 'admin' CHECK (username = 'admin'),
  salt_hex TEXT NOT NULL CHECK (length(salt_hex) = 32 AND salt_hex NOT GLOB '*[^0-9a-f]*'),
  password_hash_hex TEXT NOT NULL CHECK (
    length(password_hash_hex) = 128 AND password_hash_hex NOT GLOB '*[^0-9a-f]*'
  ),
  uses_default_password INTEGER NOT NULL CHECK (uses_default_password IN (0, 1))
) STRICT;

PRAGMA user_version = ${SCHEMA_VERSION};
`;
