import type { JsonValue } from '@app/schemas';
import type { BaseColumnTypeId } from '@plugin/base/shared';
import type {
  GridCellDisplayContext,
  GridCellEditorRegistration,
  GridCellEditorRegistry,
  GridCellParseResult,
} from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import {
  formatDateTimeDisplay,
  parseActorValue,
  parseAssetsValue,
  parseCheckboxCellInput,
  parseDateCellInput,
  parseDateTimeCellInput,
  parseMultiSelectCellInput,
  parseNumberCellInput,
  parseRelationValue,
  parseSelectCellInput,
  parseStructuredPasteInput,
  parseUrlCellInput,
} from './cellValueParsing';
import { formatNumberWithColumnFormat } from './numberFormat';
import { fileLinkPath, parseFileLinkPaths } from '../../../../shared/features/fileLinks/fileLinkPaths';
import { createFileLinkText, currentFileManagerPlatform, parseFilesValue } from '../../fileLinks';
import {
  autonumberCellEditorRegistration,
  colorCellEditorRegistration,
  currencyCellEditorRegistration,
  emailCellEditorRegistration,
  percentCellEditorRegistration,
  phoneCellEditorRegistration,
  ratingCellEditorRegistration,
} from './displayColumnRegistrations';

function stringifyFallback(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

function resolveOptionLabel(
  value: JsonValue | undefined,
  context?: GridCellDisplayContext
): string {
  if (context?.presentationText) return context.presentationText;
  if (typeof value !== 'string' || value.length === 0) return '';
  const matched = context?.column?.options?.find(opt => opt.id === value);
  return matched ? matched.name : value;
}

function resolveMultiOptionLabels(
  value: JsonValue | undefined,
  context?: GridCellDisplayContext
): string {
  if (context?.presentationText) return context.presentationText;
  if (!Array.isArray(value) || value.length === 0) return '';
  const options = context?.column?.options ?? [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.length > 0)
    .map(id => options.find(opt => opt.id === id)?.name ?? id)
    .join('、');
}

export const textCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'text',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  supportsMultiline: true,
  interactionMode: 'inline-text',
  displayKind: 'text',
  allowDirectType: true,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    return stringifyFallback(value);
  },
  toDraft: stringifyFallback,
  parseDraft(draft) {
    return { ok: true, value: draft };
  },
  parsePaste(text) {
    return { ok: true, value: text };
  },
};

export const numberCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'number',
  align: 'right',
  numeric: true,
  inputMode: 'decimal',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'number',
  allowDirectType: true,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    if (value === undefined || value === null) return '';
    if (typeof value === 'number') {
      return formatNumberWithColumnFormat(value, context?.column);
    }
    return stringifyFallback(value);
  },
  toDraft(value) {
    if (value === undefined || value === null) return '';
    return typeof value === 'number' ? String(value) : stringifyFallback(value);
  },
  parseDraft: parseNumberCellInput,
  parsePaste: parseNumberCellInput,
};

export const dateCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'date',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'date',
  allowDirectType: true,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    return typeof value === 'string' ? value : '';
  },
  toDraft(value) {
    return typeof value === 'string' ? value : '';
  },
  parseDraft: parseDateCellInput,
  parsePaste: parseDateCellInput,
};

export const dateTimeCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'datetime',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'datetime',
  allowDirectType: true,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    return formatDateTimeDisplay(value);
  },
  toDraft: formatDateTimeDisplay,
  parseDraft: parseDateTimeCellInput,
  parsePaste: parseDateTimeCellInput,
};

export const checkboxCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'checkbox',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'checkbox-toggle',
  displayKind: 'checkbox',
  allowDirectType: false,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    const translate = context?.translate ?? defaultGridMessageTranslate;
    if (value === true) return formatGridMessage(translate, 'base.grid.checkbox.yes');
    if (value === false) return formatGridMessage(translate, 'base.grid.checkbox.no');
    return '';
  },
  toDraft(value, context) {
    return this.formatDisplay(value, context);
  },
  parseDraft: parseCheckboxCellInput,
  parsePaste: parseCheckboxCellInput,
};

export const urlCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'url',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'inline-text',
  displayKind: 'url',
  allowDirectType: true,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    return typeof value === 'string' ? value : '';
  },
  toDraft(value) {
    return typeof value === 'string' ? value : '';
  },
  parseDraft: parseUrlCellInput,
  parsePaste: parseUrlCellInput,
};

export const selectCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'select',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'select',
  allowDirectType: true,
  formatDisplay: resolveOptionLabel,
  toDraft: resolveOptionLabel,
  parseDraft(draft, context) {
    return parseSelectCellInput(draft, context?.column?.options, context?.translate);
  },
  parsePaste(text, context) {
    return parseSelectCellInput(text, context?.column?.options, context?.translate);
  },
};

export const multiSelectCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'multi_select',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'multi_select',
  allowDirectType: true,
  formatDisplay: resolveMultiOptionLabels,
  toDraft: resolveMultiOptionLabels,
  parseDraft(draft, context) {
    return parseMultiSelectCellInput(draft, context?.column?.options, context?.translate);
  },
  parsePaste(text, context) {
    return parseMultiSelectCellInput(text, context?.column?.options, context?.translate);
  },
};

export const statusCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'status',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'status',
  allowDirectType: true,
  formatDisplay: resolveOptionLabel,
  toDraft: resolveOptionLabel,
  parseDraft(draft, context) {
    return parseSelectCellInput(draft, context?.column?.options, context?.translate);
  },
  parsePaste(text, context) {
    return parseSelectCellInput(text, context?.column?.options, context?.translate);
  },
};

