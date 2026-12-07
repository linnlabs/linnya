import type Database from 'better-sqlite3';
import type { SemanticDocumentPort } from '../../../definitions/semanticLayer';
import {
  type SemanticTarget,
  type SemanticValue,
  type SemanticPropertyDefinition,
  SemanticLayerError,
  scheduleSemanticValue,
} from '@app/schemas/semantic-field-values';
import type { SemanticRecordRelationTarget } from '@linnya/plugin-host-contract/backend/semanticRecords';

export interface SemanticReferenceAccess {
  readonly hasAsset: (projectId: string, assetId: string) => boolean;
  readonly canAssignAgent: (projectId: string, agentId: string) => boolean;
}

export function createRecordReferences(db: Database.Database, documents: SemanticDocumentPort, acceptsRecords?: (nodeType:string)=>boolean) {
  const record = db.prepare<[string], { container_id: string; deleted_at: number | null }>(
    'SELECT container_id,deleted_at FROM semantic_records WHERE id=?'
  );
  const tagged =
    db.prepare(`SELECT 1 FROM semantic_object_tags t JOIN semantic_tags d ON d.id=t.tag_id AND d.deleted_at IS NULL
    WHERE object_kind=? AND object_id=? AND (tag_id=@tag OR EXISTS (SELECT 1 FROM semantic_record_layout_copies c WHERE c.tag_id=t.tag_id AND c.layout_id=@tag AND NOT EXISTS (SELECT 1 FROM semantic_record_container_tags own WHERE own.tag_id=t.tag_id)))`);
  const visible =
    db.prepare(`SELECT 1 FROM semantic_object_tags t JOIN semantic_tag_fields f ON f.tag_id=t.tag_id
    JOIN semantic_properties p ON p.id=f.property_id AND p.deleted_at IS NULL JOIN semantic_tags d ON d.id=t.tag_id AND d.deleted_at IS NULL
    WHERE t.object_kind=? AND t.object_id=? AND f.property_id=?`);
  const targets = db.prepare<
    [string, string, string],
    SemanticTarget & { tag: string | null }
  >(`SELECT r.target_kind AS kind,r.target_id AS id,m.target_tag_id AS tag
    FROM semantic_relations r LEFT JOIN semantic_field_metadata m ON m.field_id=r.field_id WHERE source_kind=? AND source_id=? AND r.field_id=? ORDER BY ord`);
  function state(
    projectId: string,
    target: SemanticTarget,
    tag?: string | null
  ): SemanticRecordRelationTarget['state'] {
    const row = target.kind === 'record' ? record.get(target.id) : null;
    if (target.kind === 'record' && !row) return 'dangling';
    const node = documents.read(row?.container_id ?? target.id);
    if (!node) return 'dangling';
    if (row && acceptsRecords && !acceptsRecords(node.nodeType)) return 'hidden';
    if (node.projectId !== projectId || node.nodeType === 'folder') return 'hidden';
    if (node.deletedAt !== null || row?.deleted_at != null) return 'in_trash';
    if (tag && !tagged.get(target.kind, target.id, {tag})) return 'tag_mismatch';
    return 'active';
  }
  function sources(
    project: string,
    table: 'semantic_relations' | 'semantic_asset_refs',
    where: string,
    args: string[]
  ) {
    const rows = db
      .prepare<string[], { kind: SemanticTarget['kind']; id: string; fieldId: string }>(
        `SELECT source_kind AS kind,source_id AS id,field_id AS fieldId
      FROM ${table} WHERE ${where} ORDER BY source_kind,source_id,field_id`
      )
      .all(...args);
    return rows.filter(
      row => state(project, row) === 'active' && visible.get(row.kind, row.id, row.fieldId)
    );
  }
  return {
    state,
    admit(
      project: string,
      field: SemanticPropertyDefinition,
      value: SemanticValue | undefined,
      access: SemanticReferenceAccess | undefined,
      now: number
    ) {
      if (!value || typeof value !== 'object' || !('kind' in value)) return value;
      if (value.kind === 'relation')
        for (const target of value.targets) {
          if (state(project, target, field.targetTagId) !== 'active')
            throw new SemanticLayerError('invalid_value', '关系目标不可用', {
              fieldId: field.id,
              target,
            });
        }
      if (value.kind === 'assets' && value.assetIds.some(id => !access?.hasAsset(project, id)))
        throw new SemanticLayerError('invalid_value', '资产尚未在本项目登记', {
          fieldId: field.id,
        });
      if (
        value.kind === 'actor' &&
        value.actor.kind === 'agent' &&
        !access?.canAssignAgent(project, value.actor.id)
      )
        throw new SemanticLayerError('invalid_value', '该 Agent 在当前项目不可指派', { fieldId: field.id });
      return scheduleSemanticValue(value, now);
    },
    readTargets(
      project: string,
      ref: SemanticTarget,
      fieldId: string
    ): SemanticRecordRelationTarget[] {
      if (state(project, ref) !== 'active' || !visible.get(ref.kind, ref.id, fieldId)) return [];
      return targets
        .all(ref.kind, ref.id, fieldId)
        .map(({ kind, id, tag }) => ({
          target: { kind, id },
          state: state(project, { kind, id }, tag),
        }));
    },
    readBacklinks(project: string, target: SemanticTarget) {
      const visibility = state(project, target);
      if (visibility === 'hidden' || visibility === 'dangling') return [];
      return sources(project, 'semantic_relations', 'target_kind=? AND target_id=?', [
        target.kind,
        target.id,
      ]);
    },
    assetBacklinks(project: string, assetId: string) {
      return sources(project, 'semantic_asset_refs', 'asset_id=?', [assetId]);
    },
  };
}
