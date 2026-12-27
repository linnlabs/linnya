import type { Ref } from 'vue';
import type { BaseFilter, BaseView, BaseViewOrder, BaseWindowRow } from '@plugin/base/shared';
import type { GridCellEditorRegistry } from './cellEditorRegistry';
import type { GridTranslateFn } from './gridMessages';
import type {
  BaseGridColumn,
  BaseGridDateGroupUnit,
  BaseGridRowHeight,
  BaseGridTableSource,
  BaseQueryRowReader,
} from './gridTypes';
import type { GridClipboardWriter, GridCopyLimits } from '../functions/gridClipboard';
import type { GridPasteLimits } from '../functions/gridPasteAndFill';
import type { GridGroupSection } from '../functions/gridGrouping';
import type { computeArithmeticRowWindow } from '../functions/rowPositionMapping';

type GridRowSlot = ReturnType<typeof computeArithmeticRowWindow>['items'][number];

export type GridRenderedRowItem =
  | {
      readonly kind: 'group-header';
      readonly slot: GridRowSlot;
      readonly section: GridGroupSection;
    }
  | {
      readonly kind: 'data';
      readonly slot: GridRowSlot;
      readonly rowNumber: number;
      readonly record: BaseWindowRow | undefined;
    };

export interface GridRuntimeOptions {
  readonly table: Ref<BaseGridTableSource>;
  readonly tableRows: Ref<BaseQueryRowReader>;
  readonly columns: Ref<readonly BaseGridColumn[] | undefined>;
  readonly showAddColumn?: Ref<boolean>;
  readonly hiddenColumns?: Ref<readonly BaseGridColumn[] | undefined>;
  readonly titleColumnId: Ref<string | null>;
  readonly frozenColumnCount?: Ref<number | undefined>;
  /** 正在编辑、可能还没保存完的筛选；缺省时用表数据源当前的筛选。 */
  readonly filter?: Ref<BaseView['filter'] | undefined>;
  readonly groupColumnId?: Ref<string | undefined>;
  readonly groupDateUnit?: Ref<BaseGridDateGroupUnit | undefined>;
  readonly collapsedGroupKeys?: Ref<readonly string[] | undefined>;
  readonly editorRegistry: Ref<GridCellEditorRegistry>;
  readonly rowHeight: Ref<BaseGridRowHeight>;
  readonly bottomInset?: Ref<number>;
  readonly prefetchEnabled: Ref<boolean>;
  readonly clipboardWriter?: Ref<GridClipboardWriter | undefined>;
  readonly copyLimits?: GridCopyLimits;
  readonly pasteLimits?: GridPasteLimits;
  readonly translate?: Ref<GridTranslateFn>;
  readonly onCellWriteConfirmed?: (rowId: string, columnId: string, version: number) => void;
  readonly onOpenCell?: (rowId: string, columnId: string) => void;
  readonly onOpenRowDetail?: (rowId: string) => void;
  readonly onUpdateOrder?: (order: BaseViewOrder) => void;
  readonly onUpdateGroup?: (group: BaseView['group']) => void;
  readonly onUpdateCollapsedGroupKeys?: (keys: readonly string[]) => void;
  readonly onUpdateFrozenColumnCount?: (count: number) => void;
  readonly onFilterByColumn?: (columnId: string) => void;
  readonly onUpdateFilter?: (filter: BaseFilter) => void;
  readonly onManageIngestSource?: (sourceId: string) => void;
  readonly onInsertColumn?: (request: {
    readonly column: BaseGridColumn;
    readonly side: 'left' | 'right';
    readonly anchorEl: HTMLElement;
  }) => void;
  readonly onOpenRowMenuFromHandle?: (
    rowIndex: number,
    record: BaseWindowRow | undefined,
    anchorEl: HTMLElement | null
  ) => void;
}
