import { randomUUID } from 'node:crypto';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { Logger, publishWorkspaceDocumentUpdated } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { isSystemColumn } from '../../../shared/definitions/columnTypes';
import type { BaseIngestMode, BaseIngestRuleView } from '../../../shared/definitions/ingest';
import { ingestRuleSpecSchema } from '../../../shared/features/ingest/messages';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import { readLayout, requireBaseProject } from '../baseDocument/content';
import type { BaseLayout } from '../baseDocument/layout';
import { matchingColumn } from '../recordWrites/matchRows';
import { InputFailure, resolveColumn } from '../recordWrites/prepareChange';
import { sourceDisplayName } from './locks';
import {
  protectedFieldsBySource,
  deleteIngestColumnLock,
  deleteIngestColumnLocksBySource,
  readActiveIngestRuleByName,
  readIngestColumnLock,
  readIngestColumnLocks,
  readIngestRuleById,
  readIngestRules,
  readUnboundIngestRulesByName,
  updateIngestRuleStatus,
  upsertIngestColumnLock,
  upsertIngestRule,
  type StoredIngestColumnLock,
  type StoredIngestRule,
} from './repository';

/** 规则和列锁不在文档正文里，布局版本不会变。命令行与界面都从这里提交，写锁释放后通知已打开的表格重读。 */
function commitRuleChange<T>(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  change: () => T
): T {
  const result = createWorkspaceWriteTransaction(db, () => {
    requireBaseProject(db, tableId, projectId);
    return change();
  })();
  try {
    publishWorkspaceDocumentUpdated({
      projectId,
      documentId: tableId,
      nodeType: baseFileType.nodeType,
      mutationKind: 'incremental',
    });
  } catch (error) {
    new Logger('BaseIngest').error('录入规则已提交，文档更新通知失败', {
      documentId: tableId,
      error: String(error),
    });
  }
  return result;
}

/** 校验规则引用的字段在当前表结构中仍然存在且满足模式和可写约束。 */
export function validateRuleColumns(
  layout: BaseLayout,
  mode: BaseIngestMode,
  matchFieldId: string | null,
  writableFieldIds: readonly string[]
): void {
  if (!writableFieldIds.length)
    throw new InputFailure('invalid_rule', '录入规则至少需要指定一个可写列。');
  const columnsById = new Map(layout.columns.map(col => [col.columnId, col]));
  const seen = new Set<string>();
  for (const fieldId of writableFieldIds) {
    if (seen.has(fieldId))
      throw new InputFailure('invalid_rule', '可写列列表中存在重复字段。', fieldId);
    seen.add(fieldId);
    const column = columnsById.get(fieldId);
    if (!column)
      throw new InputFailure(
        'field_not_available',
        `录入规则引用的可写列「${fieldId}」已不在本表中。`,
        fieldId
      );
    if (isSystemColumn(column.type))
      throw new InputFailure(
        'readonly_system_field',
        `系统列「${column.label ?? column.columnId}」只读，不可作为自动录入可写列。`,
        column.columnId
      );
    if (column.generation)
      throw new InputFailure(
        'generated_column_readonly',
        `AI 生成列「${column.label ?? column.columnId}」不可作为自动录入可写列。`,
        column.columnId
      );
    if (column.taskRole === 'acceptance')
      throw new InputFailure(
        'agent_edit_disabled',
        `验收列「${column.label ?? column.columnId}」仅可由用户填写，不可作为自动录入可写列。`,
        column.columnId
      );
  }
  if (mode !== 'insert_only' && !matchFieldId)
    throw new InputFailure(
      'invalid_match_column',
      mode === 'update_only'
        ? '仅更新模式（update_only）必须指定匹配列。'
        : '新增或更新模式（upsert）必须指定匹配列。'
    );
  if (matchFieldId !== null) {
    const matchColumn = columnsById.get(matchFieldId);
    if (!matchColumn)
      throw new InputFailure(
        'field_not_available',
        `录入规则引用的匹配列「${matchFieldId}」已不在本表中。`,
        matchFieldId
      );
    matchingColumn(layout, matchFieldId);
    if (mode !== 'update_only' && !seen.has(matchFieldId))
      throw new InputFailure(
        'invalid_rule',
        `模式 ${mode} 在新增记录时需要写入匹配列「${matchColumn.label ?? matchColumn.columnId}」，请将其加入可写列；若仅按该列只读匹配已有记录，请使用 update_only 模式。`,
        matchFieldId
      );
  }
}

