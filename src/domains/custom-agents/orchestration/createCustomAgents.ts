import { randomUUID } from 'node:crypto';
import {
  CUSTOM_AGENT_RESTORE_WINDOW_MS,
  CustomAgentChangeActorSchema,
  CustomAgentDefinitionSchema,
  customAgentNameKey,
  type CustomAgent,
  type CustomAgentChangeActor,
  type CustomAgentDefinition,
} from '@app/schemas/custom-agents';
import type {
  CustomAgents,
  CustomAgentsOptions,
  CustomAgentDetailReadResult,
  CustomAgentFailure,
  CustomAgentRunChange,
  CustomAgentRunChangeQuery,
  CustomAgentRunUndoResult,
  CustomAgentStorePort,
  CustomAgentTombstone,
  CustomAgentVersionListResult,
  CustomAgentReadResult,
  StoredCustomAgent,
  StoredCustomAgentVersion,
} from '../definitions/customAgents';
import {
  canUndoRunEdit,
  changedCustomAgentFields,
} from '../functions/customAgentRules';

function failureNameConflict(name: string): CustomAgentFailure {
  return { status: 'failed', code: 'name_conflict', name };
}

function failureVersionConflict(currentVersion: number): CustomAgentFailure {
  return { status: 'failed', code: 'version_conflict', currentVersion };
}

