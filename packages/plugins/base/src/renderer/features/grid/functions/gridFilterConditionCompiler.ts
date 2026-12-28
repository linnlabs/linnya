import { semanticInstantMillis } from '@app/schemas';
import {
  dateStorageOf,
  BASE_COLUMN_QUERY_CAPABILITIES,
  BASE_COLUMN_STORAGE,
  isNumberStorageColumn,
} from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type {
  CompileFilterDraftResult,
  CompileFilterEntryResult,
  GridFilterDraftRow,
} from '../definitions/gridFilterDraft';
import {
  parseDateCellInput,
  parseDateTimeCellInput,
  parseInstantToLocalDate,
} from './cellValueParsing';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
} from './cellEditorRegistrations';

/**
 * 数字存储的列按格子的写法解析筛选值：百分比输入 25 比较 0.25，货币认 ¥1,234，编号认 HT-0012。
 * 这样筛选框里写的和格子里看到的是同一种写法。
 */
function parseColumnNumber(column: BaseGridColumn, text: string) {
  return resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, column.type).parseDraft(
    text,
    { column }
  );
}
import {
  parseRelativeDatePeriodFromOperator,
  supportsRelativeDateFilter,
  isRollingRelativeDatePeriod,
} from './gridViewQuery';

/**
 * 统一编译单条筛选草稿（普通条件或相对日期条件）。
 */
export function compileFilterDraftEntry(
  draft: GridFilterDraftRow,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): CompileFilterEntryResult {
  const relPeriod = parseRelativeDatePeriodFromOperator(draft.kind);
  if (relPeriod) {
    if (!column || !supportsRelativeDateFilter(column.type)) {
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
      };
    }
    if (isRollingRelativeDatePeriod(relPeriod)) {
      const raw = draft.relativeDaysText.trim();
      if (!/^\d+$/.test(raw)) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.rel.invalidDays'),
        };
      }
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.rel.invalidDays'),
        };
      }
      return {
        ok: true,
        target: 'relativeDate',
        condition: { fieldId: column.id, period: relPeriod, days: parsed },
      };
    }
    return {
      ok: true,
      target: 'relativeDate',
      condition: { fieldId: column.id, period: relPeriod },
    };
  }
  const termResult = compileFilterDraftToCondition(draft, column, translate);
  if (!termResult.ok) return termResult;
  return { ok: true, target: 'term', condition: termResult.condition };
}

/**
 * 严格按共享 `BASE_COLUMN_QUERY_CAPABILITIES` 与后端 `validateRecordCondition` 合同校验草稿行，
 * 只有完全合法的条件才输出为 `SemanticRecordCondition`，避免向后端发出 `invalid_query`。
 */
