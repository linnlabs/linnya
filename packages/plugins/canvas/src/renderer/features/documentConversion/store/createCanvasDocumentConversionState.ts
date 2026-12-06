import { shallowReadonly, shallowRef } from 'vue';
import type { CanvasCardId } from '@plugin/canvas/shared';
import type {
  CanvasConversionDeleteTarget,
  CanvasConversionNotice,
  CanvasFolderChoice,
} from '../definitions/canvasDocumentConversion';

/** “保存为文档”面板与结果提示的状态；只做同步写入，读写宿主和画布的流程在 orchestration。 */
export function createCanvasDocumentConversionState() {
  const cardId = shallowRef<CanvasCardId | null>(null),
    name = shallowRef(''),
    folderId = shallowRef<string | null>(null),
    folders = shallowRef<readonly CanvasFolderChoice[]>([]),
    loading = shallowRef(false),
    saving = shallowRef(false),
    error = shallowRef<string | null>(null),
    notice = shallowRef<CanvasConversionNotice | null>(null),
    deleteTarget = shallowRef<CanvasConversionDeleteTarget | null>(null);
  return {
    cardId: shallowReadonly(cardId),
    name: shallowReadonly(name),
    folderId: shallowReadonly(folderId),
    folders: shallowReadonly(folders),
    loading: shallowReadonly(loading),
    saving: shallowReadonly(saving),
    error: shallowReadonly(error),
    notice: shallowReadonly(notice),
    deleteTarget: shallowReadonly(deleteTarget),
    show(id: CanvasCardId, title: string) {
      cardId.value = id;
      name.value = title;
      folderId.value = null;
      folders.value = [];
      loading.value = true;
      saving.value = false;
      error.value = null;
    },
    installFolders(choices: readonly CanvasFolderChoice[], selected: string | null) {
      folders.value = choices;
      folderId.value = selected;
      loading.value = false;
    },
    setName(value: string) {
      name.value = value;
      error.value = null;
    },
    setFolder(value: string | null) {
      folderId.value = value;
      error.value = null;
    },
    startSaving() {
      saving.value = true;
      error.value = null;
    },
    /** 失败只记原因：名称、位置照旧留在面板里，用户改完再存。 */
    fail(message: string) {
      error.value = message;
      loading.value = false;
      saving.value = false;
    },
    close() {
      cardId.value = null;
      loading.value = false;
      saving.value = false;
      error.value = null;
    },
    setNotice(value: CanvasConversionNotice | null) {
      notice.value = value;
    },
    setDeleteTarget(value: CanvasConversionDeleteTarget | null) {
      deleteTarget.value = value;
    },
  };
}
