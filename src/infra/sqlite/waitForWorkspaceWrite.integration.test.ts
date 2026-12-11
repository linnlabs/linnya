import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { waitForWorkspaceWrite } from './waitForWorkspaceWrite';

it('争用期间主连接可读，拿到锁后按新修订执行一次，取消或冲突都不会覆盖旧值', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'workspace-write-'));
  const file = join(directory, 'workspace.sqlite');
  const db = new Database(file);
  const writer = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.exec('CREATE TABLE document(revision INTEGER); INSERT INTO document VALUES (1)');
    const current = () => db.prepare('SELECT revision FROM document').pluck().get();
    writer.exec('BEGIN IMMEDIATE; UPDATE document SET revision=2');
    let attempts = 0;
    const pending = waitForWorkspaceWrite(db, () => {
      attempts++;
      if (current() !== 1) throw new Error('版本冲突');
      db.exec('UPDATE document SET revision=3');
    });
    expect(attempts).toBe(0);
    expect(current()).toBe(1);
    expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
    writer.exec('COMMIT');
    await expect(pending).rejects.toThrow('版本冲突');
    expect(attempts).toBe(1);
    expect(current()).toBe(2);

    writer.exec('BEGIN IMMEDIATE');
    const cancel = new AbortController();
    const cancelled = waitForWorkspaceWrite(
      db,
      () => db.exec('DELETE FROM document'),
      cancel.signal
    );
    cancel.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    writer.exec('COMMIT');
    expect(current()).toBe(2);
  } finally {
    writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('已知本次发布持锁期间等待提交，其他写者仍遵守工作区的锁超时', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'workspace-publish-'));
  const file = join(directory, 'workspace.sqlite');
  const db = new Database(file, { timeout: 30 });
  const publisher = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.exec('CREATE TABLE notes(value INTEGER)');
    publisher.exec('BEGIN IMMEDIATE');
    let publishing = true;
    const save = () => db.prepare('INSERT INTO notes VALUES(1)').run().changes;
    const pending = waitForWorkspaceWrite(db, save, undefined, () => publishing);
    await delay(100);
    publisher.exec('COMMIT');
    publishing = false;
    expect(await pending).toBe(1);
    publisher.exec('BEGIN IMMEDIATE');
    await expect(
      waitForWorkspaceWrite(db, save, undefined, () => publishing)
    ).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    publisher.exec('COMMIT');
    expect(db.prepare('SELECT count(*) FROM notes').pluck().get()).toBe(1);
  } finally {
    publisher.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
