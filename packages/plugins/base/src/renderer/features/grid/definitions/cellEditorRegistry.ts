import type { JsonValue } from '@app/schemas';
import type { BaseColumnTypeId } from '@plugin/base/shared';

export type GridCellParseResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly message: string };

/**
 * 网格单格展示与就地编辑的列类型登记项。
 * 网格本身不按列类型写分支，新列类型只向登记表追加登记项。
 */
export interface GridCellEditorRegistration {
  readonly typeId: BaseColumnTypeId;
  readonly align: 'left' | 'right';
  readonly numeric: boolean;
  readonly inputMode: 'text' | 'decimal';
  readonly editable: boolean;
  readonly supportsMultiline?: boolean;
  formatDisplay(value: JsonValue | undefined): string;
  toDraft(value: JsonValue | undefined): string;
  parseDraft(draft: string): GridCellParseResult;
}

export type GridCellEditorRegistry = Readonly<
  Partial<Record<BaseColumnTypeId, GridCellEditorRegistration>>
>;
