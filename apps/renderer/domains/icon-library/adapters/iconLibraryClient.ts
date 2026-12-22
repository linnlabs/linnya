import {
  IconLibraryItemResultSchema,
  IconLibraryListResultSchema,
  IconLibraryReadResultSchema,
  type IconLibraryImportRequest,
  type IconLibraryItemResult,
  type IconLibraryReadRequest,
  type IconLibraryReadResult,
  type IconLibraryRemoveRequest,
  type IconLibraryRenameRequest,
} from '@app/schemas/icon-library-requests';
import type { IconLibraryItem } from '@app/schemas/icon-library';

/**
 * 用户图标库到 App Server 的唯一入口：经 preload 调 channel，结果一律按合同解析。
 */
function api() {
  return window.electronAPI.iconLibrary;
}

export const iconLibraryClient = {
  async list(): Promise<readonly IconLibraryItem[]> {
    return IconLibraryListResultSchema.parse(await api().list()).items;
  },
  async read(request: IconLibraryReadRequest): Promise<IconLibraryReadResult> {
    return IconLibraryReadResultSchema.parse(await api().read(request));
  },
  async importIcon(request: IconLibraryImportRequest): Promise<IconLibraryItemResult> {
    return IconLibraryItemResultSchema.parse(await api().import(request));
  },
  async rename(request: IconLibraryRenameRequest): Promise<IconLibraryItemResult> {
    return IconLibraryItemResultSchema.parse(await api().rename(request));
  },
  async remove(request: IconLibraryRemoveRequest): Promise<IconLibraryItemResult> {
    return IconLibraryItemResultSchema.parse(await api().remove(request));
  },
  onChanged(callback: () => void): () => void {
    return api().onChanged(callback);
  },
};
