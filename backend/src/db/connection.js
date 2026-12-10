import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { env } from '../config/env.js';
import { migrations } from './schema.js';

let db = null;

function runMigrations(database) {
  const current = database.pragma('user_version', { simple: true });
  const pending = migrations.filter((migration) => migration.version > current);

  for (const migration of pending) {
    // DDL is transactional in SQLite, so a half-applied migration can never be left behind.
    database.transaction(() => {
      database.exec(migration.sql);
      database.pragma(`user_version = ${migration.version}`);
    })();
  }

  return pending.length;
}

export function getDb() {
  if (!db) {
    throw new Error('Database is not initialised. Call connectStore() before using the store.');
  }
  return db;
}

export function openDatabase(filePath = env.dbPath) {
  if (db) return db;

  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  runMigrations(db);
  return db;
}

export function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}