export function resolveRuleForTable(
  db: PluginSqliteDatabasePort,
  tableId: string,
  ruleKey: string,
  options?: { allowUnbound?: boolean }
): StoredIngestRule {
  const byId = readIngestRuleById(db, tableId, ruleKey);
  if (byId) return byId;
  const activeByName = readActiveIngestRuleByName(db, tableId, ruleKey);
  if (activeByName) return activeByName;
  if (options?.allowUnbound) {
    const unbound = readUnboundIngestRulesByName(db, tableId, ruleKey);
    if (unbound.length === 1) return unbound[0];
    if (unbound.length > 1)
      throw new InputFailure(
        'ambiguous_rule',
        `本表有多条已解绑的同名规则「${ruleKey}」，请改用规则 ID 查询。`
      );
  }
  throw new InputFailure('rule_not_found', `本表中未找到录入规则「${ruleKey}」。`);
}

function projectRuleView(
  layout: BaseLayout,
  rule: StoredIngestRule,
  locksByField: ReadonlyMap<string, StoredIngestColumnLock>,
  protectedFields: ReadonlyMap<string, ReadonlySet<string>>
): BaseIngestRuleView {
  const columnsById = new Map(layout.columns.map(col => [col.columnId, col]));
  const writableSet = new Set(rule.writableFieldIds);
  const invalidFieldIds: string[] = [];
  if (rule.matchFieldId && !columnsById.has(rule.matchFieldId))
    invalidFieldIds.push(rule.matchFieldId);
  const columns = rule.writableFieldIds.map(fieldId => {
    const column = columnsById.get(fieldId);
    if (!column && !invalidFieldIds.includes(fieldId)) invalidFieldIds.push(fieldId);
    const lock = locksByField.get(fieldId);
    const locked = rule.status === 'unbound' ? false : (lock?.locked ?? true);
    const lockActive =
      rule.status !== 'unbound' &&
      locked &&
      (protectedFields.get(rule.sourceId)?.has(fieldId) ?? false);
    return {
      fieldId,
      label: column?.label ?? null,
      available: column !== undefined,
      locked,
      lockActive,
    };
  });
  const matchCol = rule.matchFieldId ? columnsById.get(rule.matchFieldId) : undefined;
  return {
    tableId: rule.tableId,
    ruleId: rule.ruleId,
    name: rule.name,
    sourceId: rule.sourceId,
    ...(rule.sourceLabel ? { sourceLabel: rule.sourceLabel } : {}),
    mode: rule.mode,
    status: rule.status,
    revision: rule.revision,
    matchFieldId: rule.matchFieldId,
    matchFieldLabel: matchCol?.label ?? null,
    matchReadOnly: rule.matchFieldId !== null && !writableSet.has(rule.matchFieldId),
    writableFieldIds: [...rule.writableFieldIds],
    columns,
    invalidFieldIds,
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  };
}

function sourceLabelMap(rules: readonly StoredIngestRule[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const rule of rules) if (rule.sourceLabel) map.set(rule.sourceId, rule.sourceLabel);
  return map;
}

