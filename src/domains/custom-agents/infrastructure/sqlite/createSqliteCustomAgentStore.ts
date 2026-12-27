import type Database from 'better-sqlite3';
import type { ZodType } from 'zod';
import {
  CustomAgentChangeActorSchema,
  CustomAgentColorSchema,
  CustomAgentDefinitionSchema,
  CustomAgentIconSchema,
  type CustomAgentChangeActor,
} from '@app/schemas/custom-agents';
import type {
  CustomAgentListFilter,
  CustomAgentStorePort,
  CustomAgentWriteRecord,
  StoredCustomAgent,
  StoredCustomAgentVersion,
} from '../../definitions/customAgents';
import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';

interface AgentRow {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly name_key: string;
  readonly icon_json: string;
  readonly color: string;
  readonly definition_json: string | null;
  readonly created_at: number;
  readonly updated_at: number;
  readonly deleted_at: number | null;
}

interface VersionRow {
  readonly agent_id: string;
  readonly version: number;
  readonly definition_json: string;
  readonly changed_by_json: string;
  readonly created_at: number;
  readonly restored_from: number | null;
}

interface ProjectIdRow {
  readonly project_id: string;
}

interface IdRow {
  readonly id: string;
}

/** 库里的 JSON 由本仓储写入；读回时仍按合同解析，损坏行直接失败，不猜补。 */
function parseStoredJson<T>(schema: ZodType<T>, text: string): T {
  return schema.parse(JSON.parse(text));
}

const AGENT_COLUMNS = `a.id, a.version, a.name, a.name_key, a.icon_json, a.color,
  a.definition_json, a.created_at, a.updated_at, a.deleted_at`;

