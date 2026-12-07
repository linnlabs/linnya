import type { JsonValue } from '@app/schemas';
import type { BaseColumnTypeId } from '@plugin/base/shared';
import type { GridTranslateFn } from './gridMessages';
import type { BaseGridColumn } from './gridTypes';

export type GridCellParseResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly message: string };

export type GridCellInteractionMode = 'inline-text' | 'checkbox-toggle' | 'popover';

export type GridCellDisplayKind =
  | 'text'
  | 'number'
  | 'checkbox'
  | 'url'
  | 'date'
  | 'datetime'
  | 'select'
  | 'multi_select'
  | 'status'
  | 'relation'
  | 'assignee'
  | 'recurrence'
  | 'image';

export interface GridCellDisplayContext {
  readonly column?: BaseGridColumn;
  readonly presentationText?: string;
  readonly translate?: GridTranslateFn;
}

export interface GridCellParseContext {
  readonly column?: BaseGridColumn;
  readonly translate?: GridTranslateFn;
}

/**
 * 网格单格展示与就地编辑的列类型登记项。
 * 网格本身不按列类型写分支，新列类型只向登记表追加登记项；
 * `formatDisplay` / `toDraft` / `parseDraft` 的上下文参数均可选，保持与宿主结构化展示包装器兼容。
 */
export interface GridCellEditorRegistration {
  readonly typeId: BaseColumnTypeId;
  readonly align: 'left' | 'right';
  readonly numeric: boolean;
  readonly inputMode: 'text' | 'decimal';
  readonly editable: boolean;
  readonly supportsMultiline?: boolean;
  readonly interactionMode?: GridCellInteractionMode;
  readonly displayKind?: GridCellDisplayKind;
  readonly allowDirectType?: boolean;
  formatDisplay(value: JsonValue | undefined, context?: GridCellDisplayContext): string;
  toDraft(value: JsonValue | undefined, context?: GridCellDisplayContext): string;
  parseDraft(draft: string, context?: GridCellParseContext): GridCellParseResult;
  parsePaste?(text: string, context?: GridCellParseContext): GridCellParseResult;
}

export type GridCellEditorRegistry = Readonly<
  Partial<Record<BaseColumnTypeId, GridCellEditorRegistration>>
>;
