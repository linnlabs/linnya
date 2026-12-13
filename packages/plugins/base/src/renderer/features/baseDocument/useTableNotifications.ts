import { onMounted, onScopeDispose, shallowRef, watch, type ShallowRef } from 'vue';
import { RECORD_NOTIFICATION_ROW_LIMIT } from '@app/schemas/semantic-field-values';
import { errorToString } from '@linnya/foundation';
import { subscribeWorkspaceMutations } from '@plugin/renderer/workspaceRuntime';
import type { BaseTableChange } from '../../../shared/definitions/rowWindow';
import type { BaseLayout } from '../../../shared/features/baseDocument/layout';
import { subscribeRendererTable } from '../rowWindowTransport';
import { readTableLayout } from './openedTable';

// 只有工作区改名通知带有精确的文档身份，行通道的关系变动仍覆盖所有目标。
type TableNotification = BaseTableChange & { readonly renamedDocuments?: readonly string[] };

export function useTableNotifications(
  document: ShallowRef<{ documentId: string; layout: BaseLayout } | null>,
  rowsChanged: (change: BaseTableChange) => void,
  relationsChanged: (renamedDocuments?: readonly string[]) => void,
  windowChanged: () => void,
  reviewsDocument: (id: string) => boolean,
  recordCommitted: () => void
) {
  const reloadError = shallowRef('');
  let generation = 0;
  let editing = false;
  let refreshRowsAfterLayout = false;
  let pending: TableNotification | undefined;
  const empty = { rows: [], definitionChanged: false, relationTargetsChanged: false } as const;
  async function reloadLayout() {
    const doc = document.value;
    if (!doc) return;
    const request = ++generation;
    try {
      const layout = await readTableLayout(doc.documentId);
      if (generation !== request || document.value?.documentId !== doc.documentId) return;
      if (editing) {
        receive({ ...empty, definitionChanged: true });
        return;
      }
      const previous = document.value.layout;
      const fieldDefinitionsChanged = JSON.stringify(previous.columns) !== JSON.stringify(layout.columns);
      if (JSON.stringify(previous) !== JSON.stringify(layout)) {
        document.value = { documentId: doc.documentId, layout };
      }
      if (fieldDefinitionsChanged || refreshRowsAfterLayout) {
        refreshRowsAfterLayout = false;
        windowChanged();
      }
      reloadError.value = '';
    } catch (error) {
      if (request === generation) reloadError.value = errorToString(error);
    }
  }
  function receive(change: TableNotification) {
    if (editing) {
      const merged = new Map((pending?.rows ?? []).map(row => [row.rowId, row]));
      for (const row of change.rows ?? []) merged.set(row.rowId, row);
      pending = {
        rows:
          pending?.rows === null ||
          change.rows === null ||
          merged.size > RECORD_NOTIFICATION_ROW_LIMIT
            ? null
            : [...merged.values()],
        definitionChanged: Boolean(pending?.definitionChanged || change.definitionChanged),
        relationTargetsChanged: Boolean(
          pending?.relationTargetsChanged || change.relationTargetsChanged
        ),
        renamedDocuments: [...(pending?.renamedDocuments ?? []), ...(change.renamedDocuments ?? [])],
      };
      return;
    }
    if (change.relationTargetsChanged) relationsChanged();
    else if (change.renamedDocuments?.length) relationsChanged(change.renamedDocuments);
    const hasRowChanges = change.rows === null || change.rows.length > 0;
    if (change.definitionChanged) {
      refreshRowsAfterLayout ||= hasRowChanges;
      void reloadLayout();
    } else if (hasRowChanges) rowsChanged(change);
  }
  function setEditing(value: boolean) {
    editing = value;
    if (!value && pending) {
      const change = pending;
      pending = undefined;
      receive(change);
    }
  }
  let stopWorkspace: (() => void) | undefined;
  onMounted(() => {
    watch(
      () => document.value?.documentId,
      (id, _, cleanup) => {
        generation++;
        pending = undefined;
        editing = false;
        refreshRowsAfterLayout = false;
        if (!id) return;
        // 登记后补读快照，覆盖文件打开与订阅建立之间已提交的字段和值。
        cleanup(
          subscribeRendererTable(
            id,
            change => {
              if (change.definitionChanged || change.rows === null || change.rows.length)
                recordCommitted();
              receive(change);
            },
            error => {
              if (document.value?.documentId === id) reloadError.value = errorToString(error);
            },
            () => {
              // 初次登记与打开之间若有写入，审阅和布局分别读取最新快照。
              recordCommitted();
              receive({ ...empty, rows: null, definitionChanged: true });
            }
          )
        );
      },
      { immediate: true, flush: 'sync' }
    );
    stopWorkspace = subscribeWorkspaceMutations(event => {
      if (event.type === 'workspace.document.updated') {
        // 产出改稿不会推进任务行版本，需让已打开的审核窗口重取交付投影。
        const own = event.documentId === document.value?.documentId;
        const output = reviewsDocument(event.documentId);
        if (own || output) receive({ ...empty, definitionChanged: own, rows: output ? null : [] });
      } else if (event.type === 'workspace.node.renamed') {
        receive({ ...empty, renamedDocuments: [event.nodeId] });
      } else if (
        event.type === 'workspace.node.deleted' ||
        event.type === 'workspace.node.transferred' ||
        event.type === 'workspace.node.created'
      )
        receive({ ...empty, relationTargetsChanged: true });
    });
  });
  onScopeDispose(() => {
    generation++;
    stopWorkspace?.();
  });
  return { reloadLayout, reloadError, setEditing, clearReloadError: () => { reloadError.value = ''; } };
}
