import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatHostFileLocator, LOCAL_FILE_LINKS_ADMISSION, LOCAL_FILE_LINKS_CHANNEL, LOCAL_FILE_LINK_LIMIT,
  type LocalFileLinksRequest,
} from '@app/schemas';
import { describeLocalFileLinksConfirmation } from '../../../desktop-capabilities/local-file-links/confirmation';
import { createLocalFileGrants } from '../../../desktop-capabilities/local-file-links/grants';
import { buildLocalFileLinksPreload } from '../../../preload/modules/local-file-links-preload';
import { registerLocalFileLinksIpc } from './local-file-links-ipc';

interface WindowEvent {
  sender: { isDestroyed: () => boolean };
  senderFrame: { detached: boolean };
}
type IpcHandler = (event: WindowEvent, raw: unknown) => Promise<unknown>;
const handlers = new Map<string, IpcHandler>();
const mocks = vi.hoisted(() => ({
  getLocale: vi.fn(() => 'en-US'),
  messageBox: vi.fn(async () => ({ response: 0 })),
  openDialog: vi.fn(),
  error: vi.fn(),
}));
const windowFixture = { isDestroyed: () => false };
vi.mock('electron', () => ({
  app: { getLocale: mocks.getLocale },
  BrowserWindow: { fromWebContents: () => windowFixture },
  dialog: { showMessageBox: mocks.messageBox, showOpenDialog: mocks.openDialog },
  ipcMain: { handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler) },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
}));
vi.mock('../../../../shared/logger', () => ({
  Logger: class { error = mocks.error; },
}));

const plugin = { id: 'sample', name: '示例插件' };
const admission = randomUUID();
let root: string;
const fileManager = process.platform === 'win32' ? 'File Explorer' : 'Finder';
const zhFileManager = process.platform === 'win32' ? '文件资源管理器' : '访达';

