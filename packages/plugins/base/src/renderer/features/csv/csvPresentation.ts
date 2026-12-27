import {
  CSV_CREATE_TYPES,
  CSV_UNDO_MAX_ROWS,
  type BaseCsvCreateType,
  type BaseCsvImportUndo,
  type BaseCsvIssue,
  type BaseCsvMapping,
  type BaseCsvPercentReading,
  type BaseCsvPreview,
  type BaseCsvSkippedRow,
} from '../../../shared/definitions/csv';
import {
  cloneUndoJsonValue,
  type TableUndoStep,
} from '../grid/functions/tableUndoStack';
import { agentLabelBesideConversation } from '../grid/functions/taskAgentLabel';
import type { CsvMessageKey } from './csvMessages';

export type CsvTextFn = (
  key: CsvMessageKey,
  params?: Readonly<Record<string, string | number>>
) => string;

export interface CsvRowCounts {
  readonly total: number;
  readonly created: number;
  readonly updated: number;
  readonly skipped: number;
}

export interface CsvCountParts {
  readonly total: string;
  readonly items: readonly string[];
}

export interface CsvIssueFormatContext {
  readonly text: CsvTextFn;
  readonly columnTypeLabel?: (columnName: string) => string | undefined;
  readonly formatTime?: (timestamp: number) => string;
}

export interface CsvImportCountsSource {
  readonly total: number;
  readonly committed: number;
  readonly createdCount?: number;
  readonly updatedCount?: number;
  readonly skipped: readonly BaseCsvSkippedRow[];
}

export interface CsvImportFailureSource {
  readonly committed: number;
  readonly total: number;
  readonly code?: string;
  readonly failedRow?: number | null;
  readonly message?: string;
}

const ROW_ISSUE_CODES = new Set([
  'invalid_match_value',
  'duplicate_match_value',
  'ambiguous_match',
  'unique_conflict',
  'invalid_cell',
  'agent_edit_disabled',
  'already_claimed',
  'approval_required',
  'task_action_required',
  'not_claimant',
  'user_interface_required',
  'missing_status_option',
  'generated_column_readonly',
  'self_prerequisite',
]);

/** 用户没改过的列沿用预检的匹配：同名列导入，未知列跳过。 */
function currentChoice(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  name: string
): string {
  const col = initial.columns.find(c => c.name === name);
  return choices[name] ?? (col?.action === 'match' ? `field:${col.fieldId}` : 'skip');
}

/**
 * 可作为匹配列的表列：本次导入映射到的普通文本列或“不允许重复”的列（与后端 matchingColumn 一致）。
 * 未被任何 CSV 列映射到的目标列不列出，否则后端会拒绝该匹配列。
 */
export function csvMatchTargets(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>
): BaseCsvPreview['targets'] {
  const mapped = new Set(initial.columns.map(col => currentChoice(initial, choices, col.name)));
  return initial.targets.filter(
    t => mapped.has(`field:${t.fieldId}`) && (t.unique || t.type === 'text')
  );
}

/**
 * 预检中会被跳过的记录行数：以后端整份文件的统计为准，不能从最多 20 条的 issues 样本反推。
 */
export function csvSkippedRowCount(preview: BaseCsvPreview): number {
  if (preview.createdCount !== undefined || preview.updatedCount !== undefined) {
    return Math.max(0, preview.count - (preview.createdCount ?? 0) - (preview.updatedCount ?? 0));
  }
  if (preview.conflictCount !== undefined) {
    return preview.conflictCount;
  }
  return new Set(preview.issues.map(issue => issue.row)).size;
}

/** 预检阶段的新增、更新、跳过统计。普通追加时后端不返回 createdCount，由总行数减去跳过数得出。 */
export function csvPreviewCounts(preview: BaseCsvPreview): CsvRowCounts {
  const skipped = csvSkippedRowCount(preview);
  return {
    total: preview.count,
    created: preview.createdCount ?? Math.max(0, preview.count - skipped),
    updated: preview.updatedCount ?? 0,
    skipped,
  };
}

/**
 * 与后端是否采集旧值快照保持同一口径：按本次将写入的新增和更新行数判断，不含跳过行。
 */
export function csvImportExceedsUndoLimit(
  counts: Pick<CsvRowCounts, 'created' | 'updated'>
): boolean {
  return counts.created + counts.updated > CSV_UNDO_MAX_ROWS;
}