export function saveIngestRule(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  rawSpec: unknown
): BaseIngestRuleView {
  const spec = ingestRuleSpecSchema.parse(rawSpec);
  return commitRuleChange(db, projectId, tableId, () => {
    const layout = readLayout(db, tableId);
    const writableFieldIds = spec.writableFields.map(key => resolveColumn(layout, key).columnId);
    const matchFieldId =
      spec.matchField === undefined || spec.matchField === null
        ? null
        : resolveColumn(layout, spec.matchField).columnId;
    validateRuleColumns(layout, spec.mode, matchFieldId, writableFieldIds);
    const writableSet = new Set(writableFieldIds);
    const requestedLocks = new Map<string, boolean>();
    if (spec.columnLocks) {
      for (const [key, locked] of Object.entries(spec.columnLocks)) {
        const fieldId = resolveColumn(layout, key).columnId;
        if (!writableSet.has(fieldId))
          throw new InputFailure(
            'invalid_rule',
            `columnLocks 中的列「${key}」不在本规则的可写列范围内。`,
            fieldId
          );
        if (requestedLocks.has(fieldId))
          throw new InputFailure('invalid_rule', 'columnLocks 中存在重复的列。', fieldId);
        requestedLocks.set(fieldId, locked);
      }
    }
    const existing = spec.ruleId ? readIngestRuleById(db, tableId, spec.ruleId) : null;
    if (existing?.status === 'unbound')
      throw new InputFailure('rule_unbound', '已解绑的录入规则不可恢复或修改，请新建规则。');
    if (existing && existing.sourceId !== spec.sourceId)
      throw new InputFailure(
        'invalid_rule',
        '已有录入规则的来源不可修改，请先解绑原来源或新建规则。'
      );
    const ruleId = existing?.ruleId ?? spec.ruleId ?? randomUUID();
    const sameName = readActiveIngestRuleByName(db, tableId, spec.name);
    if (sameName && sameName.ruleId !== ruleId)
      throw new InputFailure('rule_name_conflict', `本表已存在名为「${spec.name}」的录入规则。`);

    const allActiveRules = readIngestRules(db, tableId, { includeUnbound: false });
    const labels = sourceLabelMap(allActiveRules);
    const columnsById = new Map(layout.columns.map(col => [col.columnId, col]));
    const existingLocks = new Map<string, StoredIngestColumnLock>();
    for (const fieldId of writableFieldIds) {
      const lock = readIngestColumnLock(db, tableId, fieldId);
      if (lock && lock.sourceId !== spec.sourceId) {
        const colLabel = columnsById.get(fieldId)?.label ?? fieldId;
        const owner = sourceDisplayName(lock.sourceId, labels.get(lock.sourceId));
        throw new InputFailure(
          'column_source_conflict',
          `列「${colLabel}」已由自动录入来源「${owner}」写入，首版同一列至多允许一个写入来源。请先解绑来源「${owner}」或移除该列。`,
          fieldId
        );
      }
      if (lock) existingLocks.set(fieldId, lock);
    }

    // 列锁属于本表的来源。任何一条启用或暂停的规则使用了该列，就只能从列设置切换。
    const protectedFields = protectedFieldsBySource(allActiveRules).get(spec.sourceId);
    for (const [fieldId, locked] of requestedLocks) {
      if (protectedFields?.has(fieldId) && existingLocks.get(fieldId)?.locked !== locked) {
        throw new InputFailure(
          'user_interface_required',
          '请在列设置中修改已绑定来源的锁定状态。',
          fieldId
        );
      }
    }

    // 已启用的规则换了写入行为，就不再是用户确认过的那一条。转为暂停（不是草稿）可以保住列锁，重新预览后再启用。
    const behaviorChanged =
      existing !== null &&
      (existing.mode !== spec.mode ||
        existing.matchFieldId !== matchFieldId ||
        existing.writableFieldIds.length !== writableSet.size ||
        existing.writableFieldIds.some(fieldId => !writableSet.has(fieldId)));
    const now = Date.now();
    const nextRule: StoredIngestRule = {
      tableId,
      ruleId,
      name: spec.name,
      sourceId: spec.sourceId,
      sourceLabel: spec.sourceLabel ?? labels.get(spec.sourceId) ?? null,
      mode: spec.mode,
      status:
        behaviorChanged && existing.status === 'enabled' ? 'paused' : (existing?.status ?? 'draft'),
      revision: (existing?.revision ?? 0) + 1,
      matchFieldId,
      writableFieldIds,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    // 移出生效中的列等于解锁，只能由用户在界面上做。用户已解锁或已删掉的列可以直接移出。
    const stillProtected = protectedFieldsBySource([
      ...allActiveRules.filter(rule => rule.ruleId !== ruleId),
      nextRule,
    ]).get(spec.sourceId);
    for (const fieldId of protectedFields ?? []) {
      const column = columnsById.get(fieldId);
      if (!column || stillProtected?.has(fieldId) || !readIngestColumnLock(db, tableId, fieldId)?.locked)
        continue;
      throw new InputFailure(
        'user_interface_required',
        `从规则中移出列「${column.label ?? fieldId}」会解除它的修改锁定。请由用户先在列设置中解锁，再保存规则。`,
        fieldId
      );
    }
    upsertIngestRule(db, nextRule);
    // 来源在一张表中只有一个显示名。已提交的批次和已解绑规则保留当时的名称。
    for (const peer of allActiveRules) {
      if (peer.sourceId === spec.sourceId && peer.ruleId !== ruleId && peer.sourceLabel !== nextRule.sourceLabel) {
        upsertIngestRule(db, { ...peer, sourceLabel: nextRule.sourceLabel, revision: peer.revision + 1, updatedAt: now });
      }
    }

    for (const fieldId of writableFieldIds) {
      const locked = requestedLocks.get(fieldId) ?? existingLocks.get(fieldId)?.locked ?? true;
      upsertIngestColumnLock(db, {
        tableId,
        fieldId,
        sourceId: spec.sourceId,
        locked,
        updatedAt: now,
      });
    }

    if (existing) {
      const removed = existing.writableFieldIds.filter(fieldId => !writableSet.has(fieldId));
      if (removed.length) {
        const remainingRules = readIngestRules(db, tableId, {
          sourceId: spec.sourceId,
          includeUnbound: false,
        });
        const stillUsed = new Set(remainingRules.flatMap(r => r.writableFieldIds));
        for (const fieldId of removed) {
          if (!stillUsed.has(fieldId)) deleteIngestColumnLock(db, tableId, fieldId);
        }
      }
    }

    const refreshedRules = readIngestRules(db, tableId, { includeUnbound: false });
    const refreshedLocks = new Map(readIngestColumnLocks(db, tableId).map(l => [l.fieldId, l]));
    return projectRuleView(
      layout,
      nextRule,
      refreshedLocks,
      protectedFieldsBySource(refreshedRules)
    );
  });
}

export function listIngestRules(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  options?: { sourceId?: string; includeUnbound?: boolean }
) {
  return db
    .transaction(() => {
      requireBaseProject(db, tableId, projectId);
      const layout = readLayout(db, tableId);
      const allActiveRules = readIngestRules(db, tableId, { includeUnbound: false });
      const protectedFields = protectedFieldsBySource(allActiveRules);
      const locks = readIngestColumnLocks(db, tableId);
      const locksByField = new Map(locks.map(lock => [lock.fieldId, lock]));
      const rules = readIngestRules(db, tableId, options).map(rule =>
        projectRuleView(layout, rule, locksByField, protectedFields)
      );
      const labels = sourceLabelMap(allActiveRules);
      const columnsById = new Map(layout.columns.map(col => [col.columnId, col]));
      const columnLocks = locks.map(lock => {
        const column = columnsById.get(lock.fieldId);
        const sourceLabel = labels.get(lock.sourceId);
        return {
          fieldId: lock.fieldId,
          label: column?.label ?? null,
          sourceId: lock.sourceId,
          ...(sourceLabel ? { sourceLabel } : {}),
          locked: lock.locked,
          active: lock.locked && (protectedFields.get(lock.sourceId)?.has(lock.fieldId) ?? false),
        };
      });
      return { tableId, rules, columnLocks };
    })
    .deferred();
}

export function enableIngestRule(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  ruleKey: string
): BaseIngestRuleView {
  return commitRuleChange(db, projectId, tableId, () => {
    const rule = resolveRuleForTable(db, tableId, ruleKey);
    if (rule.status === 'unbound')
      throw new InputFailure('rule_unbound', `录入规则「${rule.name}」已解绑，不可重新启用。`);
    const layout = readLayout(db, tableId);
    validateRuleColumns(layout, rule.mode, rule.matchFieldId, rule.writableFieldIds);
    const allActiveRules = readIngestRules(db, tableId, { includeUnbound: false });
    const labels = sourceLabelMap(allActiveRules);
    const columnsById = new Map(layout.columns.map(col => [col.columnId, col]));
    const now = Date.now();
    for (const fieldId of rule.writableFieldIds) {
      const lock = readIngestColumnLock(db, tableId, fieldId);
      if (lock && lock.sourceId !== rule.sourceId) {
        const colLabel = columnsById.get(fieldId)?.label ?? fieldId;
        const owner = sourceDisplayName(lock.sourceId, labels.get(lock.sourceId));
        throw new InputFailure(
          'column_source_conflict',
          `列「${colLabel}」已由自动录入来源「${owner}」写入，无法启用规则「${rule.name}」。`,
          fieldId
        );
      }
      if (!lock) {
        upsertIngestColumnLock(db, {
          tableId,
          fieldId,
          sourceId: rule.sourceId,
          locked: true,
          updatedAt: now,
        });
      }
    }
    if (rule.status !== 'enabled') {
      updateIngestRuleStatus(db, tableId, rule.ruleId, 'enabled', now);
    }
    const updated: StoredIngestRule = {
      ...rule,
      status: 'enabled',
      updatedAt: rule.status === 'enabled' ? rule.updatedAt : now,
    };
    const refreshedRules = readIngestRules(db, tableId, { includeUnbound: false });
    const locksByField = new Map(readIngestColumnLocks(db, tableId).map(l => [l.fieldId, l]));
    return projectRuleView(layout, updated, locksByField, protectedFieldsBySource(refreshedRules));
  });
}

export function pauseIngestRule(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  ruleKey: string
): BaseIngestRuleView {
  return commitRuleChange(db, projectId, tableId, () => {
    const rule = resolveRuleForTable(db, tableId, ruleKey);
    if (rule.status === 'unbound')
      throw new InputFailure('rule_unbound', `录入规则「${rule.name}」已解绑。`);
    if (rule.status === 'draft')
      throw new InputFailure('invalid_rule_state', `录入规则「${rule.name}」仍为草稿，尚未启用。`);
    const now = Date.now();
    if (rule.status !== 'paused') {
      updateIngestRuleStatus(db, tableId, rule.ruleId, 'paused', now);
    }
    const updated: StoredIngestRule = {
      ...rule,
      status: 'paused',
      updatedAt: rule.status === 'paused' ? rule.updatedAt : now,
    };
    const layout = readLayout(db, tableId);
    const refreshedRules = readIngestRules(db, tableId, { includeUnbound: false });
    const locksByField = new Map(readIngestColumnLocks(db, tableId).map(l => [l.fieldId, l]));
    return projectRuleView(layout, updated, locksByField, protectedFieldsBySource(refreshedRules));
  });
}

export function pauseIngestSource(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  sourceId: string
) {
  return commitRuleChange(db, projectId, tableId, () => {
    const rules = readIngestRules(db, tableId, { sourceId, includeUnbound: false });
    if (!rules.length)
      throw new InputFailure('source_not_found', `本表中未找到来源「${sourceId}」的已绑定规则。`);
    const now = Date.now();
    const pausedRuleIds: string[] = [];
    for (const rule of rules) {
      if (rule.status === 'enabled') {
        updateIngestRuleStatus(db, tableId, rule.ruleId, 'paused', now);
        pausedRuleIds.push(rule.ruleId);
      }
    }
    const layout = readLayout(db, tableId);
    const allActiveRules = readIngestRules(db, tableId, { includeUnbound: false });
    const locksByField = new Map(readIngestColumnLocks(db, tableId).map(l => [l.fieldId, l]));
    const updatedRules = readIngestRules(db, tableId, { sourceId, includeUnbound: false }).map(
      rule => projectRuleView(layout, rule, locksByField, protectedFieldsBySource(allActiveRules))
    );
    return { tableId, sourceId, pausedRuleIds, rules: updatedRules };
  });
}

export function unbindIngestSource(
  db: PluginSqliteDatabasePort,
  projectId: string,
  tableId: string,
  sourceId: string,
  /** 命令行只用来清理没启用过的配置。规则启用后，解绑会放开列锁且不可恢复，由用户在界面上决定。 */
  options?: { draftsOnly?: boolean }
) {
  return commitRuleChange(db, projectId, tableId, () => {
    const rules = readIngestRules(db, tableId, { sourceId, includeUnbound: false });
    if (!rules.length)
      throw new InputFailure('source_not_found', `本表中未找到来源「${sourceId}」的已绑定规则。`);
    if (options?.draftsOnly && rules.some(rule => rule.status !== 'draft'))
      throw new InputFailure(
        'user_interface_required',
        `来源「${sourceDisplayName(sourceId, rules[0].sourceLabel)}」有已启用或已暂停的规则，解绑会解除列的修改锁定。请由用户在“数据接入”中解绑。`
      );
    const now = Date.now();
    const unboundRuleIds: string[] = [];
    for (const rule of rules) {
      updateIngestRuleStatus(db, tableId, rule.ruleId, 'unbound', now);
      unboundRuleIds.push(rule.ruleId);
    }
    const releasedFieldIds = deleteIngestColumnLocksBySource(db, tableId, sourceId);
    return { tableId, sourceId, unboundRuleIds, releasedFieldIds };
  });
}
