import { DatabaseSync } from 'node:sqlite';

export function databaseRow(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).get(); }
  finally { db.close(); }
}
