import { spawn } from 'node:child_process';

import { describe, expect, it, vi } from 'vitest';

import { waitForMacOsWatchdogCleanup } from '../functions/macOsProcessGroupWatchdog';
import {
  listMacOsProcessGroupMembers,
  parseMacOsProcessGroupListing,
  waitForMacOsProcessGroupEmpty,
} from '../functions/ownedMacOsProcessGroup';

describe('parseMacOsProcessGroupListing', () => {
  it('接受逐行十进制 PID 与末尾换行', () => {
    expect(parseMacOsProcessGroupListing('101\n202\n')).toEqual([101, 202]);
    expect(parseMacOsProcessGroupListing('303')).toEqual([303]);
    expect(parseMacOsProcessGroupListing('')).toEqual([]);
  });

  it('任何非 PID 内容都不能当成成员事实', () => {
    for (const stdout of ['abc\n', '101\n\n', ' 101\n', '0\n', '-1\n', '101 202\n', '9007199254740993\n']) {
      expect(parseMacOsProcessGroupListing(stdout)).toBeNull();
    }
  });
});

describe.skipIf(globalThis.process.platform !== 'darwin')('listMacOsProcessGroupMembers', () => {
  it('列出真实进程组成员，组清空后返回空列表', async () => {
    const child = spawn('/bin/sleep', ['5'], { detached: true, stdio: 'ignore' });
    const processGroupId = await new Promise<number>((resolve, reject) => {
      child.once('spawn', () => (child.pid ? resolve(child.pid) : reject(new Error('missing pid'))));
      child.once('error', reject);
    });
    try {
      await expect(listMacOsProcessGroupMembers(processGroupId)).resolves.toEqual([processGroupId]);
    } finally {
      process.kill(-processGroupId, 'SIGKILL');
    }
    await expect(waitForMacOsProcessGroupEmpty(processGroupId, 2_000)).resolves.toBe(true);
    await expect(listMacOsProcessGroupMembers(processGroupId)).resolves.toEqual([]);
  });
});

// 父进程先报告子进程组号，再卡住自己 0.4 秒，期间已退出的子进程留作僵尸。
const UNREAPED_CHILD = `
  const child = require('node:child_process').spawn('/usr/bin/true', { detached: true, stdio: 'ignore' });
  require('node:fs').writeSync(1, String(child.pid));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
`;

describe.skipIf(globalThis.process.platform !== 'darwin')('waitForMacOsWatchdogCleanup', () => {
  it('宽限期已过、组里只剩未回收的僵尸时继续等到组空，不把系统拒收信号当成收树失败', async () => {
    const parent = spawn(process.execPath, ['-e', UNREAPED_CHILD], { stdio: ['ignore', 'pipe', 'ignore'] });
    const processGroupId = await new Promise<number>((resolve, reject) => {
      parent.stdout.once('data', (chunk: Buffer) => resolve(Number(chunk.toString())));
      parent.once('error', reject);
    });
    await vi.waitFor(() => {
      expect(() => process.kill(-processGroupId, 'SIGKILL')).toThrow(/EPERM/u);
    }, { interval: 5 });

    await expect(waitForMacOsWatchdogCleanup(processGroupId, Date.now())).resolves.toBeUndefined();
    expect(() => process.kill(-processGroupId, 0)).toThrow(/ESRCH/u);
  });
});