function toAgent(record: StoredCustomAgent, definition: CustomAgentDefinition): CustomAgent {
  return {
    id: record.id,
    version: record.version,
    definition,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

function okAgent(record: StoredCustomAgent, definition: CustomAgentDefinition): { readonly status: 'ok'; readonly agent: CustomAgent } {
  return { status: 'ok', agent: toAgent(record, definition) };
}

/** 列表只取未清理的行；缺定义说明库里的数据损坏，不当作空定义跳过。 */
function toListedAgent(record: StoredCustomAgent): CustomAgent {
  if (record.definition === null) throw new Error(`列表里的自定义 Agent ${record.id} 缺少定义`);
  return toAgent(record, record.definition);
}

function tombstoneOf(record: StoredCustomAgent): CustomAgentTombstone {
  if (record.deletedAt === null) throw new Error(`已清除的自定义 Agent ${record.id} 缺少删除时间`);
  return { id: record.id, name: record.name, icon: record.icon, color: record.color, deletedAt: record.deletedAt };
}

function parseActor(actor: CustomAgentChangeActor): CustomAgentChangeActor {
  return CustomAgentChangeActorSchema.parse(actor);
}

function readResultOf(record: StoredCustomAgent | null): CustomAgentReadResult {
  if (!record) return { status: 'not_found' };
  if (record.definition === null) {
    return { status: 'purged', agent: tombstoneOf(record) };
  }
  const agent = toAgent(record, record.definition);
  return record.deletedAt === null
    ? { status: 'ok', agent }
    : { status: 'deleted', agent };
}

interface CustomAgentRunEdit {
  readonly record: StoredCustomAgent;
  readonly before: StoredCustomAgentVersion | null;
  readonly last: StoredCustomAgentVersion;
}

export function createCustomAgents(store: CustomAgentStorePort, options: CustomAgentsOptions): CustomAgents {
  const newId = options.newId ?? randomUUID;

  /** 打开编辑页之后项目被删，或命令里写错项目：明确告诉调用方，不静默丢掉标签。 */
  function findProjectFailure(definition: CustomAgentDefinition): CustomAgentFailure | null {
    const existing = new Set(store.findExistingProjectIds(definition.projectIds));
    const missing = definition.projectIds.filter(projectId => !existing.has(projectId));
    return missing.length === 0 ? null : { status: 'failed', code: 'project_not_found', projectIds: missing };
  }

  function findNameFailure(
    definition: CustomAgentDefinition,
    excludeId: string | null,
  ): CustomAgentFailure | null {
    const nameKey = customAgentNameKey(definition.name);
    if (options.reservedNames().some(reserved => customAgentNameKey(reserved) === nameKey)) {
      return failureNameConflict(definition.name);
    }
    if (store.findActiveIdByNameKey(nameKey, excludeId) !== null) {
      return failureNameConflict(definition.name);
    }
    return null;
  }

  function requireUsableAgent(
    record: StoredCustomAgent | null,
  ):
    | { readonly kind: 'ok'; readonly record: StoredCustomAgent; readonly definition: CustomAgentDefinition }
    | { readonly kind: 'failed'; readonly failure: CustomAgentFailure } {
    if (!record) return { kind: 'failed', failure: { status: 'failed', code: 'not_found' } };
    if (record.definition === null) return { kind: 'failed', failure: { status: 'failed', code: 'purged' } };
    if (record.deletedAt !== null) {
      return { kind: 'failed', failure: { status: 'failed', code: 'deleted', deletedAt: record.deletedAt } };
    }
    return { kind: 'ok', record, definition: record.definition };
  }

  /** 这几次运行改过的每个 Agent：改之前那一版（新建的没有）和它们留下的最后一版。 */
  function readRunEdits(input: CustomAgentRunChangeQuery): readonly CustomAgentRunEdit[] {
    const versionsByAgent = new Map<string, StoredCustomAgentVersion[]>();
    for (const version of store.listVersionsByRuns(input.conversationId, input.rootRunIds)) {
      versionsByAgent.set(version.agentId, [...versionsByAgent.get(version.agentId) ?? [], version]);
    }
    return [...versionsByAgent].map(([agentId, versions]) => {
      const record = store.readAgent(agentId);
      const first = versions[0];
      const last = versions[versions.length - 1];
      const before = first && first.version > 1 ? store.readVersion(agentId, first.version - 1) : null;
      if (!record || !first || !last || (first.version > 1 && !before)) {
        throw new Error(`自定义 Agent ${agentId} 的版本记录不完整`);
      }
      return { record, before, last };
    });
  }

  function writeDefinition(
    current: StoredCustomAgent,
    definition: CustomAgentDefinition,
    changedBy: CustomAgentChangeActor,
    now: number,
    restoredFrom: number | null,
  ): StoredCustomAgent {
    const nextVersion = current.version + 1;
    const nameKey = customAgentNameKey(definition.name);
    store.insertVersion({
      agentId: current.id,
      version: nextVersion,
      definition,
      changedBy,
      createdAt: now,
      restoredFrom,
    });
    store.saveAgent({
      id: current.id,
      version: nextVersion,
      nameKey,
      definition,
      createdAt: current.createdAt,
      updatedAt: now,
      deletedAt: null,
    });
    return {
      ...current,
      version: nextVersion,
      name: definition.name,
      nameKey,
      icon: definition.icon,
      color: definition.color,
      definition,
      updatedAt: now,
      deletedAt: null,
    };
  }

  return {
    create(input) {
      return store.writeTransaction(() => {
        const definition = CustomAgentDefinitionSchema.parse(input.definition);
        const failure = findNameFailure(definition, null) ?? findProjectFailure(definition);
        if (failure) return failure;
        const changedBy = parseActor(input.changedBy);
        const now = options.now();
        const id = newId();
        const nameKey = customAgentNameKey(definition.name);
        store.insertAgent({
          id,
          version: 1,
          nameKey,
          definition,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        const versionRecord: StoredCustomAgentVersion = {
          agentId: id,
          version: 1,
          definition,
          changedBy,
          createdAt: now,
          restoredFrom: null,
        };
        store.insertVersion(versionRecord);
        return {
          status: 'ok',
          agent: { id, version: 1, definition, createdAt: now, updatedAt: now, deletedAt: null },
        };
      });
    },

    update(input) {
      return store.writeTransaction(() => {
        const current = requireUsableAgent(store.readAgent(input.id));
        if (current.kind === 'failed') return current.failure;
        if (current.record.version !== input.expectedVersion) {
          return failureVersionConflict(current.record.version);
        }
        const definition = CustomAgentDefinitionSchema.parse(input.definition);
        if (changedCustomAgentFields(definition, current.definition).length === 0) {
          return okAgent(current.record, current.definition);
        }
        const failure = findNameFailure(definition, current.record.id) ?? findProjectFailure(definition);
        if (failure) return failure;
        const updated = writeDefinition(
          current.record,
          definition,
          parseActor(input.changedBy),
          options.now(),
          null,
        );
        return okAgent(updated, definition);
      });
    },

    delete(input) {
      return store.writeTransaction(() => {
        const current = requireUsableAgent(store.readAgent(input.id));
        if (current.kind === 'failed') return current.failure;
        const now = options.now();
        store.markDeleted(current.record.id, now);
        return okAgent({ ...current.record, updatedAt: now, deletedAt: now }, current.definition);
      });
    },

    restoreDeleted(input) {
      return store.writeTransaction(() => {
        const record = store.readAgent(input.id);
        if (!record) return { status: 'failed', code: 'not_found' };
        if (record.definition === null) return { status: 'failed', code: 'purged' };
        if (record.deletedAt === null) return { status: 'failed', code: 'not_deleted' };
        const now = options.now();
        if (now - record.deletedAt > CUSTOM_AGENT_RESTORE_WINDOW_MS) {
          return { status: 'failed', code: 'restore_expired', deletedAt: record.deletedAt };
        }
        const definition = CustomAgentDefinitionSchema.parse({
          ...record.definition,
          ...(input.name === undefined ? {} : { name: input.name }),
        });
        const conflict = findNameFailure(definition, record.id);
        if (conflict) return conflict;
        const changedBy = parseActor(input.changedBy);
        if (changedCustomAgentFields(definition, record.definition).length === 0) {
          const nameKey = customAgentNameKey(definition.name);
          store.saveAgent({
            id: record.id,
            version: record.version,
            nameKey,
            definition,
            createdAt: record.createdAt,
            updatedAt: now,
            deletedAt: null,
          });
          return okAgent({ ...record, updatedAt: now, deletedAt: null, definition }, definition);
        }
        const restored = writeDefinition(record, definition, changedBy, now, null);
        return okAgent(restored, definition);
      });
    },

    restoreVersion(input) {
      return store.writeTransaction(() => {
        const current = requireUsableAgent(store.readAgent(input.id));
        if (current.kind === 'failed') return current.failure;
        if (current.record.version !== input.expectedVersion) {
          return failureVersionConflict(current.record.version);
        }
        const source = store.readVersion(input.id, input.version);
        if (!source) return { status: 'failed', code: 'not_found' };
        const definition = CustomAgentDefinitionSchema.parse({
          ...source.definition,
          projectIds: [...store.findExistingProjectIds(source.definition.projectIds)],
        });
        if (changedCustomAgentFields(definition, current.definition).length === 0) {
          return okAgent(current.record, current.definition);
        }
        const conflict = findNameFailure(definition, current.record.id);
        if (conflict) return conflict;
        const restored = writeDefinition(
          current.record,
          definition,
          parseActor(input.changedBy),
          options.now(),
          source.version,
        );
        return okAgent(restored, definition);
      });
    },

    purgeExpired(now) {
      return store.writeTransaction(() => {
        const cutoff = now - CUSTOM_AGENT_RESTORE_WINDOW_MS;
        const ids = store.listPurgeableAgentIds(cutoff);
        for (const id of ids) store.purgeAgent(id);
        return ids;
      });
    },

    read(id) {
      return readResultOf(store.readAgent(id));
    },

    readDetails(id): CustomAgentDetailReadResult {
      const record = store.readAgent(id);
      if (!record) return { status: 'not_found' };
      if (record.definition === null) {
        return { status: 'purged', agent: tombstoneOf(record) };
      }
      const first = store.readVersion(id, 1);
      const latest = store.readVersion(id, record.version);
      if (!first || !latest) throw new Error(`自定义 Agent ${id} 缺少版本记录`);
      const detail = {
        agent: toAgent(record, record.definition),
        createdBy: first.changedBy,
        createdAt: first.createdAt,
        updatedBy: latest.changedBy,
        updatedAt: latest.createdAt,
      };
      return record.deletedAt === null
        ? { status: 'ok', detail }
        : { status: 'deleted', detail };
    },

    readVersion(agentId, version) {
      const record = store.readAgent(agentId);
      if (!record) return { status: 'not_found' };
      if (record.definition === null) {
        return { status: 'purged', agent: tombstoneOf(record) };
      }
      const stored = store.readVersion(agentId, version);
      if (!stored) return { status: 'not_found' };
      return {
        status: 'ok',
        version: {
          agentId: stored.agentId,
          version: stored.version,
          definition: stored.definition,
          changedBy: stored.changedBy,
          createdAt: stored.createdAt,
          restoredFrom: stored.restoredFrom,
        },
      };
    },

    listVersions(agentId): CustomAgentVersionListResult {
      const record = store.readAgent(agentId);
      if (!record) return { status: 'not_found' };
      if (record.definition === null) {
        return { status: 'purged', agent: tombstoneOf(record) };
      }
      return {
        status: 'ok',
        versions: store.listVersions(agentId).map(stored => ({
          version: stored.version,
          createdAt: stored.createdAt,
          changedBy: stored.changedBy,
          restoredFrom: stored.restoredFrom,
        })),
      };
    },

    list(filter) {
      return store.listActiveAgents(filter).map(toListedAgent);
    },

    listRecentlyDeleted() {
      return store.listDeletedAgentsSince(options.now() - CUSTOM_AGENT_RESTORE_WINDOW_MS).map(toListedAgent);
    },

    listRunChanges(input): readonly CustomAgentRunChange[] {
      return readRunEdits(input).flatMap(({ record, before, last }) => {
        const changedFields = before === null ? [] : changedCustomAgentFields(before.definition, last.definition);
        // 改了又改回原样，等于没改，不打扰用户。
        if (before !== null && changedFields.length === 0) return [];
        return [{
          agentId: record.id,
          name: record.name,
          icon: record.icon,
          color: record.color,
          action: before === null ? 'created' as const : 'updated' as const,
          changedFields,
          deleted: record.deletedAt !== null,
          canUndo: canUndoRunEdit(record, last.version),
          // 撤销会紧接着留下一版“恢复自改之前那一版”，之后再改也不影响这个事实。
          undone: before !== null && store.readVersion(record.id, last.version + 1)?.restoredFrom === before.version,
        }];
      });
    },

    undoRunChange(input): CustomAgentRunUndoResult {
      return store.writeTransaction(() => {
        const edit = readRunEdits(input).find(({ record }) => record.id === input.agentId);
        if (!edit) return { status: 'failed', code: 'not_found' };
        const { record, before: source, last } = edit;
        if (record.definition === null || !canUndoRunEdit(record, last.version)) {
          return { status: 'failed', code: 'changed_later' };
        }
        const now = options.now();
        if (source === null) {
          store.markDeleted(record.id, now);
          return okAgent({ ...record, updatedAt: now, deletedAt: now }, record.definition);
        }
        const definition = CustomAgentDefinitionSchema.parse({
          ...source.definition,
          projectIds: [...store.findExistingProjectIds(source.definition.projectIds)],
        });
        const conflict = findNameFailure(definition, record.id);
        if (conflict) return conflict;
        const restored = writeDefinition(
          record,
          definition,
          parseActor(input.changedBy),
          now,
          source.version,
        );
        return okAgent(restored, definition);
      });
    },
  };
}
