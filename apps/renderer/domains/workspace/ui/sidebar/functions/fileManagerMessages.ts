import { resolveFileManagerPlatform, type RendererFileManagerPlatform } from '@/shared/utils/platform';
import type { WorkspaceMessageKey } from '../../../definitions/workspaceMessages';

export type ShowInFolderMessageKind = 'context' | 'unsupported' | 'failed';

const SHOW_IN_FOLDER_KEYS: Readonly<
  Record<RendererFileManagerPlatform, Readonly<Record<ShowInFolderMessageKind, WorkspaceMessageKey>>>
> = {
  mac: {
    context: 'workspace.sidebar.node.context.showInFolder',
    unsupported: 'workspace.sidebar.node.showInFolderUnsupported',
    failed: 'workspace.sidebar.node.showInFolderFailed',
  },
  windows: {
    context: 'workspace.sidebar.node.context.showInFolderWindows',
    unsupported: 'workspace.sidebar.node.showInFolderUnsupportedWindows',
    failed: 'workspace.sidebar.node.showInFolderFailedWindows',
  },
};

/**
 * 按当前操作系统返回“在系统文件管理器中显示”相关文案键：
 * macOS 显示 Finder，Windows 显示文件资源管理器 / File Explorer。
 */
export function resolveShowInFolderMessageKey(
  kind: ShowInFolderMessageKind,
  platform: RendererFileManagerPlatform = resolveFileManagerPlatform(),
): WorkspaceMessageKey {
  return SHOW_IN_FOLDER_KEYS[platform][kind];
}
