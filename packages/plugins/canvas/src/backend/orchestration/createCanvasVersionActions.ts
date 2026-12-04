import { readCanvasDocumentIdentity } from '../features/canvasDocument';
import type { CanvasVersionActionsOptions } from '../definitions/canvasVersionActions';
import { createCanvasVersionRestorationAction } from './createCanvasVersionRestorationAction';
export function createCanvasVersionActions(input: CanvasVersionActionsOptions) {
  function read<T>(documentId: string, query: () => T): T {
    readCanvasDocumentIdentity(input.database, documentId);
    // 老画布可能没有基线，先完成初始化，随后所有版本内容从同一读快照获取。
    input.versions.initialize(documentId);
    return input.database.transaction(query).deferred();
  }
  function list(documentId: string) {
    return read(documentId, () => input.versions.list(documentId));
  }
  function preview(documentId: string, versionId: string) {
    return read(documentId, () => input.versions.preview(documentId, versionId));
  }
  function budget(documentId: string) {
    return read(documentId, () => input.versions.budgetStatus(documentId));
  }
  const restore = createCanvasVersionRestorationAction({ ...input, list });
  return { list, preview, restore, budget };
}
