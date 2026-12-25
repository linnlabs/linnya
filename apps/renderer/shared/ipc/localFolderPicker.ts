export type LocalFolderSelection =
  | { readonly status: 'selected'; readonly path: string }
  | { readonly status: 'canceled' }
  | { readonly status: 'unavailable' };

/**
 * 经桌面壳的系统文件夹选择器取得本机目录；Renderer 不接触其他文件系统能力。
 * initialFolder 是窗口打开时停在的位置，不传则停在上次选择的地方。
 */
export async function pickLocalFolder(title: string, initialFolder?: string): Promise<LocalFolderSelection> {
  const open = window.electronAPI?.openDirectoryDialog;
  if (typeof open !== 'function') return { status: 'unavailable' };
  const result = await open({
    title,
    properties: ['openDirectory'],
    ...(initialFolder === undefined ? {} : { defaultPath: initialFolder }),
  });
  if (!result.success) return { status: 'unavailable' };
  const path = result.data?.filePaths[0];
  return result.data?.canceled || !path ? { status: 'canceled' } : { status: 'selected', path };
}
