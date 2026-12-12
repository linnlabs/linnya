import { formatStorageBytes } from '@app/localization';
import { formatHistoryTime, type JsonValue } from '@app/schemas';
import { computed, inject, shallowRef } from 'vue';
import type { GridTranslateFn } from '../../grid/messages';
import {
  fileLinksRuntimeKey,
  type FileLinkPresentation,
  type FileLinksRuntime,
} from '../definitions/fileLinks';
import {
  metaSegments,
  orderForCell,
  presentFileLink,
  summarizeHidden,
} from '../functions/fileLinkPresentation';
import { createFileLinkText, currentFileManagerPlatform } from '../functions/fileLinkText';
import { parseFilesValue } from '../functions/fileLinkValue';

/** 没有表格页提供运行时（开发页、单独挂载的网格测试）时：只显示文件名，不查状态，操作不可用。 */
const DETACHED_RUNTIME: FileLinksRuntime = {
  available: false,
  platform: currentFileManagerPlatform(),
  statusOf: () => ({ state: 'checking' }),
  bindTransferTarget: () => () => undefined,
  open: () => undefined,
  reveal: () => undefined,
  confirm: () => undefined,
  confirmColumn: () => undefined,
  pick: () => Promise.resolve([]),
  takeTransfer: () => Promise.resolve([]),
  recheck: () => undefined,
  copyPath: () => undefined,
  writeCell: () => Promise.resolve(false),
  offerRepair: () => undefined,
  showNotice: () => undefined,
  pendingCount: () => 0,
  notice: shallowRef(null),
  clearNotice: () => undefined,
  pendingBanner: shallowRef(null),
  dismissPendingBanner: () => undefined,
};

export function useFileLinksRuntime(): FileLinksRuntime {
  return inject(fileLinksRuntimeKey, DETACHED_RUNTIME);
}

function documentLocale(): string {
  return (typeof document === 'undefined' ? '' : document.documentElement.lang) || 'zh-CN';
}

/** 大小沿用宿主的存储大小写法，修改时间沿用记录详情的本地化时间写法。 */
export function fileLinkMetaFormat() {
  const locale = documentLocale();
  return {
    size: (bytes: number) => formatStorageBytes(bytes, locale),
    time: (ms: number) => formatHistoryTime(ms, { locale }),
  };
}

/**
 * 一格文件的显示模型：按存储顺序逐个给出状态与文案，另给格子用的“最需要处理的在外面”排序。
 * 读状态会把还没查过的路径排进下一批查询，所以只有真正渲染出来的格子才会去查。
 */
export function useFileLinkItems(value: () => JsonValue | undefined, translate: () => GridTranslateFn | undefined) {
  const runtime = useFileLinksRuntime();
  const text = computed(() => createFileLinkText(translate(), runtime.platform));
  const items = computed<readonly FileLinkPresentation[]>(() =>
    parseFilesValue(value()).map(locator =>
      presentFileLink(locator, runtime.statusOf(locator), text.value, runtime.platform)
    )
  );
  const ordered = computed(() => orderForCell(items.value));
  const hidden = computed(() => summarizeHidden(ordered.value));
  const format = fileLinkMetaFormat();
  return {
    runtime,
    text,
    items,
    first: computed(() => ordered.value[0] ?? null),
    hidden,
    meta: (item: FileLinkPresentation) => metaSegments(item, text.value, format),
  };
}
