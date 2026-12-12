import { realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { LOCAL_FILE_LINKS_ADMISSION, LOCAL_FILE_LINKS_CHANNEL, LocalFileLinksAdmissionSchema } from '@app/schemas';
import type { BackendRendererRequestRpcGatewayPort } from '../../../../app-hosts/linnya/adapters/backend-renderer-requests';
import type { RuntimePathRoots } from '../../../../shared/runtime-paths';
import { createElectronFileRevealPort } from '../../../desktop-capabilities/file-reveal';
import { createLocalFileLinks } from '../../../desktop-capabilities/local-file-links/localFileLinks';
import { localDisk } from '../../../desktop-capabilities/local-file-links/localDisk';
import type { createLocalFileGrants } from '../../../desktop-capabilities/local-file-links/grants';
import { describeLocalFileLinksConfirmation } from '../../../desktop-capabilities/local-file-links/confirmation';
import { reportLocalFileLinksFailure } from '../../../desktop-capabilities/local-file-links/reportFailure';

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
        const reply = await input.gateway.invoke(LOCAL_FILE_LINKS_ADMISSION, [admission], { timeoutMs: 2000 });
        return LocalFileLinksAdmissionSchema.nullable().parse(reply);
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
    try {
      const parent = BrowserWindow.fromWebContents(event.sender);
      if (!parent || !input.isCurrentMainFrameEvent(event)) return { ok: false, reason: 'permission_denied' };
      // 同一个 WebContents 可以重载主文档。冻结发起时的 frame，防止旧请求在新页面打开文件。
      const frame = event.senderFrame;
      const current = () => !parent.isDestroyed() && !event.sender.isDestroyed() &&
        frame !== null && !frame.detached && event.senderFrame === frame && input.isCurrentMainFrameEvent(event);
      const handle = await (ready ??= prepare().catch(error => {
        // 只共享本次初始化。目录暂时不可用时，下一次用户请求可以重新检查。
        ready = undefined;
        throw error;
      }));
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
        async confirm(paths, plugin, locale = app.getLocale().startsWith('zh') ? 'zh-CN' : 'en-US') {
          if (!current()) return false;
          const options = describeLocalFileLinksConfirmation(paths, plugin, locale, process.platform);
          const result = await dialog.showMessageBox(parent, options);
          return current() && result.response === 1;
        },
      });
    } catch (error) {
      reportLocalFileLinksFailure('ipc', raw, error);
      return { ok: false, reason: 'unavailable' };
    }
  });
}
