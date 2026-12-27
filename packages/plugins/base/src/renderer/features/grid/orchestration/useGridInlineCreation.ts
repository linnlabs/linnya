import type { JsonValue } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import { nextTick, shallowRef, type Ref } from 'vue';
import type { BaseGridTableSource } from '../definitions/gridTypes';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { findOptionByName } from '../functions/gridColumnMenu';
import {
  executeCreateLinkedRow,
  type CreateLinkedRowRequestPayload,
} from '../functions/gridLinkedRow';
import { waitForSyncedOptionId } from './useInlineOptionCreation';
import type { useGridEditController } from './useGridEditController';
import type { useGridSelectionAndKeyboard } from './useGridSelectionAndKeyboard';
import type { useGridColumnMenu } from './useGridColumnMenu';
import type { useGridColumnLayout } from './useGridColumnLayout';
import type { useTableUndoHistory } from './useTableUndoHistory';

export function useGridInlineCreation(deps: {
  table: Ref<BaseGridTableSource>;
  sourceRef: Ref<BaseGridTableSource['source']>;
  containerIdRef: Ref<string>;
  translate?: Ref<GridTranslateFn>;
  editController: ReturnType<typeof useGridEditController>;
  selectionAndKeyboard: Pick<
    ReturnType<typeof useGridSelectionAndKeyboard>,
    'commitDirectValueAndMove'
  >;
  viewportRef: Ref<HTMLElement | null>;
  columnMenu: Pick<ReturnType<typeof useGridColumnMenu>, 'appendOptionToColumn' | 'showNotice'>;
  columnLayout: Pick<ReturnType<typeof useGridColumnLayout>, 'resolvedColumns' | 'columnById'>;
  undoHistory: Pick<ReturnType<typeof useTableUndoHistory>, 'recordStep'>;
  getRowAtFlatIndex: (index: number) => BaseWindowRow | undefined;
  applyConfirmedWriteUnified: (
    rowId: string,
    columnId: string,
    value: JsonValue,
    version: number
  ) => void;
  refreshActiveRows: () => void;
}) {
  const creatingInlineOption = shallowRef(false);
  const creatingLinkedRow = shallowRef(false);

  async function createLinkedRowInSession(
    payload: CreateLinkedRowRequestPayload
  ): Promise<boolean> {
    const session = deps.editController.session.value;
    if (!session || session.columnType !== 'relation' || creatingLinkedRow.value) return false;
    creatingLinkedRow.value = true;
    try {
      const translate = deps.translate?.value ?? defaultGridMessageTranslate;
      const outcome = await executeCreateLinkedRow({
        table: deps.table.value,
        session,
        targetTableId: payload.targetTableId,
        title: payload.title,
        translate,
        applyConfirmedWrite: deps.applyConfirmedWriteUnified,
        recordUndoStep: step => deps.undoHistory.recordStep(step),
        refreshAfterWrite: () => {
          deps.refreshActiveRows();
        },
      });
      if (!outcome.ok) {
        deps.editController.setSessionError(outcome.message);
        return false;
      }
      deps.editController.cancelEdit();
      void nextTick(() => {
        deps.viewportRef.value?.focus({ preventScroll: true });
      });
      return true;
    } catch (error) {
      const translate = deps.translate?.value ?? defaultGridMessageTranslate;
      const reason = error instanceof Error && error.message.trim() ? error.message.trim() : '';
      deps.editController.setSessionError(
        reason
          ? formatGridMessage(translate, 'base.grid.edit.submitFailed', {
              reason: resolveGridText(translate, reason),
            })
          : formatGridMessage(translate, 'base.grid.edit.submitUnknownError')
      );
      return false;
    } finally {
      creatingLinkedRow.value = false;
    }
  }

  async function createInlineOption(rawName: string): Promise<boolean> {
    const session = deps.editController.session.value;
    if (!session || creatingInlineOption.value) return false;
    const liveCol = deps.columnLayout.columnById.value.get(session.columnId) ?? session.column;
    if (!liveCol) return false;
    const trimmed = rawName.trim();
    if (!trimmed) return false;

    const existing = findOptionByName(liveCol.options, trimmed);
    if (existing?.id) {
      if (session.columnType === 'multi_select') {
        const cur = Array.isArray(session.draftValue)
          ? session.draftValue.filter((id): id is string => typeof id === 'string')
          : [];
        if (!cur.includes(existing.id)) {
          deps.editController.setDraftValue([...cur, existing.id]);
        }
        deps.editController.setFilterQuery('');
        return true;
      }
      await deps.selectionAndKeyboard.commitDirectValueAndMove(existing.id, 'enter');
      return true;
    }

    const snapshotRowIndex = session.rowIndex;
    const snapshotRowId = session.rowId;
    const snapshotColId = session.columnId;
    const snapshotColType = session.columnType;
    const snapshotVersion = session.expectedVersion;
    const snapshotValue = session.initialValue;
    const snapshotMultiIds = Array.isArray(session.draftValue)
      ? session.draftValue.filter((id): id is string => typeof id === 'string')
      : [];

    creatingInlineOption.value = true;
    try {
      const appended = await deps.columnMenu.appendOptionToColumn(liveCol, trimmed);
      if (!appended.ok) {
        deps.editController.setSessionError(appended.message);
        return false;
      }

      const readOptionIdNow = (): string | null => {
        const col = deps.columnLayout.columnById.value.get(snapshotColId);
        const found = findOptionByName(col?.options, trimmed);
        return typeof found?.id === 'string' && found.id.length > 0 ? found.id : null;
      };

      // 先看是否已同步更新（开发页 / 立即回写宿主）。
      let createdId = readOptionIdNow();
      if (!createdId) {
        await nextTick();
        createdId = readOptionIdNow();
      }

      if (createdId && deps.editController.session.value?.rowId === snapshotRowId) {
        if (snapshotColType === 'multi_select') {
          const nextIds = snapshotMultiIds.includes(createdId)
            ? snapshotMultiIds
            : [...snapshotMultiIds, createdId];
          deps.editController.setDraftValue(nextIds);
          deps.editController.setFilterQuery('');
          return true;
        }
        await deps.selectionAndKeyboard.commitDirectValueAndMove(createdId, 'enter');
        return true;
      }

      // 正式页在编辑会话开启期间可能暂缓重读布局：先结束当前会话放行布局刷新，再等待新选项 ID 落位并写入/重开。
      if (deps.editController.session.value?.rowId === snapshotRowId) {
        deps.editController.cancelEdit();
      }

      createdId = await waitForSyncedOptionId({
        getOptions: () => deps.columnLayout.columnById.value.get(snapshotColId)?.options,
        watchSource: deps.columnLayout.resolvedColumns,
        optionName: trimmed,
      });

      if (!createdId) {
        const translate = deps.translate?.value ?? defaultGridMessageTranslate;
        deps.columnMenu.showNotice(
          formatGridMessage(translate, 'base.grid.choice.createOptionSyncFailed'),
          true
        );
        return false;
      }

      const updatedCol = deps.columnLayout.columnById.value.get(snapshotColId);
      if (snapshotColType === 'multi_select') {
        const nextIds = snapshotMultiIds.includes(createdId)
          ? snapshotMultiIds
          : [...snapshotMultiIds, createdId];
        if (
          updatedCol &&
          deps.editController.startEdit({ rowIndex: snapshotRowIndex, column: updatedCol })
        ) {
          deps.editController.setDraftValue(nextIds);
          deps.editController.setFilterQuery('');
          return true;
        }
        const liveRow = deps.getRowAtFlatIndex(snapshotRowIndex);
        const receipt = await deps.sourceRef.value.writeCell({
          containerId: deps.containerIdRef.value,
          rowId: snapshotRowId,
          columnId: snapshotColId,
          expectedVersion: liveRow?.version ?? snapshotVersion,
          value: nextIds,
          expectedValue: snapshotValue,
        });
        if (receipt.ok) {
          deps.applyConfirmedWriteUnified(
            snapshotRowId,
            snapshotColId,
            nextIds,
            receipt.result.version
          );
          return true;
        }
        return false;
      }

      const liveRow = deps.getRowAtFlatIndex(snapshotRowIndex);
      const receipt = await deps.sourceRef.value.writeCell({
        containerId: deps.containerIdRef.value,
        rowId: snapshotRowId,
        columnId: snapshotColId,
        expectedVersion: liveRow?.version ?? snapshotVersion,
        value: createdId,
        expectedValue: snapshotValue,
      });
      if (receipt.ok) {
        deps.applyConfirmedWriteUnified(
          snapshotRowId,
          snapshotColId,
          createdId,
          receipt.result.version
        );
        deps.refreshActiveRows();
        return true;
      }
      return false;
    } finally {
      creatingInlineOption.value = false;
    }
  }

  return { creatingInlineOption, creatingLinkedRow, createInlineOption, createLinkedRowInSession };
}
