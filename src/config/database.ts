import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createKeyStorage, StorageError, type EncryptedKey } from './key-storage';
import { loadMasterKey, masterKeyDatabasePath } from './master-key';
import { readLegacyConfig, readLegacyCredentials, type WebCredentials } from './legacy';
import { DEFAULT_TIMEOUT } from './defaults';
import { schema, SCHEMA_VERSION } from './schema';
import type { GatewayConfig, Upstream } from './types';

type UpstreamRow = Omit<Upstream, 'enabled' | 'last_error_at' | 'created_at'> & Partial<EncryptedKey> & {
  enabled: number;
  last_error_at_ms: number | null;
  created_at_ms: number | null;
};

type SettingsRow = Pick<GatewayConfig, 'mode' | 'test_model' | 'log_limit'> & {
  active_upstream_id: string | null;
  auto_failover: number;
  inject_cache_key: number;
  inject_breakpoint: number;
};

type DatabaseOptions = { dbPath: string; configPath: string; authPath: string };

function transaction<T>(database: DatabaseSync, action: () => T, begin = 'BEGIN IMMEDIATE') {
  database.exec(begin);
  try {
    const result = action();
    database.exec('COMMIT');
    return result;
  } catch (err) {
    try { database.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

function codedError(err: unknown) {
  const code = (err as NodeJS.ErrnoException)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : 'INVALID_DATA';
}

function connect({ dbPath, configPath, authPath }: DatabaseOptions) {
  const sqliteFiles = [dbPath, masterKeyDatabasePath(dbPath)].map(file => path.resolve(file));
  if ([configPath, authPath].some(file => sqliteFiles.includes(path.resolve(file)))) {
    throw new StorageError('The SQLite database must use a different path from the legacy JSON file');
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  try { fs.closeSync(fs.openSync(dbPath, 'wx', 0o600)); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 1000');
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

function userVersion(db: DatabaseSync) {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version);
}

function validateUninitializedSchema(db: DatabaseSync, dbPath: string) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' LIMIT 1").get()) {
    throw new StorageError('Database contains unrecognized tables: ' + dbPath);
  }
}

function readMasterKey(db: DatabaseSync, dbPath: string) {
  const version = userVersion(db);
  if (version === 0) validateUninitializedSchema(db, dbPath);
  else if (version !== SCHEMA_VERSION) throw new StorageError('Unsupported gateway database version ' + dbPath);
  const hasUpstreamKeys = version === SCHEMA_VERSION && !!db.prepare('SELECT 1 FROM upstream_api_keys LIMIT 1').get();
  return loadMasterKey(masterKeyDatabasePath(dbPath), !hasUpstreamKeys);
}

export function provisionGatewayMasterKey(options: DatabaseOptions) {
  const db = connect(options);
  try {
    transaction(db, () => readMasterKey(db, options.dbPath));
  } finally { db.close(); }
}

export function openGatewayDatabase(options: DatabaseOptions & { requireLegacyImport?: boolean }) {
  const { dbPath, configPath, authPath, requireLegacyImport } = options;
  let connection: DatabaseSync | undefined;

  try {
    const db = connection = connect(options);
    const dataVersion = () => Number(db.prepare('PRAGMA data_version').get()?.data_version);
    let keyStorage: ReturnType<typeof createKeyStorage>;

    function writeConfig(next: GatewayConfig, previous?: GatewayConfig) {
      const previousOrder = previous?.upstreams ?? [];
      const currentKeys = new Map(previousOrder.map(up => [up.id, up.api_key || '']));
      const nextIds = new Set(next.upstreams.map(up => up.id));
      const remove = db.prepare('DELETE FROM upstreams WHERE id = ?');
      for (const up of previousOrder) if (!nextIds.has(up.id)) remove.run(up.id);

      // Move old positions out of the way before an update that changes the order.
      if (previousOrder.some((up, index) => up.id !== next.upstreams[index]?.id)) {
        const highest = Number(db.prepare('SELECT MAX(sort_order) AS highest FROM upstreams').get()?.highest ?? -1);
        db.prepare('UPDATE upstreams SET sort_order = sort_order + ?').run(Math.max(highest + 1, next.upstreams.length));
      }

      const saveUpstream = db.prepare(
        'INSERT INTO upstreams (id, name, base_url, enabled, timeout_ms, sort_order, fail_count, last_error, last_error_at_ms, created_at_ms) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, base_url=excluded.base_url, ' +
        'enabled=excluded.enabled, timeout_ms=excluded.timeout_ms, sort_order=excluded.sort_order, fail_count=excluded.fail_count, ' +
        'last_error=excluded.last_error, last_error_at_ms=excluded.last_error_at_ms, created_at_ms=excluded.created_at_ms',
      );
      const saveKey = db.prepare(
        'INSERT INTO upstream_api_keys VALUES (?, ?, ?, ?, ?) ON CONFLICT(upstream_id) DO UPDATE SET ' +
        'encryption_key_id=excluded.encryption_key_id, ciphertext=excluded.ciphertext, nonce=excluded.nonce, auth_tag=excluded.auth_tag',
      );
      const removeKey = db.prepare('DELETE FROM upstream_api_keys WHERE upstream_id = ?');
      for (const [position, up] of next.upstreams.entries()) {
        const key = up.api_key || '';
        const lastError = key && up.last_error ? up.last_error.replaceAll(key, '[redacted]') : up.last_error;
        saveUpstream.run(up.id, up.name ?? up.id, up.base_url, Number(!!up.enabled), up.timeout_ms ?? DEFAULT_TIMEOUT,
          position, up.fail_count ?? 0, lastError ?? null, up.last_error_at ?? null, up.created_at ?? null);
        if (key === (currentKeys.get(up.id) ?? '')) continue;
        if (!key) removeKey.run(up.id);
        else {
          const record = keyStorage.encrypt(up.id, key);
          saveKey.run(up.id, record.encryption_key_id, record.ciphertext, record.nonce, record.auth_tag);
        }
      }

      db.prepare(
        'INSERT INTO gateway_settings VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ' +
        'active_upstream_id=excluded.active_upstream_id, mode=excluded.mode, auto_failover=excluded.auto_failover, ' +
        'inject_cache_key=excluded.inject_cache_key, inject_breakpoint=excluded.inject_breakpoint, ' +
        'test_model=excluded.test_model, log_limit=excluded.log_limit',
      ).run(next.active, next.mode, Number(next.auto_failover), Number(next.inject_cache_key),
        Number(next.inject_breakpoint), next.test_model, next.log_limit);
    }

    transaction(db, () => {
      // Another process may have imported the files while this one waited for the write lock.
      if (userVersion(db) !== 0) {
        if (requireLegacyImport) {
          throw new StorageError('Database at ' + dbPath + ' is already initialized. Set AGENT_GATEWAY_CODEX_DB to a new path to import there.');
        }
        keyStorage = createKeyStorage(readMasterKey(db, dbPath));
        return;
      }
      const config = readLegacyConfig(configPath, requireLegacyImport);
      const credentials = readLegacyCredentials(authPath);
      keyStorage = createKeyStorage(readMasterKey(db, dbPath));
      db.exec(schema);
      writeConfig(config);
      db.prepare('INSERT INTO web_credentials VALUES (1, ?, ?, ?, ?)')
        .run(credentials.username, credentials.salt, credentials.hash, Number(credentials.usesDefaultPassword));
    });

    function readSnapshot() {
      return transaction(db, () => {
        const version = dataVersion();
        const settings = db.prepare('SELECT * FROM gateway_settings WHERE id = 1').get() as SettingsRow | undefined;
        if (!settings) throw new StorageError('SQLite database is missing gateway settings: ' + dbPath);
        const rows = db.prepare(
          'SELECT u.*, k.encryption_key_id, k.ciphertext, k.nonce, k.auth_tag ' +
          'FROM upstreams u LEFT JOIN upstream_api_keys k ON k.upstream_id = u.id ORDER BY u.sort_order',
        ).all() as UpstreamRow[];
        const upstreams = rows.map((row): Upstream => ({
          id: row.id, name: row.name, base_url: row.base_url, enabled: !!row.enabled, timeout_ms: row.timeout_ms,
          fail_count: row.fail_count, last_error: row.last_error, last_error_at: row.last_error_at_ms,
          ...(row.created_at_ms === null ? {} : { created_at: row.created_at_ms }),
          api_key: row.encryption_key_id ? keyStorage.decrypt(row.id, row as EncryptedKey) : '',
        }));
        const config: GatewayConfig = {
          active: settings.active_upstream_id, mode: settings.mode, auto_failover: !!settings.auto_failover,
          inject_cache_key: !!settings.inject_cache_key, inject_breakpoint: !!settings.inject_breakpoint,
          test_model: settings.test_model, log_limit: settings.log_limit, upstreams,
        };
        return { config, version };
      }, 'BEGIN');
    }

    const readCredential = db.prepare('SELECT * FROM web_credentials WHERE id = 1');
    const updateCredential = db.prepare(
      'UPDATE web_credentials SET salt_hex = ?, password_hash_hex = ?, uses_default_password = 0 WHERE id = 1 AND salt_hex = ?',
    );
    return {
      readSnapshot,
      saveConfig(next: GatewayConfig, previous: GatewayConfig, version: number) {
        return transaction(db, () => {
          if (dataVersion() !== version) return false;
          writeConfig(next, previous);
          return true;
        });
      },
      readCredentials(): WebCredentials {
        const row = readCredential.get();
        if (!row) throw new StorageError('SQLite database is missing the dashboard account: ' + dbPath);
        return {
          username: String(row.username), salt: String(row.salt_hex), hash: String(row.password_hash_hex),
          usesDefaultPassword: !!row.uses_default_password,
        };
      },
      changePassword(previousSalt: string, salt: string, hash: string) {
        return Number(updateCredential.run(salt, hash, previousSalt).changes) === 1;
      },
      close() { db.close(); },
    };
  } catch (err) {
    connection?.close();
    if (err instanceof StorageError) throw err;
    throw new StorageError('[Configuration read failed] Could not initialize SQLite database ' + dbPath + ' (' + codedError(err) + ')');
  }
}

export type GatewayDatabase = ReturnType<typeof openGatewayDatabase>;
