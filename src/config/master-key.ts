import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { StorageError } from './key-storage';

export function masterKeyDatabasePath(dbPath: string) {
  return path.basename(dbPath) === 'app.db' ? path.join(path.dirname(dbPath), 'keys.db') : dbPath + '.keys.db';
}

// The caller holds the app database write lock while provisioning the separate key database.
export function loadMasterKey(file: string, allowCreate: boolean) {
  let db: DatabaseSync | undefined;
  try {
    if (!fs.statSync(file, { throwIfNoEntry: false })) {
      if (!allowCreate) throw new StorageError('Missing gateway key database. Restore ' + file);
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.closeSync(fd);
    }
    db = new DatabaseSync(file, { readOnly: !allowCreate });
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (version === 0 && allowCreate && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' LIMIT 1").get()) {
      const key = randomBytes(32);
      db.exec('BEGIN IMMEDIATE');
      db.exec('CREATE TABLE master_key (id INTEGER PRIMARY KEY CHECK (id = 1), key BLOB NOT NULL CHECK (length(key) = 32)) STRICT');
      db.prepare('INSERT INTO master_key (id, key) VALUES (1, ?)').run(key);
      db.exec('PRAGMA user_version = 1; COMMIT');
      return key;
    }
    if (version === 1) {
      const key = db.prepare('SELECT key FROM master_key WHERE id = 1').get()?.key;
      if (key instanceof Uint8Array && key.byteLength === 32) return key;
    }
    throw new StorageError('Invalid gateway key database. Restore ' + file);
  } catch (err) {
    if (err instanceof StorageError) throw err;
    throw new StorageError('Could not read or initialize the gateway key database ' + file);
  } finally {
    db?.close();
  }
}
