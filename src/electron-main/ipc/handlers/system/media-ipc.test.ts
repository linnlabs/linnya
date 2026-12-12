import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSessionReadGrantsForTests, issueReadGrant } from './file-read-grants';
import { registerMediaHandlers } from './media-ipc';

type IpcHandler = (event: object, input: unknown) => Promise<unknown>;
const handlers = new Map<string, IpcHandler>();

const picker = vi.hoisted(() => ({
  sourceWindow: vi.fn<() => object | null>(() => ({})),
  showOpenDialog: vi.fn<() => Promise<{ canceled: boolean; filePaths: string[] }>>(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  ipcMain: { handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler) },
  BrowserWindow: { fromWebContents: picker.sourceWindow },
  dialog: { showOpenDialog: picker.showOpenDialog },
}));

const mediaReads = [
  ['load-image-as-data-url', 'png'],
  ['stat-image-file', 'png'],
  ['load-audio-file-as-data-url', 'webm'],
  ['get-file-size', 'txt'],
] as const;

const denied = {
  success: false,
  error: 'The media file path is invalid or not allowed.',
  userMessage: { key: 'system.media.file.invalidPath' },
};

let sandbox: string;
let workspace: string;

beforeEach(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-media-ipc-'));
  workspace = path.join(sandbox, 'workspace');
  vi.stubEnv('LINNYA_DEV_INSTANCE_ROOT', sandbox);
  vi.stubEnv('LINNYA_WORKSPACE_DIR', workspace);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  registerMediaHandlers();
});

afterEach(async () => {
  clearSessionReadGrantsForTests();
  handlers.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(sandbox, { recursive: true, force: true });
});

function invoke(channel: string, input: unknown): Promise<unknown> {
  const handler = handlers.get(channel);
  if (!handler) throw new Error(`未登记媒体 IPC ${channel}`);
  return handler({}, input);
}

async function writeFile(filePath: string): Promise<string> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, 'media');
  return filePath;
}

describe('media read IPC', () => {
  it.each(mediaReads)('%s rejects external paths uniformly before file-system access', async (channel, ext) => {
    const existing = await writeFile(path.join(sandbox, `existing.${ext}`));
    const missing = path.join(sandbox, `missing.${ext}`);
    const inaccessible = await writeFile(path.join(sandbox, `inaccessible.${ext}`));
    const resolveRealPath = fs.realpath;
    const realpath = vi.spyOn(fs, 'realpath').mockImplementation(async (filePath, options) => {
      if (filePath === inaccessible) {
        throw Object.assign(new Error(`EACCES: realpath '${inaccessible}'`), { code: 'EACCES' });
      }
      return resolveRealPath(filePath, options);
    });
    const lstat = vi.spyOn(fs, 'lstat');
    const stat = vi.spyOn(fs, 'stat');
    const readFile = vi.spyOn(fs, 'readFile');
    const mkdir = vi.spyOn(fsSync, 'mkdirSync');

    for (const filePath of [existing, missing, inaccessible]) {
      await expect(invoke(channel, filePath)).resolves.toEqual(denied);
    }
    expect(realpath).not.toHaveBeenCalled();
    expect(lstat).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
  });

  it('reads managed and selected images, recordings, and their metadata', async () => {
    const managedImage = await writeFile(path.join(workspace, 'ResourceLibrary', 'managed.png'));
    const selectedImage = await writeFile(path.join(sandbox, 'selected.png'));
    const audio = await writeFile(path.join(workspace, 'AudioRecordings', 'recording.wav'));
    await issueReadGrant(selectedImage);

    for (const filePath of [managedImage, selectedImage]) {
      await expect(invoke('load-image-as-data-url', filePath)).resolves.toMatchObject({
        success: true,
        dataUrl: 'data:image/png;base64,bWVkaWE=',
        fileSize: 5,
      });
      await expect(invoke('stat-image-file', filePath)).resolves.toEqual({
        success: true, size: 5, mtimeMs: expect.any(Number),
      });
    }
    await expect(invoke('load-audio-file-as-data-url', audio)).resolves.toMatchObject({
      success: true, dataUrl: 'data:audio/wav;base64,bWVkaWE=',
    });
    await expect(invoke('get-file-size', audio)).resolves.toEqual({ success: true, size: 5 });
  });

  it.each(mediaReads)('%s reports a selected file deleted after authorization as missing', async (channel, ext) => {
    const filePath = await writeFile(path.join(sandbox, `selected.${ext}`));
    await issueReadGrant(filePath);
    await fs.unlink(filePath);

    await expect(invoke(channel, filePath)).resolves.toEqual({
      success: false,
      error: 'Media file not found.',
      userMessage: { key: 'system.media.file.notFound' },
    });
  });

  it('rejects an escaping link before following it or reading its target', async () => {
    const outside = await writeFile(path.join(sandbox, 'outside', 'image.png'));
    const resources = path.join(workspace, 'ResourceLibrary');
    await fs.mkdir(resources, { recursive: true });
    const link = path.join(resources, 'linked');
    await fs.symlink(path.dirname(outside), link, 'junction');
    const realLink = path.join(await fs.realpath(resources), 'linked');
    const realpath = vi.spyOn(fs, 'realpath');
    const lstat = vi.spyOn(fs, 'lstat');
    const readFile = vi.spyOn(fs, 'readFile');

    await expect(invoke('load-image-as-data-url', path.join(link, 'image.png'))).resolves.toEqual(denied);
    expect(realpath).toHaveBeenCalledExactlyOnceWith(resources);
    expect(lstat).toHaveBeenCalledExactlyOnceWith(realLink);
    expect(readFile).not.toHaveBeenCalled();
  });
});

describe('菜单选择并插入图片', () => {
  const pick = () => invoke('media:pick-and-embed-image', { documentNodeId: 'article' });

  it('用户取消选择时不返回失败消息', async () => {
    picker.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(pick()).resolves.toEqual({ canceled: true, success: false });
  });

  it('选中的图片已丢失时返回失败，编辑器不能按用户取消处理', async () => {
    const missing = path.join(workspace, 'ResourceLibrary', 'missing.png');
    picker.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [missing] });
    await expect(pick()).resolves.toMatchObject({
      canceled: false, success: false, userMessage: { key: 'system.media.file.notFound' },
    });
  });

  it('窗口已关闭时返回对话框失败', async () => {
    picker.sourceWindow.mockReturnValueOnce(null);
    await expect(pick()).resolves.toMatchObject({
      canceled: false, success: false, userMessage: { key: 'system.media.dialog.sourceWindowMissing' },
    });
  });

  it('选择可读图片时返回文档内地址', async () => {
    const file = await writeFile(path.join(sandbox, 'picked.png'));
    picker.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] });
    await expect(pick()).resolves.toMatchObject({
      canceled: false, success: true, locator: expect.stringContaining('doc-image'), fileName: 'picked.png',
    });
  });
});
