import type Database from 'better-sqlite3';
import { SemanticLayerError } from '../../definitions/semanticLayer';
import type { UndoData } from '../../features/schema-changes/definitions/semanticChangeUndo';
import {
  SEMANTIC_SCHEMA_CHANGE_KINDS,
  type SemanticSchemaChange,
  type SemanticSchemaChangeSummary,
  type SemanticSchemaChangeKind,
  type SemanticChangeActor,
} from '../../features/schema-changes/definitions/semanticSchemaChanges';

export function isSemanticRetypeChange(db: Database.Database, id: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM semantic_schema_changes WHERE id=? AND kind='change_property_type'").get(id));
}

export interface ChangeRow {
  readonly id: string;
  readonly kind: string;
  readonly summary_json: string;

  readonly attachments_json: string;
  readonly actor_kind: string;
  readonly conversation_id: string | null;
  readonly run_id: string | null;
  readonly agent_id: string | null;
  readonly created_at: number;
  readonly undone_at: number | null;
  readonly root_agent_id: string | null;
}

const changeColumns =
  'id,kind,summary_json,attachments_json,actor_kind,conversation_id,run_id,agent_id,created_at,undone_at,root_agent_id';

function assertKind(value: string): SemanticSchemaChangeKind {
  const kind = SEMANTIC_SCHEMA_CHANGE_KINDS.find(candidate => candidate === value);
  if (!kind) throw new Error(`semantic_schema_changes.kind 不在合同范围内：${value}`);
  return kind;
}

function assertActorKind(value: string): SemanticChangeActor['kind'] {
  const kinds = ['user', 'run', 'subrun', 'plugin', 'external', 'automation'] as const;
  const kind = kinds.find(candidate => candidate === value);
  if (!kind) throw new Error(`semantic_schema_changes.actor_kind 不在合同范围内：${value}`);
  return kind;
}

/** 列表和附件操作只读批次元数据。历史上的整列 JSON 差量仅在真正撤回时由 SQLite 展开。 */
export function createSchemaChangeHistory(
  db: Database.Database,
  newId: () => string,
  actor: () => SemanticChangeActor
) {
  function record(
    summary: SemanticSchemaChangeSummary,
    undo: UndoData,
    at: number
  ): SemanticSchemaChange {
    const id = newId();
    const who = actor();
    db.prepare(
      `
      INSERT INTO semantic_schema_changes
        (id, kind, summary_json, undo_json, attachments_json, actor_kind, conversation_id, run_id, agent_id, created_at, undone_at, root_agent_id)
      VALUES (?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, NULL, ?)
    `
    ).run(
      id,
      summary.kind,
      JSON.stringify(summary),
      JSON.stringify(undo),
      who.kind,
      who.conversationId,
      who.runId,
      who.agentId,
      at,
      who.rootAgentId
    );
    return { id, summary, actor: who, createdAt: at, undoneAt: null, attachments: {} };
  }

  function toChange(row: ChangeRow): SemanticSchemaChange {
    assertKind(row.kind);
    return {
      id: row.id,
      summary: JSON.parse(row.summary_json) as SemanticSchemaChangeSummary,
      actor: {
        kind: assertActorKind(row.actor_kind),
        conversationId: row.conversation_id,
        runId: row.run_id,
        agentId: row.agent_id,
        rootAgentId: row.root_agent_id,
      },
      createdAt: row.created_at,
      undoneAt: row.undone_at,
      attachments: JSON.parse(row.attachments_json) as Record<string, unknown>,
    };
  }

  function readChangeRow(id: string): ChangeRow {
    const row = db
      .prepare<
        [string],
        ChangeRow
      >(`SELECT ${changeColumns} FROM semantic_schema_changes WHERE id=?`)
      .get(id);
    if (!row) throw new SemanticLayerError('change_not_found', `找不到改动 ${id}`);
    return row;
  }

  function undoData(row: ChangeRow): UndoData {
    const json = db
      .prepare<[string], { data: string }>(
        `SELECT CASE WHEN kind='change_property_type'
      THEN json_remove(undo_json,'$.values','$.reverted') ELSE undo_json END AS data FROM semantic_schema_changes WHERE id=?`
      )
      .get(row.id);
    if (!json) throw new SemanticLayerError('change_not_found', '改动已不存在');
    return JSON.parse(json.data);
  }

  function listChanges(limit: number) {
    return db
      .prepare<[number], ChangeRow>(
        `SELECT ${changeColumns} FROM semantic_schema_changes ORDER BY created_at DESC,id DESC LIMIT ?`
      )
      .all(Math.max(1, Math.min(200, limit)))
      .map(toChange);
  }
  return { record, toChange, readChangeRow, undoData, listChanges };
}