/** 将后端 CSV 导入回执中的撤销载荷转为现有表撤销栈的步骤，不新建并行撤销机制。 */
export function csvUndoStepFromReceipt(
  undo: BaseCsvImportUndo
): Extract<TableUndoStep, { readonly kind: 'addRows' | 'pasteAppend' }> | null {
  const createdRows = undo.createdRows.map(row => ({
    rowId: row.rowId,
    baseVersion: 0,
    version: row.version,
  }));
  if (undo.updatedCells.length === 0) {
    return createdRows.length > 0 ? { kind: 'addRows', rows: createdRows } : null;
  }
  return {
    kind: 'pasteAppend',
    existingCells: undo.updatedCells.map(cell => ({
      rowId: cell.rowId,
      columnId: cell.columnId,
      beforeValue: cloneUndoJsonValue(cell.beforeValue),
      afterValue: cloneUndoJsonValue(cell.afterValue),
      baseVersion: cell.baseVersion,
      version: cell.version,
    })),
    createdRows,
  };
}

/** 导入完成后的新增、更新、跳过统计。普通追加时未提供 createdCount，全部已提交行均属新增。 */
export function csvImportCounts(result: CsvImportCountsSource): CsvRowCounts {
  return {
    total: result.total,
    created: result.createdCount ?? result.committed,
    updated: result.updatedCount ?? 0,
    skipped: result.skipped.length,
  };
}

/** 统一统计口径：“N 条记录 · 新增 a · 更新 b · 跳过 c”，为 0 的项不显示。 */
export function csvCountParts(
  counts: CsvRowCounts,
  text: CsvTextFn,
  phase: 'preview' | 'result'
): CsvCountParts {
  const total = text(counts.total === 1 ? 'base.csv.countRecordOne' : 'base.csv.countRecords', {
    count: counts.total,
  });
  const items: string[] = [];
  if (counts.created > 0) {
    items.push(
      text(phase === 'preview' ? 'base.csv.countCreated' : 'base.csv.resultCreated', {
        count: counts.created,
      })
    );
  }
  if (counts.updated > 0) {
    items.push(
      text(phase === 'preview' ? 'base.csv.countUpdated' : 'base.csv.resultUpdated', {
        count: counts.updated,
      })
    );
  }
  if (counts.skipped > 0) {
    items.push(
      text(phase === 'preview' ? 'base.csv.countSkipped' : 'base.csv.resultSkipped', {
        count: counts.skipped,
      })
    );
  }
  return { total, items };
}

export function csvCountSummaryText(
  counts: CsvRowCounts,
  text: CsvTextFn,
  phase: 'preview' | 'result'
): string {
  const parts = csvCountParts(counts, text, phase);
  return [parts.total, ...parts.items].join(' · ');
}

/** 预检最多列出 20 条问题；未列出条数按问题总数 issuesTotal 减去已展示条数计算。 */
export function csvUnlistedIssueCount(preview: BaseCsvPreview): number {
  const total = preview.issuesTotal ?? preview.issues.length;
  return Math.max(0, total - preview.issues.length);
}

/**
 * 展平导入完成后的跳过原因：同一行存在多条原因时，后端把全部问题（含首项）放在 `issues` 中，
 * 界面只遍历 `issues`，避免顶层与首项重复显示。
 */
export function csvSkippedIssues(
  skipped: readonly BaseCsvSkippedRow[]
): readonly BaseCsvSkippedRow[] {
  return skipped.flatMap<BaseCsvSkippedRow>(entry =>
    entry.issues?.length ? entry.issues : [entry]
  );
}

/** 同一行同一列甚至同一 code 可能出现两条原因（如表内占用与文件内重复），键必须能区分。 */
export function csvIssueKey(issue: Pick<BaseCsvSkippedRow, 'row' | 'column' | 'code' | 'line'>, index: number): string {
  return `${issue.row}:${issue.column ?? ''}:${issue.code ?? ''}:${issue.line ?? ''}:${index}`;
}

function formatRecordTitles(records: BaseCsvIssue['records'], text: CsvTextFn): string {
  if (!records?.length) return '';
  return records
    .map(record => {
      const title = record.title?.trim() ? record.title : text('base.csv.untitledRecord');
      return text('base.csv.recordTitle', { title });
    })
    .join(text('base.csv.recordTitleSeparator'));
}

