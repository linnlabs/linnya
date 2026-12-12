import { realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { LOCAL_FILE_LINKS_ADMISSION, LOCAL_FILE_LINKS_CHANNEL } from '@app/schemas';
import type { BackendRendererRequestRpcGatewayPort } from '../../../../app-hosts/linnya/adapters/backend-renderer-requests';
import type { RuntimePathRoots } from '../../../../shared/runtime-paths';
import { createElectronFileRevealPort } from '../../../desktop-capabilities/file-reveal';
import { createLocalFileLinks } from '../../../desktop-capabilities/local-file-links/localFileLinks';
import { localDisk } from '../../../desktop-capabilities/local-file-links/localDisk';
import type { createLocalFileGrants } from '../../../desktop-capabilities/local-file-links/grants';

export function registerLocalFileLinksIpc(input: {
  gateway: BackendRendererRequestRpcGatewayPort;
  roots: RuntimePathRoots;
  grants: ReturnType<typeof createLocalFileGrants>;
  isCurrentMainFrameEvent: (event: IpcMainInvokeEvent) => boolean;
}) {
  const reveal = createElectronFileRevealPort();
  async function prepare() {
    const { profileRoot, appDataRoot, workspaceRoot } = input.roots;
    if (!profileRoot) throw new Error('本地文件授权缺少 profile');
    const roots = [...new Set([profileRoot, appDataRoot, workspaceRoot])];
    const resolved = await Promise.all(roots.map(root => realpath(root)));
    return createLocalFileLinks({
      grants: input.grants, disk: localDisk, platform: process.platform, managed: [...roots, ...resolved],
      async resolve(admission) {
        const id = await input.gateway.invoke(LOCAL_FILE_LINKS_ADMISSION, [admission], { timeoutMs: 2000 });
        return typeof id === 'string' ? id : null;
      },
      // Windows 只能据协议查询应用，不能由 file: 推断某个具体扩展名的关联。
      hasDefaultApp: target => process.platform !== 'darwin' ||
        Boolean(app.getApplicationNameForProtocol(pathToFileURL(target).href)),
      open: target => shell.openPath(target),
      reveal: target => reveal.revealInFileManager(target),
    });
  }

  let ready: ReturnType<typeof prepare> | undefined;
  ipcMain.handle(LOCAL_FILE_LINKS_CHANNEL, async (event, raw: unknown) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    if (!parent || !input.isCurrentMainFrameEvent(event)) return { ok: false, reason: 'permission_denied' };
    // 同一个 WebContents 可以重载主文档。冻结发起时的 frame，防止旧请求在新页面打开文件。
    const frame = event.senderFrame;
    const current = () => !parent.isDestroyed() && !event.sender.isDestroyed() &&
      frame !== null && !frame.detached && event.senderFrame === frame && input.isCurrentMainFrameEvent(event);
    try {
      const handle = await (ready ??= prepare());
      return await handle(raw, {
        current,
        async pick({ kind, selection }) {
          const result = await dialog.showOpenDialog(parent, {
            properties: [
              kind === 'file' ? 'openFile' : 'openDirectory',
              ...(selection === 'multiple' ? ['multiSelections' as const] : []),
            ],
          });
          return result.canceled ? undefined : result.filePaths;
        },
        async confirm(paths, pluginId) {
          // 分页展示以免长列表遮住确认按钮。全部确认后才开始这一批的磁盘访问。
          for (let start = 0; start < paths.length; start += 8) {
            if (!current()) return false;
            const result = await dialog.showMessageBox(parent, {
              type: 'question', buttons: ['取消', '允许'], defaultId: 0, cancelId: 0,
              message: '允许插件“' + pluginId + '”检查这些本机文件，并在你操作时打开或定位它们？',
              detail: paths.slice(start, start + 8).join('\n'),
            });
            if (result.response !== 1) return false;
          }
          return true;
        },
      });
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
  });
}
