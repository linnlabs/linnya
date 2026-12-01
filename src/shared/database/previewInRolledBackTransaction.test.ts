import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { previewInRolledBackTransaction } from './previewInRolledBackTransaction';

describe('previewInRolledBackTransaction', () => {
  let db: Database.Database;
  beforeEach(() => {
    db = new Database(':memory:');
    db.exec('CREATE TABLE items (name TEXT NOT NULL)');
  });
  afterEach(() => db.close());

  it('returns what the attempt produced and leaves no write behind', () => {
    const inserted = previewInRolledBackTransaction(db, () => {
      db.prepare('INSERT INTO items (name) VALUES (?)').run('draft');
      return db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM items').get()?.count;
    });
    expect(inserted).toBe(1);
    expect(db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM items').get()?.count).toBe(0);
  });

  it('passes the attempt’s own errors to the caller and still rolls back', () => {
    expect(() => previewInRolledBackTransaction(db, () => {
      db.prepare('INSERT INTO items (name) VALUES (?)').run('draft');
      throw new Error('validation failed');
    })).toThrow('validation failed');
    expect(db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM items').get()?.count).toBe(0);
  });
});

describe('previewInRolledBackTransaction on a shared WAL file', () => {
  let directory: string;
  let main: Database.Database;
  let worker: Database.Database;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-preview-wal-'));
    const file = path.join(directory, 'workspace.sqlite');
    main = new Database(file);
    main.pragma('journal_mode = WAL');
    main.exec('CREATE TABLE items (name TEXT NOT NULL)');
    // 插件 Worker 另开连接写同一个库；超时 0 让“被挡住”立即可见，真实 Worker 会按 busy_timeout 等待。
    worker = new Database(file, { timeout: 0 });
  });
  afterEach(() => {
    worker.close();
    main.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('先读后写时另一连接插不进提交，自己的写入不会因快照过期而失败', () => {
    let workerWrite: 'committed' | 'waited' = 'committed';
    const count = previewInRolledBackTransaction(main, () => {
      main.prepare('SELECT COUNT(*) FROM items').get();
      try {
        worker.prepare('INSERT INTO items (name) VALUES (?)').run('from-worker');
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'SQLITE_BUSY')) throw error;
        workerWrite = 'waited';
      }
      main.prepare('INSERT INTO items (name) VALUES (?)').run('draft');
      return main.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM items').get()?.count;
    });
    expect(workerWrite).toBe('waited');
    expect(count).toBe(1);
  });
});
