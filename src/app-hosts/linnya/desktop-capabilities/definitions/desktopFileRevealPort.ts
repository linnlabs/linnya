import type { ConversationFileLinkOpenResult } from '@app/schemas';

/** Backend 完成路径准入，Desktop 根据文件类型决定能否启动默认应用。 */
export interface DesktopFileRevealPort {
  openConversationFile(absolutePath: string, fileName: string): Promise<ConversationFileLinkOpenResult>;
  revealInFileManager(absolutePath: string): Promise<void>;
}
