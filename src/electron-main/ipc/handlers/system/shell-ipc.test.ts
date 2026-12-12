import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSessionReadGrantsForTests, issueReadGrantsFromDialogResult } from './file-read-grants';
import { registerShellHandlers } from './shell-ipc';

type IpcHandler = (event: object, input: unknown) => Promise<unknown>;
const handlers = new Map<string, IpcHandler>();
const showItemInFolder = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler),
    on: vi.fn(),
  },
  shell: { showItemInFolder },
}));

const revealFailure = {
  success: false,
  error: 'Could not show the item in the file manager.',
  userMessage: { key: 'system.shell.item.showInFolderFailed' },
};

let sandbox: string;
let workspace: string;

beforeEach(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-shell-reveal-'));
  workspace = path.join(sandbox, 'workspace');
  vi.stubEnv('LINNYA_WORKSPACE_DIR', workspace);
  vi.stubEnv('LINNYA_DEV_INSTANCE_ROOT', sandbox);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  registerShellHandlers();
});

afterEach(async () => {
  clearSessionReadGrantsForTests();
  handlers.clear();
  showItemInFolder.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(sandbox, { recursive: true, force: true });
});

function reveal(filePath: string): Promise<unknown> {
  const handler = handlers.get('show-item-in-folder');
  if (!handler) throw new Error('文件定位 IPC 未登记');
  return handler({}, filePath);
}

async function createFile(filePath: string): Promise<string> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, 'fixture');
  return fs.realpath(filePath);
}

describe('show-item-in-folder IPC', () => {
  it('rejects existing, missing and inaccessible external paths without touching the file system', async () => {
    const existing = path.join(sandbox, 'existing.txt');
    const missing = path.join(sandbox, 'missing.txt');
    const inaccessible = path.join(sandbox, 'inaccessible.txt');
    await createFile(existing);
    await createFile(inaccessible);

    const resolveRealPath = fs.realpath;
    const realpath = vi.spyOn(fs, 'realpath').mockImplementation(async (filePath, options) => {
      if (filePath === inaccessible) {
        throw Object.assign(new Error(`EACCES: permission denied, realpath '${inaccessible}'`), {
          code: 'EACCES',
        });
      }
      return resolveRealPath(filePath, options);
    });
    const stat = vi.spyOn(fs, 'stat');
    const lstat = vi.spyOn(fs, 'lstat');
    const mkdir = vi.spyOn(fsSync, 'mkdirSync');

    for (const filePath of [existing, missing, inaccessible]) {
      await expect(reveal(filePath)).resolves.toEqual(revealFailure);
    }
    expect(realpath).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();
    expect(lstat).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it.each([
    ['resource tree', 'ResourceLibrary', 'sample.pdf'],
    ['audio block', 'AudioRecordings', 'sample.webm'],
  ])('reveals a managed file from the %s', async (_caller, directory, fileName) => {
    const filePath = path.join(workspace, directory, fileName);
    const target = await createFile(filePath);

    await expect(reveal(filePath)).resolves.toEqual({ success: true });
    expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith(target);
  });

  it('reveals the external address selected in the dialog and rejects it if its target changes', async () => {
    const selectedDir = path.join(sandbox, 'selected-target');
    const target = await createFile(path.join(selectedDir, 'sample.pdf'));
    const alias = path.join(sandbox, 'selected-alias');
    await fs.symlink(selectedDir, alias, 'junction');
    const selected = path.join(alias, 'sample.pdf');
    await issueReadGrantsFromDialogResult({ canceled: false, filePaths: [selected] });

    await expect(reveal(selected)).resolves.toEqual({ success: true });
    expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith(target);

    const differentDir = path.join(sandbox, 'different-target');
    await createFile(path.join(differentDir, 'sample.pdf'));
    await fs.unlink(alias);
    await fs.symlink(differentDir, alias, 'junction');
    const stat = vi.spyOn(fs, 'stat');

    await expect(reveal(selected)).resolves.toEqual(revealFailure);
    expect(stat).not.toHaveBeenCalled();
    expect(showItemInFolder).toHaveBeenCalledTimes(1);
  });

  it('touches a network share path only after selection grants access', async () => {
    const shareFile = process.platform === 'win32'
      ? path.win32.join('\\\\server.example\\share', 'sample.pdf')
      : path.join(sandbox, 'mounted-share', 'sample.pdf');
    const fixture = await createFile(path.join(sandbox, 'sample.pdf'));
    const info = await fs.stat(fixture);
    const realpath = vi.spyOn(fs, 'realpath').mockResolvedValue(shareFile);
    const stat = vi.spyOn(fs, 'stat').mockResolvedValue(info);

    await expect(reveal(shareFile)).resolves.toEqual(revealFailure);
    expect(realpath).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();

    await issueReadGrantsFromDialogResult({ canceled: false, filePaths: [shareFile] });
    realpath.mockClear();
    stat.mockClear();

    await expect(reveal(shareFile)).resolves.toEqual({ success: true });
    expect(realpath).toHaveBeenCalledExactlyOnceWith(shareFile);
    expect(stat).toHaveBeenCalledExactlyOnceWith(shareFile);
    expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith(shareFile);
  });

  it('reveals a managed file reached through a link inside its root', async () => {
    const resources = path.join(workspace, 'ResourceLibrary');
    const directory = path.join(resources, 'nested');
    const target = await createFile(path.join(directory, 'sample.pdf'));
    const link = path.join(resources, 'linked');
    await fs.symlink(directory, link, 'junction');

    await expect(reveal(path.join(link, 'sample.pdf'))).resolves.toEqual({ success: true });
    expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith(target);
  });

  it('rejects a managed link that points outside its root without following it', async () => {
    const outsideDir = path.join(sandbox, 'outside');
    const outside = await createFile(path.join(outsideDir, 'sample.pdf'));
    const resources = path.join(workspace, 'ResourceLibrary');
    await fs.mkdir(resources, { recursive: true });
    const link = path.join(resources, 'linked');
    await fs.symlink(outsideDir, link, 'junction');
    const realResources = await fs.realpath(resources);
    const realpath = vi.spyOn(fs, 'realpath');
    const lstat = vi.spyOn(fs, 'lstat');
    const stat = vi.spyOn(fs, 'stat');

    await expect(reveal(path.join(link, 'sample.pdf'))).resolves.toEqual(revealFailure);
    expect(realpath).toHaveBeenCalledExactlyOnceWith(resources);
    expect(lstat).toHaveBeenCalledExactlyOnceWith(path.join(realResources, 'linked'));
    expect(stat).not.toHaveBeenCalledWith(outside);
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('keeps file-system and Shell diagnostics out of a failure for an authorized path', async () => {
    const filePath = path.join(workspace, 'ResourceLibrary', 'sample.pdf');
    const target = await createFile(filePath);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const realpath = vi.spyOn(fs, 'realpath').mockRejectedValueOnce(new Error(`ENOENT: '${filePath}'`));
    await expect(reveal(filePath)).resolves.toEqual(revealFailure);
    realpath.mockRestore();

    showItemInFolder.mockImplementationOnce(() => { throw new Error(`Shell failure: '${target}'`); });
    await expect(reveal(filePath)).resolves.toEqual(revealFailure);
  });
});
