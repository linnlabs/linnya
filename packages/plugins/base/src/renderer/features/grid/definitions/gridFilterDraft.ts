import type { SemanticRecordCondition } from '@app/schemas/semantic-field-values';
import type { BaseRelativeDateCondition } from '@plugin/base/shared';
import type { GridFilterOperator } from '../functions/gridViewQuery';

export interface GridFilterDraftRow {
  readonly id: string;
  readonly fieldId: string;
  readonly kind: GridFilterOperator;
  readonly textValue: string;
  readonly minText: string;
  readonly maxText: string;
  readonly boolValue: boolean;
  readonly optionIds: readonly string[];
  readonly targetKind: 'record' | 'document';
  readonly targetId: string;
  readonly actorKind: 'user' | 'agent' | 'external' | 'automation' | 'plugin';
  readonly actorId: string;
  readonly asOfMs: number;
  readonly relativeDaysText: string;
}

export type CompileFilterDraftResult =
  | { readonly ok: true; readonly condition: SemanticRecordCondition }
  | { readonly ok: false; readonly message: string };

export type CompileFilterEntryResult =
  | { readonly ok: true; readonly target: 'term'; readonly condition: SemanticRecordCondition }
  | {
      readonly ok: true;
      readonly target: 'relativeDate';
      readonly condition: BaseRelativeDateCondition;
    }
  | { readonly ok: false; readonly message: string };