function formatClaimant(claim: BaseCsvIssue['claim'], text: CsvTextFn): string {
  const agent = claim?.agentLabel?.trim() || (claim?.external ? text('base.csv.claimantExternal') : '');
  const conversation = claim?.conversationTitle?.trim() || '';
  if (agent && !conversation) return agent;
  const agentBeside = agentLabelBesideConversation(agent, conversation);
  if (agentBeside) {
    return text('base.csv.claimantAgentInConversation', { agent: agentBeside, conversation });
  }
  if (conversation) return text('base.csv.claimantConversation', { conversation });
  return text('base.csv.claimantGeneric');
}

function csvIssueDetailText(
  issue: Pick<
    BaseCsvSkippedRow,
    'column' | 'code' | 'value' | 'matchValue' | 'records' | 'line' | 'claim'
  >,
  context: CsvIssueFormatContext
): string {
  const { text, columnTypeLabel, formatTime } = context;
  const column = issue.column?.trim() || '';
  const titles = formatRecordTitles(issue.records, text);
  const keyValue =
    issue.value !== undefined && issue.value !== ''
      ? issue.value
      : issue.matchValue !== undefined
        ? String(issue.matchValue)
        : '';

  switch (issue.code) {
    case 'invalid_match_value':
      return column
        ? text('base.csv.issue.invalidMatchValue', { column })
        : text('base.csv.issue.invalidMatchValueGeneric');
    case 'duplicate_match_value':
      if (keyValue && issue.line !== undefined) {
        return text('base.csv.issue.duplicateMatchValueLine', {
          value: keyValue,
          line: issue.line,
        });
      }
      if (keyValue) {
        return text('base.csv.issue.duplicateMatchValue', { value: keyValue });
      }
      if (issue.line !== undefined) {
        return text('base.csv.issue.duplicateMatchLineOnly', { line: issue.line });
      }
      return text('base.csv.issue.duplicateMatchGeneric');
    case 'ambiguous_match':
      if (keyValue && titles) {
        return text('base.csv.issue.ambiguousMatch', { value: keyValue, titles });
      }
      if (titles) {
        return text('base.csv.issue.ambiguousMatchNoValue', { titles });
      }
      if (keyValue) {
        return text('base.csv.issue.ambiguousMatchNoTitles', { value: keyValue });
      }
      return text('base.csv.issue.ambiguousMatchGeneric');
    case 'unique_conflict':
      if (issue.line !== undefined) {
        return text('base.csv.issue.uniqueConflictLine', { line: issue.line });
      }
      if (titles) {
        return text('base.csv.issue.uniqueConflictRecord', { titles });
      }
      return text('base.csv.issue.uniqueConflictGeneric');
    case 'invalid_cell': {
      const value = issue.value ?? '';
      const type = column && columnTypeLabel ? columnTypeLabel(column) : undefined;
      if (value && type) {
        return text('base.csv.issue.invalidCellValueType', { value, type });
      }
      if (value) {
        return text('base.csv.issue.invalidCellValue', { value });
      }
      if (type) {
        return text('base.csv.issue.invalidCellType', { type });
      }
      return text('base.csv.issue.invalidCellGeneric');
    }
    case 'agent_edit_disabled':
      return text('base.csv.issue.agentEditDisabled');
    case 'already_claimed': {
      const claimant = formatClaimant(issue.claim, text);
      const time =
        issue.claim?.at !== null && issue.claim?.at !== undefined && formatTime
          ? formatTime(issue.claim.at)
          : '';
      if (titles && time) {
        return text('base.csv.issue.alreadyClaimedRecordAt', { titles, claimant, time });
      }
      if (titles) {
        return text('base.csv.issue.alreadyClaimedRecord', { titles, claimant });
      }
      if (time) {
        return text('base.csv.issue.alreadyClaimedAt', { claimant, time });
      }
      return text('base.csv.issue.alreadyClaimed', { claimant });
    }
    case 'approval_required':
      return titles
        ? text('base.csv.issue.approvalRequiredRecord', { titles })
        : text('base.csv.issue.approvalRequired');
    case 'task_action_required':
      return titles
        ? text('base.csv.issue.taskActionRequiredRecord', { titles })
        : text('base.csv.issue.taskActionRequired');
    case 'not_claimant':
      return titles
        ? text('base.csv.issue.notClaimantRecord', { titles })
        : text('base.csv.issue.notClaimant');
    case 'user_interface_required':
      return titles
        ? text('base.csv.issue.userInterfaceRequiredRecord', { titles })
        : text('base.csv.issue.userInterfaceRequired');
    case 'missing_status_option':
      return text('base.csv.issue.missingStatusOption');
    case 'generated_column_readonly':
      return text('base.csv.issue.generatedColumnReadonly');
    case 'self_prerequisite':
      return text('base.csv.issue.selfPrerequisite');
    default:
      return column ? text('base.csv.issue.unknownCell') : text('base.csv.issue.unknownRow');
  }
}

