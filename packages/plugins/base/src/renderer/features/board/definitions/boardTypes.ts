import type { BaseVisibleRowGroups } from '@plugin/base/shared';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import type { BaseWindowRow } from '@plugin/base/shared';
import type {
  BaseGridColumn,
  GridFindToolbarState,
  GridRecordActionId,
  GridUndoToolbarState,
  TableUndoRunResult,
  StatusIconKind,
} from '../../grid';

export interface BaseBoardLane {
  readonly key: SemanticRecordGroupKey;
  readonly keyId: string;
  readonly name: string;
  readonly isEmpty: boolean;
  readonly count: number;
  readonly color?: string | null;
  readonly statusCategory?: StatusIconKind | null;
}

/** 已放下、等待写入确认的一次移动。显示先按移动后的结果走，失败时撤掉即回到原处。 */
export interface BaseBoardPendingMove {
  readonly row: BaseWindowRow;
  readonly sourceLaneKeyId: string;
  readonly sourceIndex: number;
  readonly targetLaneKeyId: string;
  /** 摘掉原卡之后的插入位置。 */
  readonly insertIndex: number;
}

export interface BaseBoardDragState {
  readonly row: BaseWindowRow;
  readonly sourceLaneKeyId: string;
  readonly sourceIndex: number;
  readonly startX: number;
  readonly startY: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
  x: number;
  y: number;
  active: boolean;
  dropLaneKeyId: string | null;
  dropCardIndex: number | null;
  dropPlacement: 'before' | 'after';
}

export interface BaseBoardCardFocusTarget {
  readonly laneKeyId: string;
  readonly cardIndex: number;
}

export interface BaseBoardConfigChange {
  readonly groupColumnId?: string;
  readonly cardColumnIds?: readonly string[];
}

export interface BaseBoardLaneMetrics {
  readonly laneKeyId: string;
  readonly totalCards: number;
  readonly visibleFirst: number;
  readonly visibleLast: number;
  readonly mountedCards: number;
}

export interface BaseBoardExposedHandle {
  scrollLaneToCard(laneKeyId: string, cardIndex: number): void;
  scrollLaneToFraction(laneKeyId: string, fraction: number): void;
  isAllVisibleLanesLoaded(): boolean;
  getLaneMetrics(): readonly BaseBoardLaneMetrics[];
  getLanes(): readonly BaseBoardLane[];
  toggleLaneCollapsed?(laneKeyId: string): void;
  getCollapsedLaneKeys?(): readonly string[];
  startSyntheticDrag(laneKeyId: string, cardIndex: number, targetLaneKeyId: string): boolean;
  cancelSyntheticDrag(): void;
  getVisibleRowGroups(): BaseVisibleRowGroups | undefined;
  getFindState(): GridFindToolbarState;
  openFind(): void;
  closeFind(): void;
  setFindQuery(text: string): void;
  nextFindMatch(): void;
  prevFindMatch(): void;
  focusContent(): void;
  getUndoState(): GridUndoToolbarState;
  undo(): Promise<TableUndoRunResult>;
  redo(): Promise<TableUndoRunResult>;
  runRecordAction?(
    record: { readonly rowId: string; readonly version: number },
    action: GridRecordActionId
  ): Promise<string | null>;
}

export type BaseBoardSelectableColumn = BaseGridColumn & {
  readonly type: 'select' | 'status';
};
