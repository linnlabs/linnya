import { getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue';
import {
  ICON_LIBRARY_NAME_MAX_LENGTH,
  IconLibraryNameSchema,
  type IconLibraryItem,
} from '@app/schemas/icon-library';
import type {
  IconLibraryImportRequest,
  IconLibraryItemResult,
  IconLibraryRemoveRequest,
  IconLibraryRenameRequest,
} from '@app/schemas/icon-library-requests';
import { iconLibraryClient } from '../adapters/iconLibraryClient';
import type { IconLibraryMessageResolver } from '../definitions/iconLibraryMessages';
import {
  formatIconImportFailureSummary,
  resolveIconLibraryFailureMessage,
  type IconImportFileFailure,
} from '../functions/iconImportErrors';
import { normalizeIconImportName } from '../functions/iconTextGraphemes';
import { invalidateIconLibraryContentCache } from './iconLibraryContentCache';

export interface IconLibraryCollectionClientPort {
  readonly list: () => Promise<readonly IconLibraryItem[]>;
  readonly importIcon: (request: IconLibraryImportRequest) => Promise<IconLibraryItemResult>;
  readonly rename: (request: IconLibraryRenameRequest) => Promise<IconLibraryItemResult>;
  readonly remove: (request: IconLibraryRemoveRequest) => Promise<IconLibraryItemResult>;
  readonly onChanged: (callback: () => void) => () => void;
}

export interface IconImportFileSource {
  readonly name: string;
  readonly readBytes: () => Promise<Uint8Array<ArrayBuffer>>;
}

export interface IconImportBatchOutcome {
  readonly imported: readonly IconLibraryItem[];
  readonly failures: readonly IconImportFileFailure[];
}

export interface IconLibraryCollectionDeps {
  readonly client?: IconLibraryCollectionClientPort;
  readonly message: IconLibraryMessageResolver;
  readonly formatBytes: (bytes: number) => string;
  readonly getLocale?: () => string;
  readonly onContentChanged?: () => void;
}

/**
 * 管理“我的图标”列表读取、多文件导入、原位重命名、静默移除与推送同步。
 * 导入过程只读取原始文件字节并交给后端校验处理，绝不在界面解析 SVG 或图片。
 */
export function useIconLibraryCollection(deps: IconLibraryCollectionDeps) {
  const client = deps.client ?? iconLibraryClient;
  const onContentChanged = deps.onContentChanged ?? invalidateIconLibraryContentCache;

  const items = shallowRef<readonly IconLibraryItem[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  const importing = ref(false);
  const importError = ref('');
  const actionError = ref('');

  let listSeq = 0;
  let stopChanged: (() => void) | null = null;

  async function refresh(): Promise<void> {
    const seq = ++listSeq;
    loading.value = !loaded.value;
    try {
      const next = await client.list();
      if (seq !== listSeq) return;
      items.value = next;
      loaded.value = true;
    } catch (error: unknown) {
      if (seq !== listSeq) return;
      console.warn('[icon-library] 读取我的图标列表失败', error);
      actionError.value = deps.message('iconLibrary.error.actionFailed');
    } finally {
      if (seq === listSeq) loading.value = false;
    }
  }

  async function importFiles(files: readonly IconImportFileSource[]): Promise<IconImportBatchOutcome> {
    if (files.length === 0) return { imported: [], failures: [] };
    importing.value = true;
    importError.value = '';
    actionError.value = '';
    const imported: IconLibraryItem[] = [];
    const failures: IconImportFileFailure[] = [];

    try {
      for (const file of files) {
        let bytes: Uint8Array<ArrayBuffer>;
        try {
          bytes = await file.readBytes();
        } catch (error: unknown) {
          console.warn('[icon-library] 读取导入文件字节失败', file.name, error);
          failures.push({
            fileName: file.name,
            reason: deps.message('iconLibrary.error.readFileFailed'),
          });
          continue;
        }

        const iconName = normalizeIconImportName(
          file.name,
          deps.message('iconLibrary.picker.defaultIconName'),
        );
        try {
          const result = await client.importIcon({ name: iconName, bytes });
          if (result.status === 'ok') {
            imported.push(result.item);
          } else {
            failures.push({
              fileName: file.name,
              reason: resolveIconLibraryFailureMessage(result, {
                message: deps.message,
                formatBytes: deps.formatBytes,
                locale: deps.getLocale?.(),
              }),
            });
          }
        } catch (error: unknown) {
          console.warn('[icon-library] 导入图标失败', file.name, error);
          failures.push({
            fileName: file.name,
            reason: deps.message('iconLibrary.error.actionFailed'),
          });
        }
      }

      if (imported.length > 0) {
        onContentChanged();
        await refresh();
      }
      if (failures.length > 0) {
        importError.value = formatIconImportFailureSummary(failures, deps.message);
      }
      return { imported, failures };
    } finally {
      importing.value = false;
    }
  }

  async function renameIcon(id: string, rawName: string): Promise<boolean> {
    actionError.value = '';
    const parsed = IconLibraryNameSchema.safeParse(rawName);
    if (!parsed.success) {
      actionError.value = deps.message('iconLibrary.error.renameInvalid', {
        max: ICON_LIBRARY_NAME_MAX_LENGTH,
      });
      return false;
    }
    try {
      const result = await client.rename({ id, name: parsed.data });
      if (result.status === 'ok') {
        items.value = items.value.map(item => (item.id === id ? result.item : item));
        return true;
      }
      actionError.value = resolveIconLibraryFailureMessage(result, {
        message: deps.message,
        formatBytes: deps.formatBytes,
        locale: deps.getLocale?.(),
      });
      return false;
    } catch (error: unknown) {
      console.warn('[icon-library] 重命名图标失败', error);
      actionError.value = deps.message('iconLibrary.error.actionFailed');
      return false;
    }
  }

  async function removeIcon(id: string): Promise<boolean> {
    actionError.value = '';
    try {
      const result = await client.remove({ id });
      if (result.status === 'ok') {
        // 移除后仅不再列出；后端仍保留原内容，正在使用该编号的头像照常显示。
        items.value = items.value.filter(item => item.id !== id);
        return true;
      }
      actionError.value = resolveIconLibraryFailureMessage(result, {
        message: deps.message,
        formatBytes: deps.formatBytes,
        locale: deps.getLocale?.(),
      });
      return false;
    } catch (error: unknown) {
      console.warn('[icon-library] 移除图标失败', error);
      actionError.value = deps.message('iconLibrary.error.actionFailed');
      return false;
    }
  }

  function clearErrors(): void {
    importError.value = '';
    actionError.value = '';
  }

  function start(): void {
    if (!stopChanged) {
      stopChanged = client.onChanged(() => {
        onContentChanged();
        void refresh();
      });
    }
    void refresh();
  }

  function dispose(): void {
    stopChanged?.();
    stopChanged = null;
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    items,
    loading,
    loaded,
    importing,
    importError,
    actionError,
    refresh,
    importFiles,
    renameIcon,
    removeIcon,
    clearErrors,
    start,
    dispose,
  };
}