beforeEach(async () => {
  vi.resetAllMocks();
  handlers.clear();
  root = await mkdtemp(path.join(tmpdir(), 'linnya-links-ipc-'));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

function setup(profileRoot = root) {
  const invoke = vi.fn(async (channel: string, args: readonly unknown[]) => {
    expect(channel).toBe(LOCAL_FILE_LINKS_ADMISSION);
    return args[0] === admission ? plugin : null;
  });
  registerLocalFileLinksIpc({
    gateway: { invoke, listChannels: async () => [], releaseRendererSession: async () => undefined },
    roots: {
      appDataRoot: root, developmentRoot: root, profileRoot, workspaceRoot: root, workspaceRootIsCustom: false,
    },
    grants: createLocalFileGrants(profileRoot, root),
    isCurrentMainFrameEvent: () => true,
  });
  const handler = handlers.get(LOCAL_FILE_LINKS_CHANNEL);
  if (!handler) throw new Error('本机文件链接 IPC 未登记');
  const event = { sender: { isDestroyed: () => false }, senderFrame: { detached: false } };
  const request = (action: LocalFileLinksRequest['action']) => handler(event, { admission, action });
  return { event, handler, invoke, request };
}

describe('本机文件链接原生确认', () => {
  it('确认框只显示新增路径的数量，重复确认整批不再弹框', async () => {
    const { request } = setup();
    mocks.messageBox.mockResolvedValue({ response: 1 });
    const files = ['first.pdf', 'second.pdf', 'third.pdf'].map(name => path.join(path.dirname(root), name));
    const locators = files.map(formatHostFileLocator);
    await request({ operation: 'confirm', input: { locators: [locators[0]] } });
    mocks.messageBox.mockClear();
    const confirm = () => request({ operation: 'confirm', input: { locators }, locale: 'zh-CN' });
    await expect(confirm()).resolves.toMatchObject({ value: { state: 'processed', accepted: locators } });
    await expect(confirm()).resolves.toMatchObject({ value: { state: 'processed', accepted: locators } });
    expect(mocks.messageBox).toHaveBeenCalledExactlyOnceWith(windowFixture, expect.objectContaining({
      message: '允许“示例插件”检查和打开这 2 个本机文件？',
      detail: [files[1], files[2], '', '文件只会在你点击时打开或在' + zhFileManager + '中显示。'].join('\n'),
    }));
  });

  it('一百二十八条路径只弹一次，列八条路径和所有候选的共同上级目录', async () => {
    const { request } = setup();
    const folder = path.join(path.dirname(root), 'link-fixture-files');
    const files = Array.from({ length: LOCAL_FILE_LINK_LIMIT }, (_, index) =>
      path.join(folder, index < 8 ? 'first' : 'more', index + '.pdf'));
    await expect(request({
      operation: 'confirm', input: { locators: files.map(formatHostFileLocator) }, locale: 'zh-CN',
    })).resolves.toEqual({ ok: true, value: { state: 'canceled' } });
    expect(mocks.messageBox).toHaveBeenCalledExactlyOnceWith(windowFixture, {
      type: 'question', noLink: true, buttons: ['取消', '允许'], defaultId: 0, cancelId: 0,
      message: '允许“示例插件”检查和打开这 128 个本机文件？',
      detail: [
        ...files.slice(0, 8), '……以及另外 120 个，都在 ' + folder + ' 里', '',
        '文件只会在你点击时打开或在' + zhFileManager + '中显示。',
      ].join('\n'),
    });
  });

  it('界面切换到英文后使用英文文案并保留插件原名，系统语言为中文时亦然', async () => {
    mocks.getLocale.mockReturnValue('zh-CN');
    const { handler, event } = setup();
    const callbacks = new Map<string, (event: object) => void>();
    const html = { lang: 'zh-CN' };
    vi.stubGlobal('document', { documentElement: html });
    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    vi.stubGlobal('window', {
      addEventListener(type: string, callback: (event: object) => void) { callbacks.set(type, callback); },
    });
    const { port } = buildLocalFileLinksPreload({
      invoke: (channel, raw) => {
        expect(channel).toBe(LOCAL_FILE_LINKS_CHANNEL);
        return handler(event, raw);
      },
    }, () => '').createLocalFileLinks(admission);
    html.lang = 'en-US';
    callbacks.get('click')?.({ type: 'click', isTrusted: true, eventPhase: 1 });
    const pdf = path.join(path.dirname(root), 'example.pdf');
    await expect(port.confirmPaths({ locators: [formatHostFileLocator(pdf)] }))
      .resolves.toEqual({ ok: true, value: { state: 'canceled' } });
    expect(mocks.messageBox).toHaveBeenCalledExactlyOnceWith(windowFixture, {
      type: 'question', noLink: true, buttons: ['Cancel', 'Allow'], defaultId: 0, cancelId: 0,
      message: 'Allow “示例插件” to check and open this file on your computer?',
      detail: pdf + '\n\nFiles open or show in ' + fileManager + ' only when you click them.',
    });
  });

  it('不同磁盘上的文件省略共同目录，Windows 英文用 File Explorer', () => {
    const files = Array.from({ length: 8 }, (_, index) => 'C:\\docs\\' + index + '.pdf').concat('D:\\other.pdf');
    const options = describeLocalFileLinksConfirmation(files, { id: 'sample', name: 'Example' }, 'en-US', 'win32');
    expect(options.message).toBe('Allow “Example” to check and open these 9 files on your computer?');
    expect(options.detail).toBe([
      ...files.slice(0, 8), '…and 1 more', '', 'Files open or show in File Explorer only when you click them.',
    ].join('\n'));
  });

  it('关掉原始页面后，即使允许也不会发放授权', async () => {
    const { request, event, invoke } = setup();
    mocks.messageBox.mockImplementationOnce(async () => {
      event.senderFrame.detached = true;
      return { response: 1 };
    });
    const locators = [formatHostFileLocator(path.join(path.dirname(root), 'example.pdf'))];
    await expect(request({ operation: 'confirm', input: { locators } }))
      .resolves.toEqual({ ok: true, value: { state: 'canceled' } });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe('本机文件链接异常日志', () => {
  it('初始化失败记录错误码，路径恢复后下一次请求成功', async () => {
    const profile = path.join(root, 'initially-missing');
    const { request } = setup(profile);
    const locators = [formatHostFileLocator(path.join(path.dirname(root), 'example.pdf'))];
    await expect(request({ operation: 'authorizations', input: { locators } }))
      .resolves.toEqual({ ok: true, value: ['unauthorized'] });
    const query = { operation: 'query', input: { locators } } as const;
    await expect(request(query)).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('本机文件链接请求失败', {
      phase: 'ipc', operation: 'query', errorCode: 'ENOENT',
    });
    await mkdir(profile);
    await expect(request(query)).resolves.toEqual({
      ok: true, value: [{ state: 'unreachable', reason: 'needs_authorization' }],
    });
  });

  it('原生选择器抛错时只记录操作和异常类名', async () => {
    const { request } = setup();
    mocks.openDialog.mockRejectedValueOnce(new TypeError('could not open ' + root));
    await expect(request({ operation: 'pick', input: { kind: 'file', selection: 'single' } }))
      .resolves.toEqual({ ok: false, reason: 'failed' });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('本机文件链接请求失败', {
      phase: 'request', operation: 'pick', errorCode: 'TypeError',
    });
  });
});