export const relationCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'relation',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'relation',
  allowDirectType: true,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    const parsed = parseRelationValue(value);
    if (!parsed || parsed.targets.length === 0) return '';
    return parsed.targets.map(t => t.id).join('、');
  },
  toDraft(value, context) {
    return this.formatDisplay(value, context);
  },
  parseDraft: parseStructuredPasteInput,
  parsePaste: parseStructuredPasteInput,
};

export const imageCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'image',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'image',
  allowDirectType: false,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    const parsed = parseAssetsValue(value);
    if (!parsed || parsed.assetIds.length === 0) return '';
    return parsed.assetIds.join('、');
  },
  toDraft(value, context) {
    return this.formatDisplay(value, context);
  },
  parseDraft: parseStructuredPasteInput,
  parsePaste: parseStructuredPasteInput,
};

/**
 * 文件列：格子显示交给文件列组件；这里只管文字形态。
 * 复制出去是完整路径一行一个（粘到文字列、CSV、Agent 都能用）；粘贴文字只收本机绝对路径，
 * 相对路径和 ~ 开头的不知道相对谁，整格拒收并说明怎么做。粘贴进来的路径在用户确认前显示“等你确认”。
 */
export const fileCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'file',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'file',
  allowDirectType: false,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    return parseFilesValue(value).map(fileLinkPath).join('、');
  },
  toDraft(value) {
    return parseFilesValue(value).map(fileLinkPath).join('\n');
  },
  parseDraft: parseFilePathsInput,
  parsePaste: parseFilePathsInput,
};

function parseFilePathsInput(draft: string, context?: { readonly translate?: GridTranslateFn }): GridCellParseResult {
  if (draft.trim() === '') return { ok: true, value: null };
  const parsed = parseFileLinkPaths(draft);
  const rejected = parsed.rejected[0];
  if (rejected) {
    const text = createFileLinkText(context?.translate, currentFileManagerPlatform());
    const key =
      rejected.reason === 'relative'
        ? 'base.file.notice.relativePath'
        : rejected.reason === 'home'
          ? 'base.file.notice.homePath'
          : 'base.file.notice.invalidPath';
    // 已按当前语言和平台填好的整句；网格解析失败时原样显示。
    return { ok: false, message: text(key, { text: rejected.text }) };
  }
  return { ok: true, value: { kind: 'files', locators: [...parsed.locators] } };
}

export const assigneeCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'assignee',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'assignee',
  allowDirectType: false,
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    const parsed = parseActorValue(value);
    if (!parsed) return '';
    if (parsed.actor.kind === 'external') {
      return formatGridMessage(
        context?.translate ?? defaultGridMessageTranslate,
        'base.grid.assignee.external'
      );
    }
    return parsed.actor.id;
  },
  toDraft(value, context) {
    return this.formatDisplay(value, context);
  },
  parseDraft: parseStructuredPasteInput,
  parsePaste: parseStructuredPasteInput,
};

export const recurrenceCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'recurrence',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  interactionMode: 'popover',
  displayKind: 'recurrence',
  allowDirectType: false,
  formatDisplay(value, context) {
    // 周期显示文字由宿主通过 presentation 交付，不在网格里重算业务规则。
    if (context?.presentationText !== undefined) return context.presentationText;
    return value === null || value === undefined ? '' : '';
  },
  toDraft(value, context) {
    return this.formatDisplay(value, context);
  },
  parseDraft: parseStructuredPasteInput,
  parsePaste: parseStructuredPasteInput,
};

export const DEFAULT_GRID_CELL_EDITOR_REGISTRY: GridCellEditorRegistry = {
  text: textCellEditorRegistration,
  number: numberCellEditorRegistration,
  date: dateCellEditorRegistration,
  datetime: dateTimeCellEditorRegistration,
  checkbox: checkboxCellEditorRegistration,
  url: urlCellEditorRegistration,
  select: selectCellEditorRegistration,
  multi_select: multiSelectCellEditorRegistration,
  status: statusCellEditorRegistration,
  relation: relationCellEditorRegistration,
  image: imageCellEditorRegistration,
  file: fileCellEditorRegistration,
  assignee: assigneeCellEditorRegistration,
  recurrence: recurrenceCellEditorRegistration,
  currency: currencyCellEditorRegistration,
  percent: percentCellEditorRegistration,
  phone: phoneCellEditorRegistration,
  email: emailCellEditorRegistration,
  rating: ratingCellEditorRegistration,
  autonumber: autonumberCellEditorRegistration,
  color: colorCellEditorRegistration,
};

/**
 * 按列类型查登记表；尚未登记的类型按只读展示降级，避免在网格中散落类型分支。
 */
export function resolveCellEditorRegistration(
  registry: GridCellEditorRegistry,
  typeId: BaseColumnTypeId
): GridCellEditorRegistration {
  const registered = registry[typeId];
  if (registered) return registered;
  return {
    typeId,
    align: 'left',
    numeric: false,
    inputMode: 'text',
    editable: false,
    interactionMode: 'inline-text',
    displayKind: 'text',
    allowDirectType: false,
    formatDisplay: stringifyFallback,
    toDraft: stringifyFallback,
    parseDraft: () => ({ ok: false, message: 'base.grid.readonlyType' }),
  };
}