/**
 * 格式化单条 CSV 预检或跳过问题：严格依据 code 与结构化字段生成本地化说明，
 * 不显示可能含记录 ID 或对话 ID 的命令行 reason 原文。
 */
export function csvIssueText(
  issue: Pick<
    BaseCsvSkippedRow,
    'row' | 'column' | 'code' | 'value' | 'matchValue' | 'records' | 'line' | 'claim'
  >,
  context: CsvIssueFormatContext
): string {
  const detail = csvIssueDetailText(issue, context);
  const column = issue.column?.trim() || '';
  if (column) {
    return context.text('base.csv.issueLine', { row: issue.row, column, detail });
  }
  return context.text('base.csv.issueRowOnly', { row: issue.row, detail });
}

/**
 * 导入整次返回失败时，若后端给出了已知行级错误码（如提交瞬间触发 user_interface_required），
 * 按同一本地化规则格式化，避免将含记录 ID 的命令行原文暴露到界面。
 */
export function csvImportFailureText(
  result: CsvImportFailureSource,
  context: CsvIssueFormatContext
): string {
  if (result.code && ROW_ISSUE_CODES.has(result.code)) {
    const detail = csvIssueDetailText({ code: result.code }, context);
    const body =
      result.failedRow !== null && result.failedRow !== undefined
        ? context.text('base.csv.issueRowOnly', { row: result.failedRow, detail })
        : detail;
    return result.committed > 0 ? `${result.committed} / ${result.total} · ${body}` : body;
  }
  return `${result.committed} / ${result.total} · ${result.message ?? ''}`;
}

export function csvColumnRows(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  label: (key: string) => string,
  typeLabel: (key: string) => string
) {
  return initial.columns.map(col => ({
    name: col.name,
    choice: currentChoice(initial, choices, col.name),
    options: [
      { value: 'skip', text: label('skip') },
      ...initial.targets.map(t => ({
        value: `field:${t.fieldId}`,
        text: `${t.label} · ${typeLabel(t.type)}`,
      })),
      ...(!col.fieldId
        ? CSV_CREATE_TYPES.map(t => ({
            value: `create:${t}`,
            text: `${label('create')} · ${typeLabel(t)}`,
          }))
        : []),
    ],
  }));
}

/**
 * 读法只交给当前映射到百分比列的 CSV 列：改映到别的列后，之前选的读法留在界面状态里，
 * 不随请求发出（后端会拒绝指到非百分比列的读法），改回百分比列时恢复。
 */
function percentPlainFor(
  initial: BaseCsvPreview,
  choices: Readonly<Record<string, string>>,
  readings: Readonly<Record<string, BaseCsvPercentReading>>
): BaseCsvMapping['percentPlain'] {
  const percentTargets = new Set(
    initial.targets.filter(t => t.type === 'percent').map(t => `field:${t.fieldId}`)
  );
  const entries = Object.entries(readings).filter(([name]) =>
    percentTargets.has(currentChoice(initial, choices, name))
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function csvMapping(
  choices: Readonly<Record<string, string>>,
  readings: Readonly<Record<string, BaseCsvPercentReading>> = {},
  initial?: BaseCsvPreview,
  matchField?: string | null
): BaseCsvMapping {
  const fields: [string, string | null][] = [],
    createTypes: [string, BaseCsvCreateType][] = [];
  for (const [name, choice] of Object.entries(choices)) {
    if (choice === 'skip') fields.push([name, null]);
    else if (choice.startsWith('field:')) fields.push([name, choice.slice(6)]);
    else {
      const type = CSV_CREATE_TYPES.find(t => choice === `create:${t}`);
      if (type) createTypes.push([name, type]);
    }
  }
  const percentPlain = initial && percentPlainFor(initial, choices, readings);
  return {
    fields: Object.fromEntries(fields),
    createTypes: Object.fromEntries(createTypes),
    ...(percentPlain && { percentPlain }),
    ...(matchField ? { match: matchField } : {}),
  };
}