export function compileFilterDraftToCondition(
  draft: GridFilterDraftRow,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): CompileFilterDraftResult {
  if (!column) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
  }
  if (parseRelativeDatePeriodFromOperator(draft.kind) !== null) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
  }
  const { comparisons } = BASE_COLUMN_QUERY_CAPABILITIES[column.type];
  const termKind = comparisons.find(kind => kind === draft.kind);
  if (!termKind) {
    return { ok: false, message: formatGridMessage(translate, 'base.grid.filter.incompleteHint') };
  }

  switch (termKind) {
    case 'empty':
    case 'not_empty':
      return { ok: true, condition: { kind: termKind, fieldId: column.id } };

    case 'due':
      return {
        ok: true,
        condition: { kind: 'due', fieldId: column.id, asOf: Math.round(draft.asOfMs) },
      };

    case 'checked':
      return {
        ok: true,
        condition: { kind: 'checked', fieldId: column.id, value: draft.boolValue },
      };

    case 'contains':
    case 'not_contains': {
      if (draft.textValue.length === 0) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
        };
      }
      return {
        ok: true,
        condition: { kind: termKind, fieldId: column.id, value: draft.textValue },
      };
    }

    case 'equals':
    case 'not_equals':
    case 'gt':
    case 'lt': {
      if (column.type === 'checkbox') {
        if (termKind !== 'equals') {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'equals', fieldId: column.id, value: draft.boolValue },
        };
      }
      if (BASE_COLUMN_STORAGE[column.type] === 'text' || BASE_COLUMN_STORAGE[column.type] === 'url') {
        if (draft.textValue.length === 0) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: draft.textValue },
        };
      }
      if (isNumberStorageColumn(column.type)) {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseColumnNumber(column, draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'number') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: parsed.value },
        };
      }
      if (dateStorageOf(column.type) === 'date') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseDateCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'string') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: parsed.value },
        };
      }
      if (dateStorageOf(column.type) === 'datetime') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseDateTimeCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'string') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: parsed.value },
        };
      }
      if (column.type === 'recurrence') {
        if (!draft.textValue.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const parsed = parseDateTimeCellInput(draft.textValue);
        if (!parsed.ok || typeof parsed.value !== 'string') {
          return {
            ok: false,
            message: parsed.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, parsed.message),
          };
        }
        const date = parseInstantToLocalDate(parsed.value);
        if (!date || !Number.isSafeInteger(date.getTime())) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.validation.invalidDateTime'),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: Math.round(date.getTime()) },
        };
      }
      if (column.type === 'select' || column.type === 'status') {
        const chosen = draft.optionIds[0];
        const valid =
          typeof chosen === 'string' && Boolean(column.options?.some(opt => opt.id === chosen));
        if (!valid) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.selectOptionsPlaceholder'),
          };
        }
        return {
          ok: true,
          condition: { kind: termKind, fieldId: column.id, value: chosen },
        };
      }
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
      };
    }

    case 'between': {
      if (isNumberStorageColumn(column.type)) {
        if (!draft.minText.trim() || !draft.maxText.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const minRes = parseColumnNumber(column, draft.minText);
        const maxRes = parseColumnNumber(column, draft.maxText);
        if (!minRes.ok || typeof minRes.value !== 'number') {
          return {
            ok: false,
            message: minRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, minRes.message),
          };
        }
        if (!maxRes.ok || typeof maxRes.value !== 'number') {
          return {
            ok: false,
            message: maxRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, maxRes.message),
          };
        }
        if (minRes.value > maxRes.value) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.invalidBetween'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'between', fieldId: column.id, min: minRes.value, max: maxRes.value },
        };
      }
      if (dateStorageOf(column.type) === 'date') {
        if (!draft.minText.trim() || !draft.maxText.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const minRes = parseDateCellInput(draft.minText);
        const maxRes = parseDateCellInput(draft.maxText);
        if (!minRes.ok || typeof minRes.value !== 'string') {
          return {
            ok: false,
            message: minRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, minRes.message),
          };
        }
        if (!maxRes.ok || typeof maxRes.value !== 'string') {
          return {
            ok: false,
            message: maxRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, maxRes.message),
          };
        }
        if (minRes.value > maxRes.value) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.invalidBetween'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'between', fieldId: column.id, min: minRes.value, max: maxRes.value },
        };
      }
      if (dateStorageOf(column.type) === 'datetime') {
        if (!draft.minText.trim() || !draft.maxText.trim()) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
          };
        }
        const minRes = parseDateTimeCellInput(draft.minText);
        const maxRes = parseDateTimeCellInput(draft.maxText);
        if (!minRes.ok || typeof minRes.value !== 'string') {
          return {
            ok: false,
            message: minRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, minRes.message),
          };
        }
        if (!maxRes.ok || typeof maxRes.value !== 'string') {
          return {
            ok: false,
            message: maxRes.ok
              ? formatGridMessage(translate, 'base.grid.filter.incompleteHint')
              : resolveGridText(translate, maxRes.message),
          };
        }
        const minMs = semanticInstantMillis(minRes.value);
        const maxMs = semanticInstantMillis(maxRes.value);
        if (minMs === null || maxMs === null) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.validation.invalidDateTime'),
          };
        }
        if (minMs > maxMs) {
          return {
            ok: false,
            message: formatGridMessage(translate, 'base.grid.filter.invalidBetween'),
          };
        }
        return {
          ok: true,
          condition: { kind: 'between', fieldId: column.id, min: minRes.value, max: maxRes.value },
        };
      }
      return {
        ok: false,
        message: formatGridMessage(translate, 'base.grid.filter.incompleteHint'),
      };
    }

    case 'any_of':
    case 'none_of': {
      const validIds = new Set(
        (column.options ?? [])
          .map(opt => opt.id)
          .filter((id): id is string => typeof id === 'string')
      );
      const selected = Array.from(new Set(draft.optionIds.filter(id => validIds.has(id))));
      if (selected.length === 0) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.selectOptionsPlaceholder'),
        };
      }
      return {
        ok: true,
        condition: { kind: termKind, fieldId: column.id, optionIds: selected },
      };
    }

    case 'references': {
      const targetId = draft.targetId.trim();
      if (!targetId) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.selectTargetPlaceholder'),
        };
      }
      return {
        ok: true,
        condition: {
          kind: 'references',
          fieldId: column.id,
          target: { kind: draft.targetKind, id: targetId },
        },
      };
    }

    case 'actor_is': {
      if (draft.actorKind !== 'user' && draft.actorKind !== 'agent') {
        return {
          ok: true,
          condition: { kind: 'actor_is', fieldId: column.id, actor: { kind: draft.actorKind } },
        };
      }
      const actorId = draft.actorId.trim();
      if (!actorId) {
        return {
          ok: false,
          message: formatGridMessage(translate, 'base.grid.filter.selectAssigneePlaceholder'),
        };
      }
      return {
        ok: true,
        condition: {
          kind: 'actor_is',
          fieldId: column.id,
          actor: { kind: draft.actorKind, id: actorId },
        },
      };
    }
  }
}