export function createSqliteCustomAgentStore(db: Database.Database): CustomAgentStorePort {
  const selectAgent = db.prepare<[string], AgentRow>(
    `SELECT ${AGENT_COLUMNS} FROM custom_agents a WHERE a.id = ?`,
  );
  const selectProjectIds = db.prepare<[string], ProjectIdRow>(
    'SELECT project_id FROM custom_agent_projects WHERE agent_id = ? ORDER BY position ASC',
  );
  const selectVersion = db.prepare<[string, number], VersionRow>(
    `SELECT agent_id, version, definition_json, changed_by_json, created_at, restored_from
     FROM custom_agent_versions WHERE agent_id = ? AND version = ?`,
  );
  const selectVersionsByAgent = db.prepare<[string], VersionRow>(
    `SELECT agent_id, version, definition_json, changed_by_json, created_at, restored_from
     FROM custom_agent_versions WHERE agent_id = ? ORDER BY version DESC`,
  );
  // 这张表每改一次 Agent 才多一行，整表也就几百行，按运行编号扫一遍足够快，不加索引。
  const selectVersionsByRuns = db.prepare<[string, string], VersionRow>(
    `SELECT agent_id, version, definition_json, changed_by_json, created_at, restored_from
     FROM custom_agent_versions
     WHERE json_extract(changed_by_json, '$.kind') = 'agent'
       AND json_extract(changed_by_json, '$.conversationId') = ?
       AND json_extract(changed_by_json, '$.runId') IN (SELECT value FROM json_each(?))
     ORDER BY agent_id ASC, version ASC`,
  );
  const selectActiveByNameKey = db.prepare<[string], IdRow>(
    'SELECT id FROM custom_agents WHERE name_key = ? AND deleted_at IS NULL',
  );
  const selectAll = db.prepare<[], AgentRow>(
    `SELECT ${AGENT_COLUMNS} FROM custom_agents a
     WHERE a.deleted_at IS NULL
     ORDER BY a.updated_at DESC, a.id ASC`,
  );
  const selectDeletedSince = db.prepare<[number], AgentRow>(
    `SELECT ${AGENT_COLUMNS} FROM custom_agents a
     WHERE a.deleted_at >= ? AND a.definition_json IS NOT NULL
     ORDER BY a.deleted_at DESC, a.id ASC`,
  );
  const selectThisProject = db.prepare<[string], AgentRow>(
    `SELECT ${AGENT_COLUMNS} FROM custom_agents a
     WHERE a.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM custom_agent_projects p WHERE p.agent_id = a.id AND p.project_id = ?)
     ORDER BY a.updated_at DESC, a.id ASC`,
  );
  const selectUnrestricted = db.prepare<[], AgentRow>(
    `SELECT ${AGENT_COLUMNS} FROM custom_agents a
     WHERE a.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM custom_agent_projects p WHERE p.agent_id = a.id)
     ORDER BY a.updated_at DESC, a.id ASC`,
  );
  const selectOtherProjects = db.prepare<[string], AgentRow>(
    `SELECT ${AGENT_COLUMNS} FROM custom_agents a
     WHERE a.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM custom_agent_projects p WHERE p.agent_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM custom_agent_projects p WHERE p.agent_id = a.id AND p.project_id = ?)
     ORDER BY a.updated_at DESC, a.id ASC`,
  );
  const selectProjectExists = db.prepare<[string], IdRow>('SELECT id FROM projects WHERE id = ?');
  const insertAgentRow = db.prepare<[string, number, string, string, string, string, string, number, number, number | null]>(
    `INSERT INTO custom_agents
     (id, version, name, name_key, icon_json, color, definition_json, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateAgentRow = db.prepare<[number, string, string, string, string, string, number, number | null, string]>(
    `UPDATE custom_agents SET
       version = ?, name = ?, name_key = ?, icon_json = ?, color = ?, definition_json = ?,
       updated_at = ?, deleted_at = ?
     WHERE id = ?`,
  );
  const insertProject = db.prepare<[string, string, number]>(
    'INSERT INTO custom_agent_projects (agent_id, project_id, position) VALUES (?, ?, ?)',
  );
  const deleteProjects = db.prepare<[string]>('DELETE FROM custom_agent_projects WHERE agent_id = ?');
  const deleteVersions = db.prepare<[string]>('DELETE FROM custom_agent_versions WHERE agent_id = ?');
  const insertVersionRow = db.prepare<[string, number, string, string, number, number | null]>(
    `INSERT INTO custom_agent_versions
     (agent_id, version, definition_json, changed_by_json, created_at, restored_from)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const markDeletedRow = db.prepare<[number, number, string]>(
    'UPDATE custom_agents SET deleted_at = ?, updated_at = ? WHERE id = ?',
  );
  const selectPurgeableIds = db.prepare<[number], IdRow>(
    `SELECT id FROM custom_agents
     WHERE deleted_at IS NOT NULL AND deleted_at < ? AND definition_json IS NOT NULL
     ORDER BY id ASC`,
  );
  const clearDefinition = db.prepare<[string]>('UPDATE custom_agents SET definition_json = NULL WHERE id = ?');

  function projectIdsOf(agentId: string): readonly string[] {
    return selectProjectIds.all(agentId).map(row => row.project_id);
  }

  function mapAgent(row: AgentRow): StoredCustomAgent {
    if (row.definition_json === null) {
      return {
        id: row.id,
        version: row.version,
        name: row.name,
        nameKey: row.name_key,
        icon: parseStoredJson(CustomAgentIconSchema, row.icon_json),
        color: parseStoredJson(CustomAgentColorSchema, row.color),
        definition: null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
      };
    }
    const storedDefinition = parseStoredJson(CustomAgentDefinitionSchema, row.definition_json);
    const definition = CustomAgentDefinitionSchema.parse({
      ...storedDefinition,
      projectIds: [...projectIdsOf(row.id)],
    });
    return {
      id: row.id,
      version: row.version,
      name: definition.name,
      nameKey: row.name_key,
      icon: definition.icon,
      color: definition.color,
      definition,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
    };
  }

  function writeProjects(record: CustomAgentWriteRecord): void {
    deleteProjects.run(record.id);
    for (const [position, projectId] of record.definition.projectIds.entries()) {
      insertProject.run(record.id, projectId, position);
    }
  }

  function mapVersion(row: VersionRow): StoredCustomAgentVersion {
    const definition = parseStoredJson(CustomAgentDefinitionSchema, row.definition_json);
    const changedBy: CustomAgentChangeActor = parseStoredJson(CustomAgentChangeActorSchema, row.changed_by_json);
    return {
      agentId: row.agent_id,
      version: row.version,
      definition,
      changedBy,
      createdAt: row.created_at,
      restoredFrom: row.restored_from,
    };
  }

  function listActive(filter: CustomAgentListFilter): readonly StoredCustomAgent[] {
    let rows: readonly AgentRow[];
    switch (filter.scope) {
      case 'all':
        rows = selectAll.all();
        break;
      case 'this_project':
        rows = selectThisProject.all(filter.projectId);
        break;
      case 'unrestricted':
        rows = selectUnrestricted.all();
        break;
      case 'other_projects':
        rows = selectOtherProjects.all(filter.projectId);
        break;
    }
    return rows.map(mapAgent);
  }

  return {
    writeTransaction<T>(operation: () => T): T {
      return createWorkspaceWriteTransaction(db, operation)();
    },
    readAgent(id) {
      const row = selectAgent.get(id);
      return row ? mapAgent(row) : null;
    },
    readVersion(agentId, version) {
      const row = selectVersion.get(agentId, version);
      return row ? mapVersion(row) : null;
    },
    listVersions(agentId) {
      return selectVersionsByAgent.all(agentId).map(mapVersion);
    },
    listVersionsByRuns(conversationId, rootRunIds) {
      return selectVersionsByRuns.all(conversationId, JSON.stringify(rootRunIds)).map(mapVersion);
    },
    findActiveIdByNameKey(nameKey, excludeId) {
      const row = selectActiveByNameKey.get(nameKey);
      if (!row || row.id === excludeId) return null;
      return row.id;
    },
    listActiveAgents: listActive,
    listDeletedAgentsSince(cutoff) {
      return selectDeletedSince.all(cutoff).map(mapAgent);
    },
    findExistingProjectIds(projectIds) {
      return projectIds.filter(projectId => selectProjectExists.get(projectId) !== undefined);
    },
    insertAgent(record) {
      const definition = record.definition;
      insertAgentRow.run(
        record.id,
        record.version,
        definition.name,
        record.nameKey,
        JSON.stringify(definition.icon),
        JSON.stringify(definition.color),
        JSON.stringify(definition),
        record.createdAt,
        record.updatedAt,
        record.deletedAt,
      );
      writeProjects(record);
    },
    saveAgent(record) {
      const definition = record.definition;
      updateAgentRow.run(
        record.version,
        definition.name,
        record.nameKey,
        JSON.stringify(definition.icon),
        JSON.stringify(definition.color),
        JSON.stringify(definition),
        record.updatedAt,
        record.deletedAt,
        record.id,
      );
      writeProjects(record);
    },
    insertVersion(version) {
      insertVersionRow.run(
        version.agentId,
        version.version,
        JSON.stringify(version.definition),
        JSON.stringify(version.changedBy),
        version.createdAt,
        version.restoredFrom,
      );
    },
    markDeleted(id, at) {
      markDeletedRow.run(at, at, id);
    },
    listPurgeableAgentIds(cutoff) {
      return selectPurgeableIds.all(cutoff).map(row => row.id);
    },
    purgeAgent(id) {
      deleteProjects.run(id);
      deleteVersions.run(id);
      clearDefinition.run(id);
    },
  };
}
