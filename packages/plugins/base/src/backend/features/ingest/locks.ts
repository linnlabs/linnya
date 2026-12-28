import type { SemanticRecordChange } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseColumnMutation } from '../../../shared/definitions/columnOperations';
import type { BaseColumnIngestSource } from '../../../shared/definitions/ingest';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { readLayout } from '../baseDocument/content';
import { ColumnFailure } from '../columnManagement/typePreview';
import { InputFailure } from '../recordWrites/inputFailure';
import { providedCell } from '../tasks/functions/taskRules';
import {
  protectedFieldsBySource,
  readIngestColumnLock,
  readIngestColumnLocks,
  readIngestRules,
  updateIngestColumnLocked,
} from './repository';

export interface ActiveSourceColumnLock {
  readonly fieldId: string;
  readonly sourceId: string;
  readonly sourceLabel?: string;
}

export interface SourceLockExemption {
  readonly sourceId: string;
  readonly writableFieldIds: ReadonlySet<string>;
}

/** 读取本表各绑定列的自动录入来源及生效锁定状态。 */
export function readColumnIngestSources(
  db: PluginSqliteDatabasePort,
  tableId: string
): Map<string, BaseColumnIngestSource> {
  const locks = readIngestColumnLocks(db, tableId);
  if (!locks.length) return new Map();
  const rules = readIngestRules(db, tableId, { includeUnbound: false });
  const sourceLabels = new Map<string, string>();
  const protectedFields = protectedFieldsBySource(rules);
  for (const rule of rules) {
    if (rule.sourceLabel) sourceLabels.set(rule.sourceId, rule.sourceLabel);
  }
  const result = new Map<string, BaseColumnIngestSource>();
  for (const lock of locks) {
    const sourceLabel = sourceLabels.get(lock.sourceId);
    const active = lock.locked && (protectedFields.get(lock.sourceId)?.has(lock.fieldId) ?? false);
    result.set(lock.fieldId, {
      sourceId: lock.sourceId,
      ...(sourceLabel ? { sourceLabel } : {}),
      locked: lock.locked,
      active,
    });
  }
  return result;
}

/** 只为活动表格的读取入口叠加规则，旧版本的布局迁移与文档正文不依赖录入表。 */
export function readLayoutWithSources(db: PluginSqliteDatabasePort, id: string): BaseLayout {
  const projected = readLayout(db, id);
  const ingestSources = readColumnIngestSources(db, id);
  if (!ingestSources.size) return projected;
  return {
    ...projected,
    columns: projected.columns.map(column => {
      const ingestSource = ingestSources.get(column.columnId);
      return ingestSource ? { ...column, ingestSource } : column;
    }),
  };
}

export function findSourceLockedColumns(
  db: PluginSqliteDatabasePort,
  tableId: string
): Map<string, ActiveSourceColumnLock> {
  const locked = new Map<string, ActiveSourceColumnLock>();
  for (const [fieldId, info] of readColumnIngestSources(db, tableId)) {
    if (!info.active) continue;
    locked.set(fieldId, {
      fieldId,
      sourceId: info.sourceId,
      ...(info.sourceLabel ? { sourceLabel: info.sourceLabel } : {}),
    });
  }
  return locked;
}

export function sourceDisplayName(sourceId: string, sourceLabel?: string | null): string {
  return sourceLabel ? `${sourceLabel}（${sourceId}）` : sourceId;
}

/** 统一生成来源列锁定的拒绝错误：给出当前列名、锁定来源与解锁路径。 */
export function sourceColumnLockFailure(
  column: Pick<BaseColumn, 'columnId' | 'label'>,
  lock: ActiveSourceColumnLock
): InputFailure {
  const label = column.label ?? column.columnId;
  const source = sourceDisplayName(lock.sourceId, lock.sourceLabel);
  return new InputFailure(
    'source_column_locked',
    `列「${label}」已由自动录入来源「${source}」锁定，禁止直接修改。请先在列设置中解锁后再修改。`,
    column.columnId
  );
}

export function collectSourceColumnLockIssues(
  sourceLocks: ReadonlyMap<string, ActiveSourceColumnLock>,
  layout: Pick<BaseLayout, 'columns'>,
  change: SemanticRecordChange,
  exempt?: SourceLockExemption
): InputFailure[] {
  if (!sourceLocks.size) return [];
  const issues: InputFailure[] = [];
  for (const column of layout.columns) {
    const lock = sourceLocks.get(column.columnId);
    if (!lock) continue;
    if (exempt && exempt.sourceId === lock.sourceId && exempt.writableFieldIds.has(column.columnId))
      continue;
    if (providedCell(change, column.columnId)) issues.push(sourceColumnLockFailure(column, lock));
  }
  return issues;
}

export function assertNoSourceColumnLocks(
  db: PluginSqliteDatabasePort,
  tableId: string,
  layout: Pick<BaseLayout, 'columns'>,
  change: SemanticRecordChange,
  exempt?: SourceLockExemption
): void {
  const sourceLocks = findSourceLockedColumns(db, tableId);
  const [first] = collectSourceColumnLockIssues(sourceLocks, layout, change, exempt);
  if (first) throw first;
}

export function describeSourceLocks(layout: Pick<BaseLayout, 'columns'>) {
  return {
    sourceLockedColumns: layout.columns.flatMap(column => {
      const source = column.ingestSource;
      if (!source?.active) return [];
      return [
        {
          columnId: column.columnId,
          label: column.label ?? column.columnId,
          sourceId: source.sourceId,
          ...(source.sourceLabel ? { sourceLabel: source.sourceLabel } : {}),
        },
      ];
    }),
  };
}

/** 正式 UI 列操作入口：由用户开关单列的自动录入写入锁定，与 layout 修订同事务提交。 */
export function applyIngestLockChange(
  db: PluginSqliteDatabasePort,
  layout: BaseLayout,
  request: Extract<BaseColumnMutation, { kind: 'ingestLock' }>
) {
  const column = readLayout(db, request.containerId).columns.find(
    c => c.columnId === request.columnId
  );
  if (!column) throw new ColumnFailure('field_not_available', '本表中未找到此列。');
  const existing = readIngestColumnLock(db, request.containerId, column.columnId);
  if (!existing)
    throw new ColumnFailure(
      'ingest_lock_unavailable',
      '此列当前未绑定自动录入来源，无需修改锁定设置。'
    );
  const changed = existing.locked !== request.locked;
  if (changed) {
    updateIngestColumnLocked(db, request.containerId, column.columnId, request.locked, Date.now());
  }
  return {
    layout,
    result: { columnId: column.columnId, locked: request.locked, changeId: null },
    changed,
  };
}
