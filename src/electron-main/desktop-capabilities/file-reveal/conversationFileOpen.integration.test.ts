import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createElectronFileRevealPort } from './createElectronFileRevealPort';

const shell = vi.hoisted(() => ({ openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() }));
vi.mock('electron', () => ({ shell }));

it('HTML 和文档交给系统，未知类型、脚本、伪装的可执行文件及不安全的链接只定位', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'conversation-open-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const port = createElectronFileRevealPort();
  for (const file of ['index.html', 'test.HTM', 'report.md', 'app.sh', 'data.unknown', 'program.pdf']) {
    await writeFile(join(root, file), file === 'program.pdf' ? 'MZ' : 'test');
    const result = await port.openConversationFile(join(root, file), file);
    expect(result).toBe(['index.html', 'test.HTM', 'report.md'].includes(file) ? 'opened' : 'revealed');
  }
  expect(await port.openConversationFile(join(root, 'report.md'), 'link.command')).toBe('revealed');
  expect(await port.openConversationFile(join(root, 'app.sh'), 'link.html')).toBe('revealed');
  expect(shell.openPath).toHaveBeenCalledTimes(3);
  expect(shell.showItemInFolder).toHaveBeenCalledTimes(5);
});
