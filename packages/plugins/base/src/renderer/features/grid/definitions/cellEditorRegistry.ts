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
  | 'image'
  | 'file'
  | 'rating'
  | 'color'
  | 'phone'
  | 'email';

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
 * 纯文字出口通过 `presentationText` 读取结构化格的显示文字，关系标签直接取逐项目标。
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
  /**
   * 复制出去的文字，省略时与 formatDisplay 相同。显示会丢掉原值的格式在这里换成能粘回原值的写法：
   * 相对日期（“今天”过了今天就不是原值）复制成长格式，大数缩写复制成完整数字。
   */
  formatCopy?(value: JsonValue | undefined, context?: GridCellDisplayContext): string;
  toDraft(value: JsonValue | undefined, context?: GridCellDisplayContext): string;
  parseDraft(draft: string, context?: GridCellParseContext): GridCellParseResult;
  parsePaste?(text: string, context?: GridCellParseContext): GridCellParseResult;
  /**
   * 格子显示里可直接点选取值的部件（例如评分的星）。点中返回要写入的值（null 清格），
   * 没点中返回 undefined，交回网格按普通选中处理。
   */
  resolveClickValue?(target: Element, current: JsonValue | undefined): JsonValue | undefined;
  /** 这个值现在是否画出了上面那种可点选的部件；画着时双击不进编辑框。 */
  offersClickValues?(value: JsonValue | undefined, column: BaseGridColumn): boolean;
}

export type GridCellEditorRegistry = Readonly<
  Partial<Record<BaseColumnTypeId, GridCellEditorRegistration>>
>;
