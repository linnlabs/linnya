import {
  ipcMain,
  type BrowserWindow,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import { GENERATION_DECIDE_CHANNEL } from '@app/schemas/plugin-generation-confirmation';
import { LOCAL_FILE_LINKS_ADMISSION } from '@app/schemas/local-file-links';
import { randomUUID } from 'node:crypto';
import { Logger } from '../../../shared/logger';

import type {
  BackendRendererRequestRpcGatewayPort,
} from '../../../app-hosts/linnya/adapters/backend-renderer-requests';
import { getMainWindow } from '../../window-manager';

/**
 * 用户可见的长任务（远程下载安装、插件数据清理）可能远超 RPC 默认 30 秒；进度另走事件，这里只放宽等待结果的上限，
 * 避免仍在进行的任务被 Renderer 报成失败。上限仍有界，导航、崩溃与窗口销毁照常取消等待。
 */
export const LONG_RUNNING_RENDERER_REQUEST_TIMEOUT_MS: Readonly<Record<string, number>> = Object.freeze({
  'plugins:installFromRemote': 60 * 60_000,
  'plugins:cleanup-data': 60 * 60_000,
  [GENERATION_DECIDE_CHANNEL]: 60 * 60_000,
  'workspace:project-trash': 60 * 60_000,
});

interface ElectronInvokeRegistrarPort {
  handle(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>,
  ): void;
}

interface RendererRequestSession {
  readonly id: string;
  readonly pending: Set<AbortController>;
}

/**
 * 将 App Server 自己登记的业务 channel 精确映射回 Electron IPC。Main 不解释 payload，
 * 但仍独占 renderer 身份 admission 与导航/崩溃取消，raw App Server RPC 不进入 preload。
 */
export async function registerBackendRendererRequestIpcHandlers(input: {
  readonly gateway: BackendRendererRequestRpcGatewayPort;
  readonly ipc?: ElectronInvokeRegistrarPort;
  readonly readMainWindow?: () => BrowserWindow | null;
}): Promise<readonly string[]> {
  const ipc = input.ipc ?? ipcMain;
  const readMainWindow = input.readMainWindow ?? getMainWindow;
  // 仅供 Main 复核插件资格，不能映射成 Renderer 可直接调用的 IPC。
  const channels = (await input.gateway.listChannels()).filter(channel => channel !== LOCAL_FILE_LINKS_ADMISSION);
  if (channels.length === 0) throw new Error('App Server 没有登记任何 Renderer 业务 channel');
  const sessionFor = createRendererRequestSessions(input.gateway);

  for (const channel of channels) {
    ipc.handle(channel, async (event, ...args) => {
      assertCurrentMainFrame(event, readMainWindow());
      const controller = new AbortController();
      const session = sessionFor(event.sender);
      session.pending.add(controller);
      try {
        const timeoutMs = LONG_RUNNING_RENDERER_REQUEST_TIMEOUT_MS[channel];
        return await input.gateway.invoke(channel, args, {
          signal: controller.signal,
          rendererSessionId: session.id,
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        });
      } finally {
        session.pending.delete(controller);
      }
    });
  }
  return channels;
}

/** 取消请求与释放页面身份共用 sender 监听，避免并发调用为同一个页面重复订阅。 */
function createRendererRequestSessions(gateway: BackendRendererRequestRpcGatewayPort) {
  const sessions = new Map<WebContents, RendererRequestSession>();
  const logger = new Logger('RendererRequestSessions');
  return (sender: WebContents): RendererRequestSession => {
    const existing = sessions.get(sender);
    if (existing) return existing;
    const session: RendererRequestSession = { id: randomUUID(), pending: new Set() };
    sessions.set(sender, session);
    const abortPending = () => {
      for (const controller of session.pending) controller.abort();
      session.pending.clear();
    };
    const release = () => {
      sessions.delete(sender);
      sender.removeListener('did-start-navigation', navigation);
      sender.removeListener('render-process-gone', release);
      sender.removeListener('destroyed', release);
      abortPending();
      void gateway.releaseRendererSession(session.id).catch(error => {
        logger.error('释放 Renderer 会话失败', { rendererSessionId: session.id, error });
      });
    };
    const navigation = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean) => {
      // 页内与子框架导航保留已接纳的主文档身份，仍按现有规则取消在途请求。
      if (mainFrame && !inPlace) release();
      else abortPending();
    };
    sender.on('did-start-navigation', navigation);
    sender.once('render-process-gone', release);
    sender.once('destroyed', release);
    return session;
  };
}

function assertCurrentMainFrame(
  event: IpcMainInvokeEvent,
  mainWindow: BrowserWindow | null,
): void {
  if (!mainWindow
    || mainWindow.isDestroyed()
    || event.sender !== mainWindow.webContents
    || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('拒绝非当前主窗口 main frame 的 Backend IPC 请求');
  }
}
