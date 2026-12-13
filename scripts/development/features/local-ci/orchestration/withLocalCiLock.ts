import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { sleep } from '@linnya/foundation';
import { readLocalCiCommit } from './prepareLocalCiCheckout';

function tryAcquire(lock: DatabaseSync): boolean {
  try {
    // 和探针的生命周期锁一样，由内核在进程结束时释放。不能删除锁文件，否则会出现两个锁定对象。
    lock.exec('BEGIN IMMEDIATE');
    return true;
  } catch (error) {
    // 只对 SQLITE_BUSY 排队，目录权限、磁盘错误等必须直接报给调用者。
    if (error instanceof Error && 'errcode' in error && error.errcode === 5) return false;
    throw error;
  }
}

function readOwner(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    // 占用说明只在持锁期间发布，交接时可能暂时读不到。
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** 等待期间不建检出、不接管终端信号，Ctrl+C 可以直接退出，不影响正在跑的进程。 */
export async function withLocalCiLock(
  repositoryRoot: string,
  run: (commit: string) => Promise<number>,
): Promise<number> {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = join(homedir(), '.local', 'share', 'linnya', 'ci-local');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const ownerFile = join(directory, 'owner.txt');
  const lock = new DatabaseSync(join(directory, 'full.lock.sqlite'), { timeout: 0 });
  try {
    let lastOwner: string | undefined;
    while (!tryAcquire(lock)) {
      const owner = readOwner(ownerFile);
      if (owner && owner !== lastOwner) {
        console.log(`正在等待本机全量 CI，${owner}（Ctrl+C 取消等待）`);
        lastOwner = owner;
      }
      // 同时启动时，持锁者可能还在查询 HEAD。先尽快显示占用者，再降低重试频率。
      await sleep(owner ? 500 : 50);
    }

    // 排队期间 HEAD 可能前进，交接后再取一次，提示与实际检出使用同一个提交。
    const commit = readLocalCiCommit(repositoryRoot);
    const owner = `工作目录 ${repositoryRoot}，提交 ${commit}，开始时间 ${new Date().toISOString()}`;
    writeFileSync(`${ownerFile}.tmp`, owner, { mode: 0o600 });
    renameSync(`${ownerFile}.tmp`, ownerFile);
    try {
      return await run(commit);
    } finally {
      rmSync(ownerFile, { force: true });
    }
  } finally {
    lock.close();
  }
}
