import { shell } from 'electron';

import type { DesktopFileRevealPort } from '../../../app-hosts/linnya/desktop-capabilities';

import { localDisk } from '../local-file-links/localDisk';
import { canOpenConversationFile } from '../local-file-links/pathPolicy';

/** Electron 只拥有系统调用，路径解析与准入始终在 Backend。 */
export function createElectronFileRevealPort(): DesktopFileRevealPort {
  return Object.freeze({
    async openConversationFile(absolutePath: string, fileName: string) {
      if (!canOpenConversationFile(fileName, absolutePath) || await localDisk.hasExecutableHeader(absolutePath)) {
        shell.showItemInFolder(absolutePath);
        return 'revealed' as const;
      }
      if (await shell.openPath(absolutePath)) throw new Error('系统无法打开文件。');
      return 'opened' as const;
    },
    async revealInFileManager(absolutePath: string): Promise<void> {
      shell.showItemInFolder(absolutePath);
    },
  });
}
