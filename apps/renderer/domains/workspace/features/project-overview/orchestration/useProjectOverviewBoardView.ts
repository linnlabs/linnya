import type { NotificationStore } from '@/app/notification';
import { computed, ref, watch, type Ref } from 'vue';
import type { ProjectOverviewField } from '@app/schemas';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { ProjectOverviewRow, ProjectOverviewView, ProjectOverviewViewKind } from '../definitions/projectOverview';
import {
  availableBoardGroupFields,
  boardCardOptionId,
  chooseBoardGroupFieldId,
  groupProjectOverviewBoard,
  isProjectOverviewBoardEmpty,
} from '../functions/projectOverviewBoard';
import { setProjectField } from '../infrastructure/projectOverviewGateway';
import { useProjectOverviewBoardOverrides } from './useProjectOverviewBoardOverrides';

/** 看板写入失败时的提示文字由页面按当前语言给出。 */
export interface ProjectOverviewBoardMessages {
  readonly unset: () => string;
  readonly moveConflict: () => string;
  readonly moveFailed: (value: string, message: string) => string;
}

/**
 * 文件页的看板布局：表格 / 看板切换、按单选字段分列、拖动改值，以及看板卡片的侧边预览。
 * 布局本身（view）归页面持有，因为保存的筛选要一起读写它；这里只负责看板的流程。
 */
export function useProjectOverviewBoardView(input: {
  readonly projectId: Readonly<Ref<string>>;
  readonly page: Readonly<Ref<string>>;
  readonly view: Ref<ProjectOverviewView>;
  readonly fields: Readonly<Ref<readonly ProjectOverviewField[]>>;
  /** 筛选、排序之后的文档：看板只展示这些。 */
  readonly rows: Readonly<Ref<readonly ProjectOverviewRow[]>>;
  /** 本项目全部文档，按 ID 取：预览抽屉打开的文档被筛掉后仍能显示。 */
  readonly rowsById: Readonly<Ref<ReadonlyMap<string, ProjectOverviewRow>>>;
  readonly refreshDocuments: (documentIds: readonly string[]) => Promise<void>;
  readonly notifications: Pick<NotificationStore, 'show'>;
  readonly messages: ProjectOverviewBoardMessages;
}) {
  const allRows = computed(() => [...input.rowsById.value.values()]);
  // 分列菜单只列本项目文档用到（或当前已选）的可写单选字段，不受当前筛选影响。
  const groupFields = computed(() => availableBoardGroupFields(input.fields.value, input.view.value.groupBy, allRows.value));
  const groupFieldOptions = computed<CustomSelectOption<string>[]>(() => groupFields.value.map(field => ({ value: field.id, text: field.name })));
  const boardField = computed(() => groupFields.value.find(field => field.id === input.view.value.groupBy) ?? null);

  // 第一次切到看板时自动选一个本项目文档用到的单选字段，见 chooseBoardGroupFieldId。
  function setViewKind(next: ProjectOverviewViewKind): void {
    if (next === 'table') {
      input.view.value = { kind: 'table', groupBy: null };
      return;
    }
    input.view.value = {
      kind: 'board',
      groupBy: chooseBoardGroupFieldId(groupFields.value, input.view.value.groupBy, allRows.value),
    };
  }

  function setGroupBy(id: string): void {
    input.view.value = { kind: 'board', groupBy: id };
  }

  // 看板拖动：先在界面上挪过去，写入成功后补读这份文档、读到新值再撤掉；失败时挪回并说明原因。
  const { overrides, place } = useProjectOverviewBoardOverrides(input.projectId);
  const board = computed(() => (boardField.value === null
    ? { lanes: [], excluded: 0 }
    : groupProjectOverviewBoard(input.rows.value, boardField.value, input.messages.unset(), overrides.value)));
  const boardIsEmpty = computed(() => isProjectOverviewBoardEmpty(board.value.lanes));

  async function moveCard(row: ProjectOverviewRow, optionId: string | null): Promise<void> {
    const field = boardField.value;
    if (!field) return;
    const releaseOverride = place(row.documentId, optionId);
    const valueName = optionId === null
      ? input.messages.unset()
      : field.options.find(option => option.id === optionId)?.name ?? optionId;
    try {
      const result = await setProjectField({
        project_id: input.projectId.value,
        document_id: row.documentId,
        field_id: field.id,
        value: optionId,
        expected_revision: row.fieldRevision,
      });
      if (!result.ok) {
        input.notifications.show(result.code === 'revision_conflict'
          ? input.messages.moveConflict()
          : input.messages.moveFailed(valueName, result.message), 'error');
        releaseOverride();
      }
    } catch (error: unknown) {
      console.error('[ProjectOverview] 看板改值失败:', error);
      input.notifications.show(input.messages.moveFailed(valueName, error instanceof Error ? error.message : String(error)), 'error');
      releaseOverride();
    }
    // 成功与否都补读：成功拿到新版本，失败（如版本冲突）拿到当前值。写入成功的挪动保留到读到新值，
    // 补读失败时不丢，别的文档变化也不会清掉它。
    void input.refreshDocuments([row.documentId]).then(releaseOverride);
  }

  // 侧边预览抽屉：点开卡片时只读预览正文，可就地改分列字段、Esc 退回或打开完整编辑器。
  const peekDocumentId = ref<string | null>(null);
  const peekRow = computed(() => (
    peekDocumentId.value === null ? null : input.rowsById.value.get(peekDocumentId.value) ?? null
  ));
  const peekFieldOptionId = computed<string | null>(() => {
    const row = peekRow.value;
    const field = boardField.value;
    return row && field ? boardCardOptionId(row, field, overrides.value) : null;
  });

  function openPeek(row: ProjectOverviewRow): void {
    peekDocumentId.value = row.documentId;
  }

  function closePeek(): void {
    peekDocumentId.value = null;
  }

  function setPeekFieldValue(optionId: string | null): void {
    const row = peekRow.value;
    if (!row) return;
    void moveCard(row, optionId);
  }

  // 换项目、离开文件页或换成表格时预览都不再对应眼前的看板，一律关掉。
  watch([input.projectId, input.page, () => input.view.value.kind], () => {
    peekDocumentId.value = null;
  });

  return {
    groupFieldOptions,
    boardField,
    setViewKind,
    setGroupBy,
    board,
    boardIsEmpty,
    moveCard,
    peekRow,
    peekFieldOptionId,
    openPeek,
    closePeek,
    setPeekFieldValue,
  };
}
