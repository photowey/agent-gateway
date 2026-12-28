import fs from 'node:fs';
import { randomBytes, scryptSync } from 'node:crypto';
import { defaultConfig, DEFAULT_LOG_LIMIT, validLogLimit } from './defaults';
import { StorageError } from './key-storage';
import type { GatewayConfig } from './types';

export const WEB_USERNAME = 'admin';
export const DEFAULT_WEB_PASSWORD = 'admin';

export type WebCredentials = {
  username: string;
  salt: string;
  hash: string;
  usesDefaultPassword: boolean;
};

function readLegacyJson(file: string) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    // JSON parser errors can include secrets from the source file.
    throw new StorageError('[Configuration read failed] Check the legacy file contents and permissions: ' + file);
  }
}

export function readLegacyConfig(file: string, requireFile = false): GatewayConfig {
  const data = readLegacyJson(file);
  if (!data) {
    if (requireFile) throw new StorageError('Legacy config file not found at ' + file);
    return defaultConfig();
  }
  if (data.upstreams !== undefined && (!Array.isArray(data.upstreams) ||
    data.upstreams.some(up => !up || typeof up.id !== 'string' || typeof up.base_url !== 'string' ||
      (up.api_key !== undefined && typeof up.api_key !== 'string')))) {
    throw new StorageError('[Configuration read failed] Invalid legacy configuration structure: ' + file);
  }
  const config: GatewayConfig = {
    ...defaultConfig(), ...data,
    log_limit: validLogLimit(data.log_limit) ? data.log_limit : DEFAULT_LOG_LIMIT,
  };
  if (!config.upstreams.some(up => up.id === config.active)) config.active = null;
  return config;
}

export function readLegacyCredentials(file: string): WebCredentials {
  const record = readLegacyJson(file);
  if (record) {
    if (typeof record.salt !== 'string' || !/^[\da-f]{32}$/.test(record.salt) ||
      typeof record.hash !== 'string' || !/^[\da-f]{128}$/.test(record.hash)) {
      throw new StorageError('[Configuration read failed] Invalid legacy dashboard credentials: ' + file);
    }
    return { username: WEB_USERNAME, salt: record.salt, hash: record.hash, usesDefaultPassword: false };
  }
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(DEFAULT_WEB_PASSWORD, salt, 64).toString('hex');
  return { username: WEB_USERNAME, salt, hash, usesDefaultPassword: true };
}
